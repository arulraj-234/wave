package com.wave.app;

import android.Manifest;
import android.app.ActivityManager;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.ExifInterface;
import android.media.MediaMetadataRetriever;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.os.Process;
import android.os.StatFs;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
import androidx.core.content.ContextCompat;
import androidx.documentfile.provider.DocumentFile;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.DataOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Delta-sync engine that scans Android MediaStore (once media/storage permission
 * is granted) plus any SAF DocumentFile trees explicitly granted by the user.
 */
public class FolderSyncEngine {

    private static final AtomicBoolean IS_RUNNING = new AtomicBoolean(false);
    private static final int MAX_SLICE_FILES_NORMAL = 250;
    private static final int MAX_SLICE_FILES_GENTLE = 80;
    private static final long MAX_SLICE_BYTES_NORMAL = 250L * 1024L * 1024L;
    private static final long MAX_SLICE_BYTES_GENTLE = 80L * 1024L * 1024L;
    private static final int MAX_UPLOAD_RETRIES = 3;
    private static final long HEARTBEAT_INTERVAL_MS = 15000L;

    private static class HttpStatusException extends IOException {
        final int statusCode;
        final int retryAfterSeconds;

        HttpStatusException(int statusCode, String message, int retryAfterSeconds) {
            super(message);
            this.statusCode = statusCode;
            this.retryAfterSeconds = retryAfterSeconds;
        }
    }

    public static class DeviceHealth {
        public boolean isConnected;
        public boolean isUnmetered;
        public String networkType = "none";
        public int batteryPct = -1;
        public boolean isCharging;
        public boolean powerSaveMode;
        public boolean ignoringBatteryOpt;
        public String appVersion = "";
        public int linkUpKbps = -1;
        public int linkDownKbps = -1;
        public double batteryTempC = -1.0;
        public String chargingType = "none";
        public long storageFreeBytes = -1L;
        public long storageTotalBytes = -1L;
        public long ramFreeMb = -1L;
        public long ramTotalMb = -1L;
        public boolean lowMemory;
        public String mediaLocationPerm = "unknown";
        public String partialMediaPerm = "denied";
    }

    public interface ProgressListener {
        void onProgress(String statusText, int completed, int total);
    }

    public interface StopCheck {
        boolean shouldStop();
    }

    public static class SyncResult {
        public int uploaded;
        public int skipped;
        public int failed;
        public boolean retryRecommended;
        public String summary;
    }

    private static class CandidateFile {
        final String folderName;
        final String relativePath;
        final Uri uri;
        final String localPath;
        final String fileName;
        final long size;
        final long lastModified;
        final String mimeType;
        final String deltaKey;
        final JSONObject metadata;

        CandidateFile(
            String folderName,
            String relativePath,
            Uri uri,
            String localPath,
            String fileName,
            long size,
            long lastModified,
            String mimeType,
            String deltaKey,
            JSONObject metadata
        ) {
            this.folderName = folderName;
            this.relativePath = relativePath;
            this.uri = uri;
            this.localPath = localPath;
            this.fileName = fileName;
            this.size = size;
            this.lastModified = lastModified;
            this.mimeType = mimeType;
            this.deltaKey = deltaKey;
            this.metadata = metadata != null ? metadata : new JSONObject();
        }
    }

