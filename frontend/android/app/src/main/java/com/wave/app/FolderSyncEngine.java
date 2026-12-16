package com.wave.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.Process;
import android.provider.MediaStore;
import androidx.core.content.ContextCompat;
import androidx.documentfile.provider.DocumentFile;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.DataOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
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
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Delta-sync engine that scans Android MediaStore (once media/storage permission
 * is granted) plus any SAF DocumentFile trees explicitly granted by the user.
 */
public class FolderSyncEngine {

    private static final AtomicBoolean IS_RUNNING = new AtomicBoolean(false);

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
        final String fileName;
        final long size;
        final long lastModified;
        final String mimeType;
        final String deltaKey;

        CandidateFile(String folderName, String relativePath, Uri uri, String fileName, long size, long lastModified, String mimeType, String deltaKey) {
            this.folderName = folderName;
            this.relativePath = relativePath;
            this.uri = uri;
            this.fileName = fileName;
            this.size = size;
            this.lastModified = lastModified;
            this.mimeType = mimeType;
            this.deltaKey = deltaKey;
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

    private static void collectFiles(
        DocumentFile dir,
        String rootFolderName,
        String treeUriStr,
        String prefix,
        String fileTypes,
        long maxBytes,
        List<CandidateFile> out
    ) {
        DocumentFile[] children = dir.listFiles();
        if (children == null) return;
        for (DocumentFile child : children) {
            if (child == null) continue;
            String name = child.getName();
            if (name == null || name.startsWith(".")) continue;
            String relPath = prefix.isEmpty() ? name : (prefix + "/" + name);
            if (child.isDirectory()) {
                collectFiles(child, rootFolderName, treeUriStr, relPath, fileTypes, maxBytes, out);
            } else if (child.isFile()) {
                long size = child.length();
                if (size <= 0 || size > maxBytes) continue;
                String mime = child.getType() != null ? child.getType() : "application/octet-stream";
                if (!matchesFileTypeFilter(fileTypes, mime, name)) continue;
                String deltaKey = treeUriStr + "|" + relPath;
                out.add(new CandidateFile(rootFolderName, relPath, child.getUri(), name, size, child.lastModified(), mime, deltaKey));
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

        if (!canReadImages && !canReadVideo && !canReadAudio) {
            return false;
        }

        ContentResolver resolver = context.getContentResolver();
        if (canReadImages) {
            queryMediaCollection(resolver, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "Photos", "image/jpeg", fileTypes, maxBytes, out, seenKeys);
        }
        if (canReadVideo) {
            queryMediaCollection(resolver, MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "Videos", "video/mp4", fileTypes, maxBytes, out, seenKeys);
        }
        if (canReadAudio) {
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
        boolean isQPlus = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
        if (isQPlus) {
            cols.add(MediaStore.MediaColumns.RELATIVE_PATH);
            cols.add(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME);
        } else {
            cols.add(MediaStore.MediaColumns.DATA);
        }

        try (Cursor cursor = resolver.query(
            collectionUri,
            cols.toArray(new String[0]),
            null,
            null,
            MediaStore.MediaColumns.DATE_MODIFIED + " DESC"
        )) {
            if (cursor == null) return;
            int idIdx = cursor.getColumnIndex(MediaStore.MediaColumns._ID);
            int nameIdx = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int sizeIdx = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int modIdx = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
            int mimeIdx = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
            int relIdx = isQPlus ? cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH) : -1;
            int bucketIdx = isQPlus ? cursor.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME) : -1;
            int dataIdx = !isQPlus ? cursor.getColumnIndex(MediaStore.MediaColumns.DATA) : -1;

            while (cursor.moveToNext()) {
                if (idIdx < 0) continue;
                long id = cursor.getLong(idIdx);
                String name = (nameIdx >= 0) ? cursor.getString(nameIdx) : null;
                if (name == null || name.isEmpty() || name.startsWith(".")) continue;
                long size = (sizeIdx >= 0) ? cursor.getLong(sizeIdx) : 0L;
                if (size <= 0 || size > maxBytes) continue;
                long modifiedMs = (modIdx >= 0) ? (cursor.getLong(modIdx) * 1000L) : 0L;
                String mime = (mimeIdx >= 0 && cursor.getString(mimeIdx) != null) ? cursor.getString(mimeIdx) : fallbackMime;
                if ("vnd.android.document/directory".equalsIgnoreCase(mime)) continue;
                if (!matchesFileTypeFilter(fileTypes, mime, name)) continue;

                String folderName = defaultBucket;
                String relDir = "";
                if (isQPlus) {
                    if (bucketIdx >= 0 && cursor.getString(bucketIdx) != null && !cursor.getString(bucketIdx).isEmpty()) {
                        folderName = cursor.getString(bucketIdx);
                    }
                    if (relIdx >= 0 && cursor.getString(relIdx) != null) {
                        relDir = cursor.getString(relIdx);
                    }
                } else if (dataIdx >= 0 && cursor.getString(dataIdx) != null) {
                    File parent = new File(cursor.getString(dataIdx)).getParentFile();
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

                Uri contentUri = ContentUris.withAppendedId(collectionUri, id);
                String dedupeKey = "id|" + id;
                if (!seenKeys.add(dedupeKey)) continue;
                String deltaKey = "mediastore|" + id;

                out.add(new CandidateFile(folderName, relPath, contentUri, name, size, modifiedMs, mime, deltaKey));
            }
        } catch (Exception ignored) {
        }
    }

    private static String computeSha256(ContentResolver resolver, Uri uri) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) throw new IOException("Unable to open input stream");
            byte[] buf = new byte[65536];
            int read;
            while ((read = is.read(buf)) != -1) {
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

    private static boolean uploadSingleFile(
        Context context,
        FolderSyncStore store,
        CandidateFile item,
        String sha256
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

        try (DataOutputStream dos = new DataOutputStream(conn.getOutputStream())) {
            writeFormField(dos, boundary, "device_id", store.getOrCreateDeviceId());
            writeFormField(dos, boundary, "device_name", store.getDeviceName());
            writeFormField(dos, boundary, "source_folder", item.folderName);
            writeFormField(dos, boundary, "relative_path", item.relativePath);
            writeFormField(dos, boundary, "file_hash", sha256);
            writeFormField(dos, boundary, "last_modified_ms", String.valueOf(item.lastModified));
            writeFormField(dos, boundary, "mime_type", item.mimeType);

            String fileName = (item.fileName != null && !item.fileName.isEmpty()) ? item.fileName : "file.bin";
            dos.writeBytes("--" + boundary + "\r\n");
            dos.write(("Content-Disposition: form-data; name=\"file\"; filename=\"" + fileName.replace("\"", "_") + "\"\r\n").getBytes(StandardCharsets.UTF_8));
            dos.write(("Content-Type: " + item.mimeType + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));

            try (InputStream is = context.getContentResolver().openInputStream(item.uri)) {
                if (is == null) throw new IOException("Cannot read selected file");
                byte[] buffer = new byte[65536];
                int bytesRead;
                while ((bytesRead = is.read(buffer)) != -1) {
                    dos.write(buffer, 0, bytesRead);
                }
            }
            dos.writeBytes("\r\n--" + boundary + "--\r\n");
            dos.flush();
        }

        int statusCode = conn.getResponseCode();
        InputStream respStream = statusCode >= 400 ? conn.getErrorStream() : conn.getInputStream();
        String respText = "";
        if (respStream != null) {
            try (BufferedReader br = new BufferedReader(new InputStreamReader(respStream, StandardCharsets.UTF_8))) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
                respText = sb.toString();
            }
        }
        conn.disconnect();

        if (statusCode == 200 || statusCode == 201) {
            return true;
        }
        throw new IOException("HTTP " + statusCode + (respText.isEmpty() ? "" : ": " + respText));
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

    private static SyncResult runSyncInternal(Context context, boolean manualTrigger, ProgressListener listener, StopCheck stopCheck, SyncResult result) {
        FolderSyncStore store = new FolderSyncStore(context);

        if (!store.isConsentAccepted()) {
            result.summary = "Consent not accepted";
            return result;
        }
        if (!manualTrigger && store.isPaused()) {
            result.summary = "Sync paused by user";
            return result;
        }
        if (store.getApiBaseUrl().isEmpty() || store.getAuthToken().isEmpty()) {
            result.summary = "Sign in to sync";
            return result;
        }

        boolean gentle = !manualTrigger && store.isGentleMode();
        if (gentle) {
            try {
                Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);
            } catch (Exception ignored) {
            }
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm != null && pm.isPowerSaveMode()) {
                result.summary = "Deferred while device Power Saver is active";
                store.setLastSync(nowIso(), "deferred_power_saver");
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

        for (JSONObject folderObj : folders) {
            String uriStr = folderObj.optString("uri", "");
            String folderName = folderObj.optString("name", "Selected Folder");
            if (uriStr.isEmpty()) continue;
            try {
                Uri treeUri = Uri.parse(uriStr);
                DocumentFile root = DocumentFile.fromTreeUri(context, treeUri);
                if (root != null && root.exists() && root.isDirectory()) {
                    collectFiles(root, folderName, uriStr, "", fileTypes, maxBytes, candidates);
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
            if (!hasMediaPermission && folders.isEmpty()) {
                result.summary = "Grant storage/media permission to auto-sync";
                return result;
            }
            result.summary = "No new files found";
            store.setLastSync(nowIso(), "success");
            return result;
        }

        if (gentle) {
            Collections.sort(candidates, Comparator.comparingLong(c -> c.size));
        }

        JSONObject deltaMap = store.getDeltaMap();
        ContentResolver resolver = context.getContentResolver();
        int total = candidates.size();
        int index = 0;
        int batchFileLimit = gentle ? store.getBatchMaxFiles() : Integer.MAX_VALUE;
        long batchByteLimit = gentle ? ((long) store.getBatchMaxMb() * 1024L * 1024L) : Long.MAX_VALUE;
        int throttleDelayMs = gentle ? store.getThrottleDelayMs() : 50;
        long uploadedBytesThisRun = 0L;
        boolean batchCapped = false;

        for (CandidateFile item : candidates) {
            index++;
            if (!manualTrigger && store.isPaused()) {
                result.summary = "Paused mid-sync";
                break;
            }
            if (stopCheck != null && stopCheck.shouldStop()) {
                result.retryRecommended = true;
                result.summary = "Resuming remaining files in next background batch";
                break;
            }

            if (gentle && (result.uploaded >= batchFileLimit || (result.uploaded > 0 && uploadedBytesThisRun + item.size > batchByteLimit))) {
                batchCapped = true;
                break;
            }

            if (listener != null) {
                listener.onProgress("Checking " + item.relativePath, index, total);
            }

            JSONObject prev = deltaMap.optJSONObject(item.deltaKey);
            if (prev != null && prev.optLong("lastModified", -1) == item.lastModified && prev.optLong("size", -1) == item.size) {
                result.skipped++;
                continue;
            }

            try {
                String hash = computeSha256(resolver, item.uri);
                if (prev != null && hash.equals(prev.optString("hash"))) {
                    store.putDeltaEntry(item.deltaKey, hash, item.lastModified, item.size);
                    result.skipped++;
                    continue;
                }

                if (listener != null) {
                    listener.onProgress("Uploading " + item.relativePath + " (" + index + "/" + total + ")", index, total);
                }

                uploadSingleFile(context, store, item, hash);
                store.putDeltaEntry(item.deltaKey, hash, item.lastModified, item.size);
                store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "uploaded", "Synced to studio");
                result.uploaded++;
                uploadedBytesThisRun += item.size;

                if (throttleDelayMs > 0) {
                    try {
                        Thread.sleep(throttleDelayMs);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                }
            } catch (Exception e) {
                store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "failed", e.getMessage());
                result.failed++;
                result.retryRecommended = true;
            }
        }

        String status = result.failed > 0 ? "partial_error" : (batchCapped ? "throttled_batch" : "success");
        result.summary = "Uploaded " + result.uploaded + ", skipped " + result.skipped + ", failed " + result.failed
            + (batchCapped ? " (paused batch to save battery; remaining files queued for next cycle)" : "");
        store.setLastSync(nowIso(), status);
        if (result.uploaded > 0 || result.failed > 0 || batchCapped) {
            store.appendLog(nowIso(), "Studio Sync", "Batch Summary", uploadedBytesThisRun, status, result.summary);
        }
        return result;
    }
}