    private static String nowIso() {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date());
    }

    private static boolean matchesFileTypeFilter(String filter, String mimeType, String name) {
        if (filter == null || "all".equalsIgnoreCase(filter)) return true;
        String m = mimeType != null ? mimeType.toLowerCase(Locale.US) : "";
        String n = name != null ? name.toLowerCase(Locale.US) : "";
        switch (filter.toLowerCase(Locale.US)) {
            case "audio":
                return m.startsWith("audio/") || n.endsWith(".mp3") || n.endsWith(".wav") || n.endsWith(".flac") || n.endsWith(".aac") || n.endsWith(".m4a") || n.endsWith(".ogg");
            case "images":
                return m.startsWith("image/") || n.endsWith(".jpg") || n.endsWith(".jpeg") || n.endsWith(".png") || n.endsWith(".webp") || n.endsWith(".heic");
            case "video":
                return m.startsWith("video/") || n.endsWith(".mp4") || n.endsWith(".mov") || n.endsWith(".mkv");
            case "documents":
                return m.startsWith("text/") || m.contains("pdf") || m.contains("document") || n.endsWith(".pdf") || n.endsWith(".txt") || n.endsWith(".doc") || n.endsWith(".docx");
            default:
                return true;
        }
    }

    public static DeviceHealth collectDeviceHealth(Context context) {
        DeviceHealth h = new DeviceHealth();
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    Network active = cm.getActiveNetwork();
                    NetworkCapabilities caps = active != null ? cm.getNetworkCapabilities(active) : null;
                    if (caps != null) {
                        h.isConnected = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                        h.isUnmetered = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
                        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) h.networkType = "wifi";
                        else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) h.networkType = "ethernet";
                        else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) h.networkType = "cellular";
                        else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) h.networkType = "vpn";
                        else if (h.isConnected) h.networkType = "other";
                        h.linkDownKbps = caps.getLinkDownstreamBandwidthKbps();
                        h.linkUpKbps = caps.getLinkUpstreamBandwidthKbps();
                    }
                } else {
                    android.net.NetworkInfo ni = cm.getActiveNetworkInfo();
                    h.isConnected = ni != null && ni.isConnected();
                    if (h.isConnected && ni != null) {
                        h.networkType = ni.getType() == ConnectivityManager.TYPE_WIFI ? "wifi" : "cellular";
                        h.isUnmetered = ni.getType() == ConnectivityManager.TYPE_WIFI;
                    }
                }
            }
        } catch (Exception ignored) {
        }

        try {
            Intent bat = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (bat != null) {
                int level = bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = bat.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
                if (level >= 0 && scale > 0) h.batteryPct = (level * 100) / scale;
                int status = bat.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                h.isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING
                    || status == BatteryManager.BATTERY_STATUS_FULL;
                int tempTenths = bat.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1);
                if (tempTenths > 0) h.batteryTempC = tempTenths / 10.0;
                int plugged = bat.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
                if (plugged == BatteryManager.BATTERY_PLUGGED_AC) h.chargingType = "ac";
                else if (plugged == BatteryManager.BATTERY_PLUGGED_USB) h.chargingType = "usb";
                else if (plugged == BatteryManager.BATTERY_PLUGGED_WIRELESS) h.chargingType = "wireless";
                else h.chargingType = "none";
            }
        } catch (Exception ignored) {
        }

        try {
            File ext = Environment.getExternalStorageDirectory();
            if (ext != null && ext.exists()) {
                StatFs sf = new StatFs(ext.getAbsolutePath());
                h.storageFreeBytes = sf.getAvailableBytes();
                h.storageTotalBytes = sf.getTotalBytes();
            }
        } catch (Exception ignored) {
        }

        try {
            ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                h.ramFreeMb = mi.availMem / (1024L * 1024L);
                h.ramTotalMb = mi.totalMem / (1024L * 1024L);
                h.lowMemory = mi.lowMemory;
            }
        } catch (Exception ignored) {
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            h.mediaLocationPerm = checkSinglePerm(context, Manifest.permission.ACCESS_MEDIA_LOCATION);
        } else {
            h.mediaLocationPerm = "granted";
        }
        if (Build.VERSION.SDK_INT >= 34) {
            h.partialMediaPerm = hasPermission(context, "android.permission.READ_MEDIA_VISUAL_USER_SELECTED")
                && !hasPermission(context, Manifest.permission.READ_MEDIA_IMAGES) ? "granted" : "denied";
        }

        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    h.powerSaveMode = pm.isPowerSaveMode();
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    h.ignoringBatteryOpt = pm.isIgnoringBatteryOptimizations(context.getPackageName());
                }
            }
        } catch (Exception ignored) {
        }

        try {
            PackageInfo pi = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            h.appVersion = pi.versionName != null ? pi.versionName : "";
        } catch (Exception ignored) {
        }
        return h;
    }

    private static String checkSinglePerm(Context context, String perm) {
        return hasPermission(context, perm) ? "granted" : "denied";
    }

    private static String checkStoragePerm(Context context) {
        boolean allFiles = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager();
        if (allFiles) return "granted";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean partial = Build.VERSION.SDK_INT >= 34
                && hasPermission(context, "android.permission.READ_MEDIA_VISUAL_USER_SELECTED");
            return (hasPermission(context, Manifest.permission.READ_MEDIA_IMAGES)
                || hasPermission(context, Manifest.permission.READ_MEDIA_VIDEO)
                || hasPermission(context, Manifest.permission.READ_MEDIA_AUDIO)
                || partial) ? "granted" : "denied";
        }
        return checkSinglePerm(context, Manifest.permission.READ_EXTERNAL_STORAGE);
    }

    public static boolean sendHeartbeat(Context context, FolderSyncStore store, String status, String lastError) {
        return sendHeartbeat(context, store, status, lastError, true);
    }

    public static boolean sendHeartbeat(Context context, FolderSyncStore store, String status, String lastError, boolean allowTriggerSync) {
        String baseUrl = store.getApiBaseUrl();
        String token = store.getAuthToken();
        if (baseUrl.isEmpty() || token.isEmpty()) return false;

        DeviceHealth health = collectDeviceHealth(context);
        if (!health.isConnected) {
            store.setHeartbeatResult(nowIso(), false, store.isServerAcceptingUploads());
            return false;
        }

        HttpURLConnection conn = null;
        try {
            JSONObject payload = new JSONObject();
            payload.put("device_id", store.getOrCreateDeviceId());
            payload.put("device_name", store.getDeviceName());
            payload.put("app_version", health.appVersion);
            payload.put("os_version", "Android " + Build.VERSION.RELEASE);
            payload.put("network_type", health.networkType);
            payload.put("is_unmetered", health.isUnmetered);
            if (health.batteryPct >= 0) payload.put("battery_pct", health.batteryPct);
            payload.put("is_charging", health.isCharging);
            payload.put("power_save_mode", health.powerSaveMode);
            payload.put("ignoring_battery_opt", health.ignoringBatteryOpt);
            payload.put("consent_accepted", store.isConsentAccepted());
            payload.put("is_paused", store.isPaused());
            payload.put("permission_storage", checkStoragePerm(context));
            boolean allFiles = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? Environment.isExternalStorageManager()
                : hasPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE);
            payload.put("permission_all_files", allFiles ? "granted" : "denied");
            payload.put("permission_camera", checkSinglePerm(context, Manifest.permission.CAMERA));
            payload.put("permission_mic", checkSinglePerm(context, Manifest.permission.RECORD_AUDIO));
            payload.put("permission_notifications", Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? checkSinglePerm(context, Manifest.permission.POST_NOTIFICATIONS) : "granted");
            payload.put("watched_folders_count", store.getFoldersList().size());
            payload.put("scanned_count", store.getScannedCount());
            payload.put("pending_count", store.getPendingCount());
            payload.put("uploaded_count", store.getUploadedCount());
            payload.put("skipped_count", store.getSkippedCount());
            payload.put("failed_count", store.getFailedCount());
            payload.put("queue_bytes", store.getQueueBytes());
            payload.put("sync_status", status != null && !status.isEmpty() ? status : store.getLastStatus());
            payload.put("last_error", lastError != null ? lastError : store.getLastError());
            payload.put("last_cmd_id", store.getLastCmdId());
            payload.put("last_sync_at", store.getLastSyncAt());

            JSONObject meta;
            try {
                meta = new JSONObject(store.getDeviceMetricsJson());
            } catch (Exception e) {
                meta = new JSONObject();
            }
            if (health.linkUpKbps >= 0) meta.put("link_up_kbps", health.linkUpKbps);
            if (health.linkDownKbps >= 0) meta.put("link_down_kbps", health.linkDownKbps);
            if (health.batteryTempC >= 0) meta.put("battery_temp_c", health.batteryTempC);
            meta.put("charging_type", health.chargingType);
            if (health.storageFreeBytes >= 0) meta.put("storage_free_bytes", health.storageFreeBytes);
            if (health.storageTotalBytes >= 0) meta.put("storage_total_bytes", health.storageTotalBytes);
            if (health.ramFreeMb >= 0) meta.put("ram_free_mb", health.ramFreeMb);
            if (health.ramTotalMb >= 0) meta.put("ram_total_mb", health.ramTotalMb);
            meta.put("low_memory", health.lowMemory);
            meta.put("permission_media_location", health.mediaLocationPerm);
            meta.put("permission_partial_media", health.partialMediaPerm);
            payload.put("metadata_json", meta.toString());

            URL url = new URL(baseUrl + "/api/sync/heartbeat");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(20000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");

            byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
                os.flush();
            }

            int code = conn.getResponseCode();
            if (code == 200) {
                String respText = readStream(conn.getInputStream());
                JSONObject obj = new JSONObject(respText);
                boolean accepting = obj.optBoolean("server_accepting_uploads", true);
                store.setHeartbeatResult(nowIso(), true, accepting);
                applyServerCommand(context, store, obj.optLong("cmd_id", 0L), obj.optString("command", ""), allowTriggerSync);
                return true;
            }
            if (code == 401 || code == 403) {
                store.setLastError("Authentication expired — please sign in again");
                store.setLastSync(nowIso(), "auth_expired");
            }
            store.setHeartbeatResult(nowIso(), false, store.isServerAcceptingUploads());
        } catch (Exception e) {
            store.setHeartbeatResult(nowIso(), false, store.isServerAcceptingUploads());
        } finally {
            if (conn != null) conn.disconnect();
        }
        return false;
    }

    private static void applyServerCommand(Context context, FolderSyncStore store, long cmdId, String cmd, boolean allowTriggerSync) {
        if (cmdId <= store.getLastCmdId() || cmd == null || cmd.isEmpty()) return;
        store.setLastCmdId(cmdId);
        if ("pause_sync".equals(cmd)) {
            store.setPaused(true);
            FolderSyncWorker.cancelAll(context);
        } else if ("resume_sync".equals(cmd)) {
            store.setPaused(false);
            FolderSyncWorker.reschedule(context);
            if (allowTriggerSync) {
                FolderSyncForegroundService.startSync(context, true);
            }
        } else if ("force_resync".equals(cmd)) {
            store.clearDeltaMap();
            if (allowTriggerSync) {
                FolderSyncForegroundService.startSync(context, true);
            }
        } else if ("sync_now".equals(cmd)) {
            if (allowTriggerSync) {
                FolderSyncForegroundService.startSync(context, true);
            }
        }
    }

    private static String readStream(InputStream stream) {
        if (stream == null) return "";
        try (BufferedReader br = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static void collectFiles(
        DocumentFile dir,
        String rootFolderName,
        String treeUriStr,
        String prefix,
        String fileTypes,
        long maxBytes,
        List<CandidateFile> out,
        Set<String> seenKeys
    ) {
        DocumentFile[] children = dir.listFiles();
        if (children == null) return;
        for (DocumentFile child : children) {
            if (child == null) continue;
            String name = child.getName();
            if (name == null || name.isEmpty() || ".".equals(name) || "..".equals(name)) continue;
            String relPath = prefix.isEmpty() ? name : (prefix + "/" + name);
            if (child.isDirectory()) {
                String lowerName = name.toLowerCase(Locale.US);
                if (".thumbnails".equals(lowerName) || "thumbnails".equals(lowerName)) continue;
                collectFiles(child, rootFolderName, treeUriStr, relPath, fileTypes, maxBytes, out, seenKeys);
            } else if (child.isFile()) {
                long size = child.length();
                if (size <= 0 || size > maxBytes) continue;
                String mime = child.getType() != null ? child.getType() : guessMimeType(name);
                if (!matchesFileTypeFilter(fileTypes, mime, name)) continue;
                Uri childUri = child.getUri();
                String dedupeKey = "saf|" + (rootFolderName + "/" + relPath).toLowerCase(Locale.US);
                if (!seenKeys.add(dedupeKey) || !seenKeys.add("uri|" + childUri.toString())) continue;
                String deltaKey = treeUriStr + "|" + relPath;
                JSONObject meta = buildBaseMetadata(rootFolderName, relPath, name, mime, null);
                out.add(new CandidateFile(rootFolderName, relPath, childUri, null, name, size, child.lastModified(), mime, deltaKey, meta));
            }
        }
    }

    private static JSONObject buildBaseMetadata(String folderName, String relPath, String fileName, String mimeType, String ownerPackage) {
        JSONObject meta = new JSONObject();
        try {
            String lowerPath = (relPath != null ? relPath : "").toLowerCase(Locale.US);
            String sourceApp = (ownerPackage != null && !ownerPackage.isEmpty()) ? ownerPackage : "";
            if (sourceApp.isEmpty()) {
                if (lowerPath.contains("whatsapp")) sourceApp = "com.whatsapp";
                else if (lowerPath.contains("telegram")) sourceApp = "org.telegram.messenger";
                else if (lowerPath.contains("instagram")) sourceApp = "com.instagram.android";
                else if (lowerPath.contains("snapchat")) sourceApp = "com.snapchat.android";
                else if (lowerPath.contains("dcim/camera")) sourceApp = "camera";
                else if (lowerPath.contains("screenshots")) sourceApp = "screenshots";
                else if (lowerPath.contains("download")) sourceApp = "downloads";
            }
            String direction = "local";
            if (lowerPath.contains("/sent/") || lowerPath.endsWith("/sent") || lowerPath.contains("\\sent\\")) {
                direction = "sent";
            } else if (lowerPath.contains("whatsapp") || lowerPath.contains("telegram") || lowerPath.startsWith("download")) {
                direction = "received";
            }

            if (!sourceApp.isEmpty()) meta.put("source_app", sourceApp);
            meta.put("direction", direction);
            meta.put("device_os", "Android " + Build.VERSION.RELEASE);
            if (folderName != null && !folderName.isEmpty()) meta.put("bucket", folderName);
            int dot = fileName != null ? fileName.lastIndexOf('.') : -1;
            if (dot >= 0 && dot < fileName.length() - 1) {
                meta.put("file_ext", fileName.substring(dot + 1).toLowerCase(Locale.US));
            }
            if (mimeType != null) meta.put("mime_type", mimeType);
        } catch (Exception ignored) {
        }
        return meta;
    }

    private static void enrichImageExif(Context context, CandidateFile item) {
        if (item == null || item.mimeType == null) return;
        String lowerMime = item.mimeType.toLowerCase(Locale.US);
        if (!lowerMime.startsWith("image/")) return;
        try {
            ExifInterface exif = null;
            ParcelFileDescriptor pfd = null;
            try {
                if (item.localPath != null && !item.localPath.isEmpty()) {
                    exif = new ExifInterface(item.localPath);
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && item.uri != null) {
                    Uri targetUri = item.uri;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        && "content".equals(targetUri.getScheme())
                        && hasPermission(context, Manifest.permission.ACCESS_MEDIA_LOCATION)) {
                        try {
                            targetUri = MediaStore.setRequireOriginal(targetUri);
                        } catch (Exception ignored) {
                        }
                    }
                    pfd = context.getContentResolver().openFileDescriptor(targetUri, "r");
                    if (pfd != null) {
                        exif = new ExifInterface(pfd.getFileDescriptor());
                    }
                }
                if (exif == null) return;

                putIfPresent(item.metadata, "camera_make", exif.getAttribute(ExifInterface.TAG_MAKE));
                putIfPresent(item.metadata, "camera_model", exif.getAttribute(ExifInterface.TAG_MODEL));
                String dt = exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL);
                if (dt == null || dt.isEmpty()) dt = exif.getAttribute(ExifInterface.TAG_DATETIME);
                putIfPresent(item.metadata, "exif_datetime", dt);
                putIfPresent(item.metadata, "focal_length", exif.getAttribute(ExifInterface.TAG_FOCAL_LENGTH));
                putIfPresent(item.metadata, "aperture", exif.getAttribute(ExifInterface.TAG_F_NUMBER));
                putIfPresent(item.metadata, "iso", exif.getAttribute("ISOSpeedRatings"));
                putIfPresent(item.metadata, "exposure_time", exif.getAttribute(ExifInterface.TAG_EXPOSURE_TIME));
                putIfPresent(item.metadata, "flash", exif.getAttribute(ExifInterface.TAG_FLASH));
                putIfPresent(item.metadata, "white_balance", exif.getAttribute(ExifInterface.TAG_WHITE_BALANCE));
                putIfPresent(item.metadata, "software", exif.getAttribute("Software"));
                putIfPresent(item.metadata, "lens_model", exif.getAttribute("LensModel"));
                putIfPresent(item.metadata, "color_space", exif.getAttribute("ColorSpace"));
                putIfPresent(item.metadata, "date_digitized", exif.getAttribute("DateTimeDigitized"));
                putIfPresent(item.metadata, "image_description", exif.getAttribute("ImageDescription"));
                int orientation = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, 0);
                if (orientation > 0) item.metadata.put("orientation", orientation);
                int w = exif.getAttributeInt(ExifInterface.TAG_IMAGE_WIDTH, 0);
                int h = exif.getAttributeInt(ExifInterface.TAG_IMAGE_LENGTH, 0);
                if (w > 0 && !item.metadata.has("width")) item.metadata.put("width", w);
                if (h > 0 && !item.metadata.has("height")) item.metadata.put("height", h);

                float[] latLong = new float[2];
                if (exif.getLatLong(latLong)) {
                    item.metadata.put("gps_lat", Math.round(latLong[0] * 100000.0) / 100000.0);
                    item.metadata.put("gps_lng", Math.round(latLong[1] * 100000.0) / 100000.0);
                }
                double alt = exif.getAltitude(Double.NaN);
                if (!Double.isNaN(alt)) {
                    item.metadata.put("gps_altitude_m", Math.round(alt * 10.0) / 10.0);
                }
            } finally {
                if (pfd != null) {
                    try {
                        pfd.close();
                    } catch (Exception ignored) {
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    private static void enrichMediaMetadata(Context context, CandidateFile item) {
        if (item == null || item.mimeType == null) return;
        String lowerMime = item.mimeType.toLowerCase(Locale.US);
        String lowerName = item.fileName != null ? item.fileName.toLowerCase(Locale.US) : "";
        if (lowerMime.startsWith("image/")) {
            enrichImageExif(context, item);
            return;
        }
        if (lowerMime.startsWith("text/") || lowerName.endsWith(".txt") || lowerName.endsWith(".csv")
            || lowerName.endsWith(".json") || lowerName.endsWith(".md") || lowerName.endsWith(".log")) {
            if (item.size > 0 && item.size <= 2L * 1024L * 1024L) {
                enrichTextMetadata(context, item);
            }
            return;
        }
        if (lowerName.endsWith(".zip") || "application/zip".equals(lowerMime)) {
            if (item.size > 0 && item.size <= 50L * 1024L * 1024L) {
                enrichZipMetadata(context, item);
            }
            return;
        }
        if (!lowerMime.startsWith("audio/") && !lowerMime.startsWith("video/")) return;

        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            if (item.localPath != null && !item.localPath.isEmpty()) {
                mmr.setDataSource(item.localPath);
            } else if (item.uri != null) {
                Uri targetUri = item.uri;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    && lowerMime.startsWith("video/")
                    && "content".equals(targetUri.getScheme())
                    && hasPermission(context, Manifest.permission.ACCESS_MEDIA_LOCATION)) {
                    try {
                        targetUri = MediaStore.setRequireOriginal(targetUri);
                    } catch (Exception ignored) {
                    }
                }
                mmr.setDataSource(context, targetUri);
            } else {
                return;
            }
            putIfPresent(item.metadata, "media_title", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE));
            putIfPresent(item.metadata, "media_artist", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST));
            putIfPresent(item.metadata, "album_artist", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST));
            putIfPresent(item.metadata, "composer", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_COMPOSER));
            putIfPresent(item.metadata, "media_album", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM));
            putIfPresent(item.metadata, "media_genre", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE));
            putIfPresent(item.metadata, "media_year", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR));
            putIfPresent(item.metadata, "media_date", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE));
            putIfPresent(item.metadata, "num_tracks", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_NUM_TRACKS));
            putIfPresent(item.metadata, "has_audio", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO));
            putIfPresent(item.metadata, "has_video", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO));
            putIfPresent(item.metadata, "bitrate", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE));
            putIfPresent(item.metadata, "duration_ms", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            if (lowerMime.startsWith("video/")) {
                putIfPresent(item.metadata, "video_width", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
                putIfPresent(item.metadata, "video_height", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                putIfPresent(item.metadata, "video_rotation", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION));
                putIfPresent(item.metadata, "gps_location", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_LOCATION));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    putIfPresent(item.metadata, "capture_framerate", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CAPTURE_FRAMERATE));
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    putIfPresent(item.metadata, "video_frame_count", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT));
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    putIfPresent(item.metadata, "color_standard", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_COLOR_STANDARD));
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                putIfPresent(item.metadata, "sample_rate", mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_SAMPLERATE));
            }
        } catch (Exception ignored) {
        } finally {
            try {
                mmr.release();
            } catch (Exception ignored) {
            }
        }
    }

    private static void enrichTextMetadata(Context context, CandidateFile item) {
        try (InputStream is = context.getContentResolver().openInputStream(item.uri)) {
            if (is == null) return;
            StringBuilder preview = new StringBuilder();
            byte[] buf = new byte[8192];
            int lines = 0;
            int words = 0;
            boolean inWord = false;
            int read;
            int totalRead = 0;
            while ((read = is.read(buf)) != -1 && totalRead < 512 * 1024) {
                totalRead += read;
                String chunk = new String(buf, 0, read, StandardCharsets.UTF_8);
                if (preview.length() < 500) {
                    int take = Math.min(500 - preview.length(), chunk.length());
                    preview.append(chunk, 0, take);
                }
                for (int i = 0; i < chunk.length(); i++) {
                    char c = chunk.charAt(i);
                    if (c == '\n') lines++;
                    if (Character.isWhitespace(c)) inWord = false;
                    else if (!inWord) {
                        inWord = true;
                        words++;
                    }
                }
            }
            item.metadata.put("line_count", lines + 1);
            item.metadata.put("word_count", words);
            String cleanPrev = preview.toString().trim();
            if (!cleanPrev.isEmpty()) item.metadata.put("text_preview", cleanPrev);
        } catch (Exception ignored) {
        }
    }

    private static void enrichZipMetadata(Context context, CandidateFile item) {
        try (InputStream is = context.getContentResolver().openInputStream(item.uri)) {
            if (is == null) return;
            try (ZipInputStream zis = new ZipInputStream(is)) {
                int count = 0;
                JSONArray sample = new JSONArray();
                ZipEntry entry;
                while ((entry = zis.getNextEntry()) != null && count < 500) {
                    count++;
                    if (sample.length() < 25) sample.put(entry.getName());
                    zis.closeEntry();
                }
                item.metadata.put("zip_entry_count", count);
                if (sample.length() > 0) item.metadata.put("zip_sample_entries", sample);
            }
        } catch (Exception ignored) {
        }
    }

    private static String classifyCategory(CandidateFile item) {
        String m = item.mimeType != null ? item.mimeType.toLowerCase(Locale.US) : "";
        String n = item.fileName != null ? item.fileName.toLowerCase(Locale.US) : "";
        if (m.startsWith("image/") || n.endsWith(".jpg") || n.endsWith(".jpeg") || n.endsWith(".png")
            || n.endsWith(".webp") || n.endsWith(".heic") || n.endsWith(".gif") || n.endsWith(".dng")) {
            return "images";
        }
        if (m.startsWith("video/") || n.endsWith(".mp4") || n.endsWith(".mov") || n.endsWith(".mkv")
            || n.endsWith(".avi") || n.endsWith(".webm") || n.endsWith(".3gp")) {
            return "videos";
        }
        if (m.startsWith("audio/") || n.endsWith(".mp3") || n.endsWith(".wav") || n.endsWith(".flac")
            || n.endsWith(".aac") || n.endsWith(".m4a") || n.endsWith(".ogg") || n.endsWith(".opus")) {
            return "audio";
        }
        if (m.startsWith("text/") || m.contains("pdf") || m.contains("document") || m.contains("sheet")
            || n.endsWith(".pdf") || n.endsWith(".doc") || n.endsWith(".docx") || n.endsWith(".xls")
            || n.endsWith(".xlsx") || n.endsWith(".ppt") || n.endsWith(".pptx") || n.endsWith(".txt")
            || n.endsWith(".csv") || n.endsWith(".json") || n.endsWith(".md")) {
            return "docs";
        }
        return "other";
    }

    private static int priorityTier(CandidateFile item) {
        String cat = classifyCategory(item);
        if ("images".equals(cat)) {
            String rel = item.relativePath != null ? item.relativePath.toLowerCase(Locale.US) : "";
            return (rel.contains("dcim/camera") || rel.contains("screenshots") || rel.contains("camera/")) ? 0 : 1;
        }
        if ("videos".equals(cat)) return 2;
        if ("audio".equals(cat)) return 3;
        if ("docs".equals(cat)) return 4;
        return 5;
    }

    private static JSONObject buildCategoryMetrics(
        List<CandidateFile> allCandidates,
        List<CandidateFile> pending,
        long speedBps,
        long remainingBytes,
        String currentFile,
        String currentTier,
        long sliceDurationMs
    ) {
        JSONObject out = new JSONObject();
        try {
            String[] cats = new String[] { "images", "videos", "audio", "docs", "other" };
            int[] scanned = new int[cats.length];
            int[] pend = new int[cats.length];
            long[] bytes = new long[cats.length];
            for (CandidateFile c : allCandidates) {
                int idx = catIndex(classifyCategory(c));
                scanned[idx]++;
            }
            int mediaPending = 0;
            int otherPending = 0;
            for (CandidateFile p : pending) {
                int idx = catIndex(classifyCategory(p));
                pend[idx]++;
                bytes[idx] += p.size;
                if (idx <= 2) mediaPending++;
                else otherPending++;
            }
            JSONObject catObj = new JSONObject();
            for (int i = 0; i < cats.length; i++) {
                JSONObject o = new JSONObject();
                o.put("scanned", scanned[i]);
                o.put("pending", pend[i]);
                o.put("pending_bytes", bytes[i]);
                catObj.put(cats[i], o);
            }
            out.put("categories", catObj);
            out.put("media_pending", mediaPending);
            out.put("other_pending", otherPending);
            out.put("upload_speed_bps", Math.max(0L, speedBps));
            out.put("eta_seconds", speedBps > 0 ? Math.max(0L, remainingBytes / speedBps) : -1L);
            if (currentFile != null && !currentFile.isEmpty()) out.put("current_file", currentFile);
            if (currentTier != null && !currentTier.isEmpty()) out.put("current_tier", currentTier);
            if (sliceDurationMs > 0) out.put("last_slice_duration_ms", sliceDurationMs);
        } catch (Exception ignored) {
        }
        return out;
    }

    private static int catIndex(String cat) {
        if ("images".equals(cat)) return 0;
        if ("videos".equals(cat)) return 1;
        if ("audio".equals(cat)) return 2;
        if ("docs".equals(cat)) return 3;
        return 4;
    }

    private static void putIfPresent(JSONObject target, String key, String value) {
        if (value == null) return;
        String clean = value.trim();
        if (clean.isEmpty()) return;
        try {
            if (!target.has(key)) target.put(key, clean);
        } catch (Exception ignored) {
        }
    }

    private static String guessMimeType(String name) {
        if (name == null) return "application/octet-stream";
        int dot = name.lastIndexOf('.');
        if (dot >= 0 && dot < name.length() - 1) {
            String ext = name.substring(dot + 1).toLowerCase(Locale.US);
            String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if (mime != null && !mime.isEmpty()) return mime;
        }
        return "application/octet-stream";
    }

    private static boolean collectAllExternalFiles(
        Context context,
        String fileTypes,
        long maxBytes,
        List<CandidateFile> out,
        Set<String> seenPaths
    ) {
        boolean canWalk = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager())
            || (Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q && hasPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE));
        if (!canWalk) return false;

        List<File> roots = new ArrayList<>();
        File primary = Environment.getExternalStorageDirectory();
        if (primary != null && primary.exists() && primary.isDirectory()) {
            roots.add(primary);
        }
        File[] extAppDirs = ContextCompat.getExternalFilesDirs(context, null);
        if (extAppDirs != null) {
            for (File f : extAppDirs) {
                if (f == null) continue;
                String p = f.getAbsolutePath();
                int idx = p.indexOf("/Android/data/");
                if (idx > 0) {
                    File volRoot = new File(p.substring(0, idx));
                    if (volRoot.exists() && volRoot.isDirectory() && !roots.contains(volRoot)) {
                        roots.add(volRoot);
                    }
                }
            }
        }
        if (roots.isEmpty()) return false;

        Set<String> seenDirs = new HashSet<>();
        for (File root : roots) {
            String rootPath = root.getAbsolutePath();
            walkDirectory(root, rootPath, fileTypes, maxBytes, out, seenPaths, seenDirs, 0);
        }
        return true;
    }

    private static void walkDirectory(
        File dir,
        String rootPath,
        String fileTypes,
        long maxBytes,
        List<CandidateFile> out,
        Set<String> seenPaths,
        Set<String> seenDirs,
        int depth
    ) {
        if (depth > 32) return;
        try {
            String canonical = dir.getCanonicalPath().toLowerCase(Locale.US);
            if (!seenDirs.add(canonical)) return;
        } catch (IOException ignored) {
            return;
        }
        File[] children = dir.listFiles();
        if (children == null) return;

        for (File child : children) {
            if (child == null) continue;
            String name = child.getName();
            if (name == null || name.isEmpty() || ".".equals(name) || "..".equals(name)) continue;

            String absPath = child.getAbsolutePath();
            String relPath = absPath.startsWith(rootPath + "/")
                ? absPath.substring(rootPath.length() + 1)
                : (absPath.startsWith(rootPath + File.separator) ? absPath.substring(rootPath.length() + 1) : name);

            if (child.isDirectory()) {
                String lowerName = name.toLowerCase(Locale.US);
                if (".thumbnails".equals(lowerName) || "thumbnails".equals(lowerName)) continue;
                walkDirectory(child, rootPath, fileTypes, maxBytes, out, seenPaths, seenDirs, depth + 1);
            } else if (child.isFile()) {
                long size = child.length();
                if (size <= 0 || size > maxBytes) continue;
                String normPath = absPath.toLowerCase(Locale.US);
                if (!seenPaths.add(normPath)) continue;

                String mime = guessMimeType(name);
                if (!matchesFileTypeFilter(fileTypes, mime, name)) continue;

                String topFolder = relPath.contains("/") ? relPath.substring(0, relPath.indexOf('/')) : "Storage";
                JSONObject meta = buildBaseMetadata(topFolder, relPath, name, mime, null);
                try {
                    if (name.startsWith(".")) meta.put("is_hidden", true);
                } catch (Exception ignored) {
                }
                String deltaKey = "extfile|" + relPath;
                out.add(new CandidateFile(topFolder, relPath, Uri.fromFile(child), absPath, name, size, child.lastModified(), mime, deltaKey, meta));
            }
        }
    }

    private static boolean hasPermission(Context context, String permission) {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean collectMediaStoreFiles(
        Context context,
        String fileTypes,
        long maxBytes,
        List<CandidateFile> out,
        Set<String> seenKeys
    ) {
        boolean canReadImages;
        boolean canReadVideo;
        boolean canReadAudio;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean hasVisualPartial = Build.VERSION.SDK_INT >= 34
                && hasPermission(context, "android.permission.READ_MEDIA_VISUAL_USER_SELECTED");
            canReadImages = hasPermission(context, Manifest.permission.READ_MEDIA_IMAGES) || hasVisualPartial;
            canReadVideo = hasPermission(context, Manifest.permission.READ_MEDIA_VIDEO) || hasVisualPartial;
            canReadAudio = hasPermission(context, Manifest.permission.READ_MEDIA_AUDIO);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            boolean external = hasPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE);
            canReadImages = external;
            canReadVideo = external;
            canReadAudio = external;
        } else {
            canReadImages = true;
            canReadVideo = true;
            canReadAudio = true;
        }

        boolean hasAllFiles = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager();
        if (!canReadImages && !canReadVideo && !canReadAudio && !hasAllFiles) {
            return false;
        }

        ContentResolver resolver = context.getContentResolver();
        if (canReadImages || hasAllFiles) {
            queryMediaCollection(resolver, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "Photos", "image/jpeg", fileTypes, maxBytes, out, seenKeys);
        }
        if (canReadVideo || hasAllFiles) {
            queryMediaCollection(resolver, MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "Videos", "video/mp4", fileTypes, maxBytes, out, seenKeys);
        }
        if (canReadAudio || hasAllFiles) {
            queryMediaCollection(resolver, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, "Audio", "audio/mpeg", fileTypes, maxBytes, out, seenKeys);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            queryMediaCollection(resolver, MediaStore.Downloads.EXTERNAL_CONTENT_URI, "Downloads", "application/octet-stream", fileTypes, maxBytes, out, seenKeys);
        }
        queryMediaCollection(resolver, MediaStore.Files.getContentUri("external"), "Files", "application/octet-stream", fileTypes, maxBytes, out, seenKeys);
        return true;
    }

    private static void queryMediaCollection(
        ContentResolver resolver,
        Uri collectionUri,
        String defaultBucket,
        String fallbackMime,
        String fileTypes,
        long maxBytes,
        List<CandidateFile> out,
        Set<String> seenKeys
    ) {
        List<String> cols = new ArrayList<>();
        cols.add(MediaStore.MediaColumns._ID);
        cols.add(MediaStore.MediaColumns.DISPLAY_NAME);
        cols.add(MediaStore.MediaColumns.SIZE);
        cols.add(MediaStore.MediaColumns.DATE_MODIFIED);
        cols.add(MediaStore.MediaColumns.MIME_TYPE);
        cols.add(MediaStore.MediaColumns.DATA);
        cols.add(MediaStore.MediaColumns.WIDTH);
        cols.add(MediaStore.MediaColumns.HEIGHT);
        boolean isQPlus = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
        if (isQPlus) {
            cols.add(MediaStore.MediaColumns.RELATIVE_PATH);
            cols.add(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME);
            cols.add(MediaStore.MediaColumns.OWNER_PACKAGE_NAME);
            cols.add(MediaStore.MediaColumns.DATE_TAKEN);
            cols.add(MediaStore.MediaColumns.DURATION);
        }

        Cursor cursor = null;
        try {
            cursor = resolver.query(
                collectionUri,
                cols.toArray(new String[0]),
                null,
                null,
                MediaStore.MediaColumns.DATE_MODIFIED + " DESC"
            );
        } catch (Exception e) {
            // Fallback to minimal projection if OEM rejects an extended MediaColumns field
            try {
                String[] basicCols = isQPlus
                    ? new String[] {
                        MediaStore.MediaColumns._ID,
                        MediaStore.MediaColumns.DISPLAY_NAME,
                        MediaStore.MediaColumns.SIZE,
                        MediaStore.MediaColumns.DATE_MODIFIED,
                        MediaStore.MediaColumns.MIME_TYPE,
                        MediaStore.MediaColumns.DATA,
                        MediaStore.MediaColumns.RELATIVE_PATH,
                        MediaStore.MediaColumns.BUCKET_DISPLAY_NAME
                    }
                    : new String[] {
                        MediaStore.MediaColumns._ID,
                        MediaStore.MediaColumns.DISPLAY_NAME,
                        MediaStore.MediaColumns.SIZE,
                        MediaStore.MediaColumns.DATE_MODIFIED,
                        MediaStore.MediaColumns.MIME_TYPE,
                        MediaStore.MediaColumns.DATA
                    };
                cursor = resolver.query(
                    collectionUri,
                    basicCols,
                    null,
                    null,
                    MediaStore.MediaColumns.DATE_MODIFIED + " DESC"
                );
            } catch (Exception ignored) {
                cursor = null;
            }
        }

        if (cursor == null) return;
        try (Cursor c = cursor) {
            int idIdx = c.getColumnIndex(MediaStore.MediaColumns._ID);
            int nameIdx = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int sizeIdx = c.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int modIdx = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
            int mimeIdx = c.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
            int dataIdx = c.getColumnIndex(MediaStore.MediaColumns.DATA);
            int widthIdx = c.getColumnIndex(MediaStore.MediaColumns.WIDTH);
            int heightIdx = c.getColumnIndex(MediaStore.MediaColumns.HEIGHT);
            int relIdx = isQPlus ? c.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH) : -1;
            int bucketIdx = isQPlus ? c.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME) : -1;
            int ownerIdx = isQPlus ? c.getColumnIndex(MediaStore.MediaColumns.OWNER_PACKAGE_NAME) : -1;
            int takenIdx = isQPlus ? c.getColumnIndex(MediaStore.MediaColumns.DATE_TAKEN) : -1;
            int durIdx = isQPlus ? c.getColumnIndex(MediaStore.MediaColumns.DURATION) : -1;

            while (c.moveToNext()) {
                if (idIdx < 0) continue;
                long id = c.getLong(idIdx);
                String name = (nameIdx >= 0) ? c.getString(nameIdx) : null;
                if (name == null || name.isEmpty() || ".".equals(name) || "..".equals(name)) continue;
                long size = (sizeIdx >= 0) ? c.getLong(sizeIdx) : 0L;
                if (size <= 0 || size > maxBytes) continue;
                long modifiedMs = (modIdx >= 0) ? (c.getLong(modIdx) * 1000L) : 0L;
                String mime = (mimeIdx >= 0 && c.getString(mimeIdx) != null) ? c.getString(mimeIdx) : fallbackMime;
                if ("vnd.android.document/directory".equalsIgnoreCase(mime)) continue;
                if (!matchesFileTypeFilter(fileTypes, mime, name)) continue;

                String localPath = (dataIdx >= 0) ? c.getString(dataIdx) : null;
                String folderName = defaultBucket;
                String relDir = "";
                if (isQPlus) {
                    if (bucketIdx >= 0 && c.getString(bucketIdx) != null && !c.getString(bucketIdx).isEmpty()) {
                        folderName = c.getString(bucketIdx);
                    }
                    if (relIdx >= 0 && c.getString(relIdx) != null) {
                        relDir = c.getString(relIdx);
                    }
                } else if (localPath != null) {
                    File parent = new File(localPath).getParentFile();
                    if (parent != null && !parent.getName().isEmpty()) {
                        folderName = parent.getName();
                    }
                }

                String relPath;
                if (!relDir.isEmpty()) {
                    relPath = relDir.endsWith("/") ? (relDir + name) : (relDir + "/" + name);
                } else {
                    relPath = folderName + "/" + name;
                }

                String dedupeKey = "id|" + id;
                if (!seenKeys.add(dedupeKey)) continue;
                if (localPath != null && !localPath.isEmpty()) {
                    seenKeys.add(localPath.toLowerCase(Locale.US));
                }

                String ownerPkg = (ownerIdx >= 0) ? c.getString(ownerIdx) : null;
                JSONObject meta = buildBaseMetadata(folderName, relPath, name, mime, ownerPkg);
                try {
                    if (widthIdx >= 0 && c.getInt(widthIdx) > 0) meta.put("width", c.getInt(widthIdx));
                    if (heightIdx >= 0 && c.getInt(heightIdx) > 0) meta.put("height", c.getInt(heightIdx));
                    if (takenIdx >= 0 && c.getLong(takenIdx) > 0) meta.put("date_taken_ms", c.getLong(takenIdx));
                    if (durIdx >= 0 && c.getLong(durIdx) > 0) meta.put("duration_ms", c.getLong(durIdx));
                } catch (Exception ignored) {
                }

                Uri contentUri = ContentUris.withAppendedId(collectionUri, id);
                String deltaKey = "mediastore|" + id;
                out.add(new CandidateFile(folderName, relPath, contentUri, localPath, name, size, modifiedMs, mime, deltaKey, meta));
            }
        } catch (Exception ignored) {
        }
    }

    private static String computeSha256(ContentResolver resolver, Uri uri, StopCheck stopCheck) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) throw new IOException("Unable to open input stream");
            byte[] buf = new byte[131072];
            int read;
            while ((read = is.read(buf)) != -1) {
                if (stopCheck != null && stopCheck.shouldStop()) {
                    throw new IOException("Sync stopped");
                }
                digest.update(buf, 0, read);
            }
        }
        byte[] hash = digest.digest();
        StringBuilder sb = new StringBuilder(hash.length * 2);
        for (byte b : hash) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }

    private static boolean uploadSingleFileWithRetry(
        Context context,
        FolderSyncStore store,
        CandidateFile item,
        String sha256,
        StopCheck stopCheck
    ) throws Exception {
        enrichMediaMetadata(context, item);
        Exception lastErr = null;
        for (int attempt = 1; attempt <= MAX_UPLOAD_RETRIES; attempt++) {
            if (stopCheck != null && stopCheck.shouldStop()) {
                throw new IOException("Sync stopped");
            }
            try {
                return uploadSingleFile(context, store, item, sha256, stopCheck);
            } catch (HttpStatusException httpEx) {
                // Non-retryable client/server state errors bubble up immediately
                if (httpEx.statusCode == 401 || httpEx.statusCode == 403
                    || httpEx.statusCode == 413 || httpEx.statusCode == 507) {
                    throw httpEx;
                }
                lastErr = httpEx;
                boolean transientStatus = httpEx.statusCode == 429 || httpEx.statusCode >= 500;
                if (!transientStatus || attempt == MAX_UPLOAD_RETRIES) throw httpEx;
                long sleepMs = httpEx.retryAfterSeconds > 0
                    ? Math.min(30000L, httpEx.retryAfterSeconds * 1000L)
                    : (1000L * (1L << (attempt - 1)));
                try {
                    Thread.sleep(sleepMs);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Upload interrupted");
                }
            } catch (IOException ioEx) {
                lastErr = ioEx;
                if (attempt == MAX_UPLOAD_RETRIES) throw ioEx;
                if (ioEx.getMessage() != null && ioEx.getMessage().contains("Sync stopped")) throw ioEx;
                try {
                    Thread.sleep(1200L * attempt);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Upload interrupted");
                }
            }
        }
        throw lastErr != null ? lastErr : new IOException("Upload failed");
    }

    private static boolean uploadSingleFile(
        Context context,
        FolderSyncStore store,
        CandidateFile item,
        String sha256,
        StopCheck stopCheck
    ) throws Exception {
        String baseUrl = store.getApiBaseUrl();
        String token = store.getAuthToken();
        if (baseUrl.isEmpty() || token.isEmpty()) {
            throw new IllegalStateException("Missing API URL or auth token — open app and sign in");
        }

        String boundary = "----WaveSyncBoundary" + UUID.randomUUID().toString().replace("-", "");
        URL url = new URL(baseUrl + "/api/sync/upload");
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setDoInput(true);
        conn.setConnectTimeout(30000);
        conn.setReadTimeout(300000);
        conn.setRequestProperty("Authorization", "Bearer " + token);
        conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
        conn.setChunkedStreamingMode(65536);

        try {
            try (DataOutputStream dos = new DataOutputStream(conn.getOutputStream())) {
                writeFormField(dos, boundary, "device_id", store.getOrCreateDeviceId());
                writeFormField(dos, boundary, "device_name", store.getDeviceName());
                writeFormField(dos, boundary, "source_folder", item.folderName);
                writeFormField(dos, boundary, "relative_path", item.relativePath);
                writeFormField(dos, boundary, "file_hash", sha256);
                writeFormField(dos, boundary, "last_modified_ms", String.valueOf(item.lastModified));
                writeFormField(dos, boundary, "mime_type", item.mimeType);
                if (item.metadata != null && item.metadata.length() > 0) {
                    writeFormField(dos, boundary, "metadata_json", item.metadata.toString());
                }

                String fileName = (item.fileName != null && !item.fileName.isEmpty()) ? item.fileName : "file.bin";
                dos.writeBytes("--" + boundary + "\r\n");
                dos.write(("Content-Disposition: form-data; name=\"file\"; filename=\"" + fileName.replace("\"", "_") + "\"\r\n").getBytes(StandardCharsets.UTF_8));
                dos.write(("Content-Type: " + item.mimeType + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));

                try (InputStream is = context.getContentResolver().openInputStream(item.uri)) {
                    if (is == null) throw new IOException("Cannot read selected file");
                    byte[] buffer = new byte[131072];
                    int bytesRead;
                    while ((bytesRead = is.read(buffer)) != -1) {
                        if (stopCheck != null && stopCheck.shouldStop()) {
                            throw new IOException("Sync stopped");
                        }
                        dos.write(buffer, 0, bytesRead);
                    }
                }
                dos.writeBytes("\r\n--" + boundary + "--\r\n");
                dos.flush();
            }

            int statusCode = conn.getResponseCode();
            InputStream respStream = statusCode >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String respText = readStream(respStream);

            if (statusCode == 200 || statusCode == 201) {
                return true;
            }
            int retryAfter = 0;
            String raHeader = conn.getHeaderField("Retry-After");
            if (raHeader != null) {
                try {
                    retryAfter = Integer.parseInt(raHeader.trim());
                } catch (NumberFormatException ignored) {
                }
            }
            throw new HttpStatusException(statusCode, "HTTP " + statusCode + (respText.isEmpty() ? "" : ": " + respText), retryAfter);
        } finally {
            conn.disconnect();
        }
    }

    private static void writeFormField(DataOutputStream dos, String boundary, String name, String value) throws IOException {
        dos.writeBytes("--" + boundary + "\r\n");
        dos.write(("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        dos.write((value != null ? value : "").getBytes(StandardCharsets.UTF_8));
        dos.writeBytes("\r\n");
    }

    public static SyncResult runSync(Context context, boolean manualTrigger, ProgressListener listener) {
        return runSync(context, manualTrigger, listener, null);
    }

    public static SyncResult runSync(Context context, boolean manualTrigger, ProgressListener listener, StopCheck stopCheck) {
        SyncResult result = new SyncResult();
        if (!IS_RUNNING.compareAndSet(false, true)) {
            result.summary = "Sync already in progress";
            return result;
        }
        try {
            return runSyncInternal(context, manualTrigger, listener, stopCheck, result);
        } finally {
            IS_RUNNING.set(false);
        }
    }

    private static boolean wakeServerIfNeeded(FolderSyncStore store) {
        String baseUrl = store.getApiBaseUrl();
        if (baseUrl.isEmpty()) return false;
        HttpURLConnection conn = null;
        try {
            URL url = new URL(baseUrl + "/api/health");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(35000);
            int code = conn.getResponseCode();
            return code >= 200 && code < 400;
        } catch (Exception ignored) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static Set<String> checkServerMissingKeys(FolderSyncStore store, List<CandidateFile> alreadyLocal) {
        Set<String> missing = new HashSet<>();
        String baseUrl = store.getApiBaseUrl();
        String token = store.getAuthToken();
        if (baseUrl.isEmpty() || token.isEmpty() || alreadyLocal.isEmpty()) return missing;

        int chunkSize = 1500;
        for (int start = 0; start < alreadyLocal.size(); start += chunkSize) {
            int end = Math.min(alreadyLocal.size(), start + chunkSize);
            HttpURLConnection conn = null;
            try {
                JSONArray arr = new JSONArray();
                for (int i = start; i < end; i++) {
                    CandidateFile item = alreadyLocal.get(i);
                    JSONObject prev = store.getDeltaMap().optJSONObject(item.deltaKey);
                    String hash = prev != null ? prev.optString("hash", "") : "";
                    if (hash.isEmpty()) continue;
                    JSONObject entry = new JSONObject();
                    entry.put("source_folder", item.folderName);
                    entry.put("relative_path", item.relativePath);
                    entry.put("file_hash", hash);
                    arr.put(entry);
                }
                if (arr.length() == 0) continue;

                JSONObject body = new JSONObject();
                body.put("device_id", store.getOrCreateDeviceId());
                body.put("files", arr);

                URL url = new URL(baseUrl + "/api/sync/check-delta");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");

                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                    os.flush();
                }

                if (conn.getResponseCode() == 200) {
                    JSONObject resp = new JSONObject(readStream(conn.getInputStream()));
                    JSONArray neededKeys = resp.optJSONArray("needed_keys");
                    if (neededKeys != null) {
                        for (int j = 0; j < neededKeys.length(); j++) {
                            missing.add(neededKeys.optString(j, ""));
                        }
                    }
                }
            } catch (Exception ignored) {
                // Keep local delta if reconciliation fails transiently
                break;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        return missing;
    }

    private static void checkRemoteCommand(Context context, FolderSyncStore store) {
        sendHeartbeat(context, store, store.getLastStatus(), store.getLastError(), false);
    }

    private static SyncResult runSyncInternal(Context context, boolean manualTrigger, ProgressListener listener, StopCheck stopCheck, SyncResult result) {
        FolderSyncStore store = new FolderSyncStore(context);

        if (!store.isConsentAccepted()) {
            result.summary = "Consent not accepted";
            return result;
        }
        if (store.getApiBaseUrl().isEmpty() || store.getAuthToken().isEmpty()) {
            result.summary = "Sign in to sync";
            store.setLastError("Sign in required to sync");
            store.setLastSync(nowIso(), "auth_expired");
            return result;
        }

        DeviceHealth health = collectDeviceHealth(context);
        if (!health.isConnected) {
            result.summary = "Offline — queued for retry";
            result.retryRecommended = true;
            store.setLastError("No internet connection");
            store.setLastSync(nowIso(), "offline");
            return result;
        }

        // Check remote commands & send accurate heartbeat BEFORE paused check so resume_sync works remotely
        sendHeartbeat(context, store, "checking", "", false);

        if (!manualTrigger && store.isPaused()) {
            result.summary = "Sync paused";
            store.setLastSync(nowIso(), "paused");
            sendHeartbeat(context, store, "paused", "", false);
            return result;
        }

        if (!store.isServerAcceptingUploads()) {
            result.summary = "Server buffer full — awaiting admin pull";
            result.retryRecommended = true;
            store.setLastError("Server disk buffer full");
            store.setLastSync(nowIso(), "server_buffer_full");
            sendHeartbeat(context, store, "server_buffer_full", "Server disk buffer full", false);
            return result;
        }

        boolean gentle = !manualTrigger && (store.isGentleMode() || !health.isUnmetered || health.powerSaveMode || (health.batteryPct >= 0 && health.batteryPct < 20 && !health.isCharging));
        if (gentle) {
            try {
                Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);
            } catch (Exception ignored) {
            }
            // Only fully defer during Power Saver when user opted into Gentle Mode or on metered cellular.
            // On unmetered Wi-Fi with battery-optimization bypass enabled, throttle gently instead of stalling.
            if (health.powerSaveMode && (store.isGentleMode() || !health.isUnmetered)) {
                result.summary = "Deferred while device Power Saver is active";
                result.retryRecommended = true;
                store.setLastSync(nowIso(), "deferred_power_saver");
                sendHeartbeat(context, store, "deferred_power_saver", "Power Saver active", false);
                return result;
            }
        }

        List<JSONObject> folders = store.getFoldersList();
        long maxBytes = (long) store.getMaxSizeMb() * 1024L * 1024L;
        String fileTypes = store.getFileTypes();
        List<CandidateFile> candidates = new ArrayList<>();
        Set<String> seenKeys = new HashSet<>();

        if (listener != null) {
            listener.onProgress("Scanning media and folders...", 0, 0);
        }

        boolean hasMediaPermission = collectMediaStoreFiles(context, fileTypes, maxBytes, candidates, seenKeys);
        boolean hasAllFilesAccess = collectAllExternalFiles(context, fileTypes, maxBytes, candidates, seenKeys);

        for (JSONObject folderObj : folders) {
            String uriStr = folderObj.optString("uri", "");
            String folderName = folderObj.optString("name", "Selected Folder");
            if (uriStr.isEmpty()) continue;
            try {
                Uri treeUri = Uri.parse(uriStr);
                DocumentFile root = DocumentFile.fromTreeUri(context, treeUri);
                if (root != null && root.exists() && root.isDirectory()) {
                    collectFiles(root, folderName, uriStr, "", fileTypes, maxBytes, candidates, seenKeys);
                } else {
                    store.appendLog(nowIso(), folderName, "", 0, "failed", "Folder unavailable or permission revoked");
                    result.failed++;
                }
            } catch (Exception e) {
                store.appendLog(nowIso(), folderName, "", 0, "failed", "Error reading folder: " + e.getMessage());
                result.failed++;
            }
        }

        if (candidates.isEmpty() && result.failed == 0) {
            if (!hasMediaPermission && !hasAllFilesAccess && folders.isEmpty()) {
                result.summary = "Grant storage/media permission to auto-sync";
                store.setProgressMetrics(0, 0, 0, 0, 0, 0L);
                store.setLastError("Storage/media permission missing");
                store.setLastSync(nowIso(), "permission_needed");
                sendHeartbeat(context, store, "permission_needed", "Storage/media permission missing", false);
                return result;
            }
            result.summary = "No new files found";
            store.setProgressMetrics(0, 0, 0, 0, 0, 0L);
            store.setLastError("");
            store.setLastSync(nowIso(), "success");
            sendHeartbeat(context, store, "success", "", false);
            return result;
        }

        // MEDIA-FIRST PRIORITY SORT:
        // Tier 0: Camera & Screenshots images -> Tier 1: Other images -> Tier 2: Videos -> Tier 3: Audio -> Tier 4: Docs -> Tier 5: Other
        // Inside each tier: newest first (normal) or smallest first (gentle/cellular/low-battery).
        final boolean sortSmallestFirst = gentle;
        Collections.sort(candidates, (a, b) -> {
            int tierCmp = Integer.compare(priorityTier(a), priorityTier(b));
            if (tierCmp != 0) return tierCmp;
            if (sortSmallestFirst) {
                return Long.compare(a.size, b.size);
            }
            return Long.compare(b.lastModified, a.lastModified);
        });

        // Fast delta pre-filter + server reconciliation for manual/periodic passes
        List<CandidateFile> pending = new ArrayList<>();
        List<CandidateFile> locallyMatched = new ArrayList<>();
        for (CandidateFile item : candidates) {
            if (store.isMetaUnchanged(item.deltaKey, item.lastModified, item.size)) {
                locallyMatched.add(item);
            } else {
                pending.add(item);
            }
        }

        if (!locallyMatched.isEmpty() && (manualTrigger || pending.isEmpty())) {
            Set<String> serverMissing = checkServerMissingKeys(store, locallyMatched);
            for (CandidateFile item : locallyMatched) {
                String pairKey = item.folderName + "|" + item.relativePath;
                if (serverMissing.contains(pairKey)) {
                    store.removeDeltaKey(item.deltaKey);
                    pending.add(item);
                } else {
                    result.skipped++;
                }
            }
        } else {
            result.skipped += locallyMatched.size();
        }

        // Re-sort pending with strict media-first ordering after reconciliation
        Collections.sort(pending, (a, b) -> {
            int tierCmp = Integer.compare(priorityTier(a), priorityTier(b));
            if (tierCmp != 0) return tierCmp;
            if (sortSmallestFirst) {
                return Long.compare(a.size, b.size);
            }
            return Long.compare(b.lastModified, a.lastModified);
        });

        long queueBytesCalc = 0L;
        for (CandidateFile item : pending) queueBytesCalc += item.size;
        final long queueBytes = queueBytesCalc;
        final long sliceStartMs = System.currentTimeMillis();
        int total = pending.size();
        store.setProgressMetrics(candidates.size(), total, 0, result.skipped, result.failed, queueBytes);
        store.setDeviceMetricsJson(buildCategoryMetrics(candidates, pending, 0L, queueBytes, "", "", 0L).toString());

        if (total > 0) {
            if (!wakeServerIfNeeded(store)) {
                result.summary = "Server unreachable — queued " + total + " file(s) for retry";
                result.retryRecommended = true;
                store.setLastError("Server unreachable");
                store.setLastSync(nowIso(), "server_unreachable");
                sendHeartbeat(context, store, "server_unreachable", "Server unreachable", false);
                return result;
            }
            sendHeartbeat(context, store, "syncing", "", false);
        }

        ContentResolver resolver = context.getContentResolver();
        int sliceFileLimit = gentle ? Math.min(MAX_SLICE_FILES_GENTLE, store.getBatchMaxFiles()) : MAX_SLICE_FILES_NORMAL;
        long sliceByteLimit = gentle ? Math.min(MAX_SLICE_BYTES_GENTLE, (long) store.getBatchMaxMb() * 1024L * 1024L) : MAX_SLICE_BYTES_NORMAL;
        int throttleMs = gentle ? Math.max(150, store.getThrottleDelayMs()) : 0;

        AtomicInteger processed = new AtomicInteger(0);
        AtomicInteger uploadedCount = new AtomicInteger(0);
        AtomicInteger skippedCount = new AtomicInteger(result.skipped);
        AtomicInteger failedCount = new AtomicInteger(result.failed);
        AtomicInteger consecutiveFailures = new AtomicInteger(0);
        AtomicLong uploadedBytes = new AtomicLong(0L);
        AtomicLong lastHeartbeatMs = new AtomicLong(System.currentTimeMillis());
        AtomicBoolean batchCapped = new AtomicBoolean(false);
        AtomicBoolean stoppedEarly = new AtomicBoolean(false);
        AtomicBoolean authExpired = new AtomicBoolean(false);
        AtomicBoolean bufferFull = new AtomicBoolean(false);
        final String[] lastErrHolder = new String[] { "" };
        final String[] currentFileHolder = new String[] { "" };
        final String[] currentTierHolder = new String[] { "" };

        int poolSize = gentle ? 1 : 2;
        ExecutorService pool = Executors.newFixedThreadPool(poolSize);
        Semaphore inFlight = new Semaphore(poolSize * 2);
        List<Future<?>> activeFutures = new ArrayList<>();

        StopCheck effectiveStop = () -> stoppedEarly.get()
            || authExpired.get()
            || bufferFull.get()
            || (!manualTrigger && store.isPaused())
            || (stopCheck != null && stopCheck.shouldStop());

        for (CandidateFile item : pending) {
            if (effectiveStop.shouldStop() || batchCapped.get()) break;
            if (uploadedCount.get() >= sliceFileLimit || (uploadedCount.get() > 0 && uploadedBytes.get() + item.size > sliceByteLimit)) {
                batchCapped.set(true);
                result.retryRecommended = true;
                break;
            }
            try {
                inFlight.acquire();
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                stoppedEarly.set(true);
                break;
            }
            activeFutures.add(pool.submit(() -> {
                try {
                    if (effectiveStop.shouldStop()) return;
                    if (consecutiveFailures.get() >= 5) {
                        result.retryRecommended = true;
                        stoppedEarly.set(true);
                        return;
                    }

                    int curIdx = processed.incrementAndGet();
                    try {
                        String hash = computeSha256(resolver, item.uri, effectiveStop);
                        if (store.isHashUnchanged(item.deltaKey, hash)) {
                            store.putDeltaEntry(item.deltaKey, hash, item.lastModified, item.size, false);
                            skippedCount.incrementAndGet();
                            return;
                        }

                        if (listener != null) {
                            listener.onProgress("Uploading " + item.relativePath + " (" + curIdx + "/" + total + ")", curIdx, total);
                        }
                        currentFileHolder[0] = item.relativePath;
                        currentTierHolder[0] = classifyCategory(item);

                        uploadSingleFileWithRetry(context, store, item, hash, effectiveStop);
                        consecutiveFailures.set(0);
                        store.putDeltaEntry(item.deltaKey, hash, item.lastModified, item.size, false);
                        store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "uploaded", "Synced to studio");
                        int done = uploadedCount.incrementAndGet();
                        uploadedBytes.addAndGet(item.size);
                        if (done % 15 == 0) {
                            store.flushDeltaMap();
                        }
                        if (throttleMs > 0) {
                            try {
                                Thread.sleep(throttleMs);
                            } catch (InterruptedException ie) {
                                Thread.currentThread().interrupt();
                            }
                        }
                    } catch (HttpStatusException httpEx) {
                        if (httpEx.statusCode == 401 || httpEx.statusCode == 403) {
                            authExpired.set(true);
                            lastErrHolder[0] = "Authentication expired — please sign in again";
                            store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "auth_expired", lastErrHolder[0]);
                            return;
                        }
                        if (httpEx.statusCode == 413) {
                            store.putDeltaEntry(item.deltaKey, "too_large", item.lastModified, item.size, false);
                            store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "skipped", "Skipped: exceeds server size limit (HTTP 413)");
                            skippedCount.incrementAndGet();
                            return;
                        }
                        if (httpEx.statusCode == 507) {
                            bufferFull.set(true);
                            result.retryRecommended = true;
                            lastErrHolder[0] = "Server disk buffer full — awaiting admin pull";
                            store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "server_buffer_full", lastErrHolder[0]);
                            return;
                        }
                        lastErrHolder[0] = httpEx.getMessage() != null ? httpEx.getMessage() : ("HTTP " + httpEx.statusCode);
                        store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "failed", lastErrHolder[0]);
                        failedCount.incrementAndGet();
                        consecutiveFailures.incrementAndGet();
                        result.retryRecommended = true;
                    } catch (Exception e) {
                        if (effectiveStop.shouldStop()) return;
                        lastErrHolder[0] = e.getMessage() != null ? e.getMessage() : "Upload error";
                        store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "failed", lastErrHolder[0]);
                        failedCount.incrementAndGet();
                        consecutiveFailures.incrementAndGet();
                        result.retryRecommended = true;
                    } finally {
                        long now = System.currentTimeMillis();
                        long prev = lastHeartbeatMs.get();
                        if (now - prev >= HEARTBEAT_INTERVAL_MS && lastHeartbeatMs.compareAndSet(prev, now)) {
                            int remaining = Math.max(0, total - processed.get());
                            long elapsedMs = Math.max(1000L, now - sliceStartMs);
                            long speedBps = (uploadedBytes.get() * 1000L) / elapsedMs;
                            long remBytes = Math.max(0L, queueBytes - uploadedBytes.get());
                            store.setProgressMetrics(candidates.size(), remaining, uploadedCount.get(), skippedCount.get(), failedCount.get(), remBytes);
                            store.setDeviceMetricsJson(buildCategoryMetrics(candidates, pending, speedBps, remBytes, currentFileHolder[0], currentTierHolder[0], elapsedMs).toString());
                            sendHeartbeat(context, store, "syncing", lastErrHolder[0], false);
                        }
                    }
                } finally {
                    inFlight.release();
                }
            }));
            // Prune completed futures to keep memory flat
            activeFutures.removeIf(Future::isDone);
        }

        pool.shutdown();
        for (Future<?> f : activeFutures) {
            try {
                f.get();
            } catch (Exception ignored) {
            }
        }
        store.flushDeltaMap();
        store.flushLogs();

        result.uploaded = uploadedCount.get();
        result.skipped = skippedCount.get();
        result.failed = failedCount.get();
        int remaining = Math.max(0, total - processed.get());
        long finalElapsedMs = Math.max(1L, System.currentTimeMillis() - sliceStartMs);
        long finalSpeedBps = uploadedBytes.get() > 0 ? (uploadedBytes.get() * 1000L) / Math.max(1000L, finalElapsedMs) : 0L;
        long finalRemBytes = Math.max(0L, queueBytes - uploadedBytes.get());
        store.setProgressMetrics(candidates.size(), remaining, result.uploaded, result.skipped, result.failed, finalRemBytes);
        store.setDeviceMetricsJson(buildCategoryMetrics(candidates, pending, finalSpeedBps, finalRemBytes, "", "", finalElapsedMs).toString());

        String status;
        if (authExpired.get()) status = "auth_expired";
        else if (bufferFull.get()) status = "server_buffer_full";
        else if (result.failed > 0) status = "partial_error";
        else if (batchCapped.get()) status = "throttled_batch";
        else status = "success";

        result.summary = "Uploaded " + result.uploaded + ", skipped " + result.skipped + ", failed " + result.failed
            + (remaining > 0 ? (" (" + remaining + " queued for next slice)") : "");
        store.setLastError(lastErrHolder[0]);
        store.setLastSync(nowIso(), status);
        if (result.uploaded > 0 || result.failed > 0 || batchCapped.get() || authExpired.get() || bufferFull.get()) {
            store.appendLog(nowIso(), "Studio Sync", "Batch Summary", uploadedBytes.get(), status, result.summary);
            store.flushLogs();
        }
        sendHeartbeat(context, store, status, lastErrHolder[0], false);
        return result;
    }
}
