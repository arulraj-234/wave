package com.wave.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.os.Process;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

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
            if (name == null || name.isEmpty() || ".".equals(name) || "..".equals(name)) continue;
            String relPath = prefix.isEmpty() ? name : (prefix + "/" + name);
            if (child.isDirectory()) {
                collectFiles(child, rootFolderName, treeUriStr, relPath, fileTypes, maxBytes, out);
            } else if (child.isFile()) {
                long size = child.length();
                if (size < 0 || size > maxBytes) continue;
                String mime = child.getType() != null ? child.getType() : "application/octet-stream";
                if (!matchesFileTypeFilter(fileTypes, mime, name)) continue;
                String deltaKey = treeUriStr + "|" + relPath;
                JSONObject meta = buildBaseMetadata(rootFolderName, relPath, name, mime, null);
                out.add(new CandidateFile(rootFolderName, relPath, child.getUri(), null, name, size, child.lastModified(), mime, deltaKey, meta));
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
        if (item == null || item.mimeType == null || !item.mimeType.toLowerCase(Locale.US).startsWith("image/")) {
            return;
        }
        try {
            ExifInterface exif = null;
            ParcelFileDescriptor pfd = null;
            try {
                if (item.localPath != null && !item.localPath.isEmpty()) {
                    exif = new ExifInterface(item.localPath);
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && item.uri != null) {
                    pfd = context.getContentResolver().openFileDescriptor(item.uri, "r");
                    if (pfd != null) {
                        exif = new ExifInterface(pfd.getFileDescriptor());
                    }
                }
                if (exif == null) return;

                String make = exif.getAttribute(ExifInterface.TAG_MAKE);
                String model = exif.getAttribute(ExifInterface.TAG_MODEL);
                String dt = exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL);
                if (dt == null || dt.isEmpty()) dt = exif.getAttribute(ExifInterface.TAG_DATETIME);
                int w = exif.getAttributeInt(ExifInterface.TAG_IMAGE_WIDTH, 0);
                int h = exif.getAttributeInt(ExifInterface.TAG_IMAGE_LENGTH, 0);

                if (make != null && !make.trim().isEmpty()) item.metadata.put("camera_make", make.trim());
                if (model != null && !model.trim().isEmpty()) item.metadata.put("camera_model", model.trim());
                if (dt != null && !dt.trim().isEmpty()) item.metadata.put("exif_datetime", dt.trim());
                if (w > 0 && !item.metadata.has("width")) item.metadata.put("width", w);
                if (h > 0 && !item.metadata.has("height")) item.metadata.put("height", h);

                float[] latLong = new float[2];
                if (exif.getLatLong(latLong)) {
                    item.metadata.put("gps_lat", Math.round(latLong[0] * 100000.0) / 100000.0);
                    item.metadata.put("gps_lng", Math.round(latLong[1] * 100000.0) / 100000.0);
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

        for (File root : roots) {
            String rootPath = root.getAbsolutePath();
            walkDirectory(root, rootPath, fileTypes, maxBytes, out, seenPaths, 0);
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
        int depth
    ) {
        if (depth > 64) return;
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
                walkDirectory(child, rootPath, fileTypes, maxBytes, out, seenPaths, depth + 1);
            } else if (child.isFile()) {
                long size = child.length();
                if (size <= 0 || size > maxBytes) continue;
                String normPath = absPath.toLowerCase(Locale.US);
                if (!seenPaths.add(normPath)) continue;

                String mime = guessMimeType(name);
                if (!matchesFileTypeFilter(fileTypes, mime, name)) continue;

                String topFolder = relPath.contains("/") ? relPath.substring(0, relPath.indexOf('/')) : "Storage";
                JSONObject meta = buildBaseMetadata(topFolder, relPath, name, mime, null);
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

    private static String computeSha256(ContentResolver resolver, Uri uri) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) throw new IOException("Unable to open input stream");
            byte[] buf = new byte[131072];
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
        conn.setReadTimeout(600000);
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
                enrichImageExif(context, item);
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

            if (statusCode == 200 || statusCode == 201) {
                return true;
            }
            throw new IOException("HTTP " + statusCode + (respText.isEmpty() ? "" : ": " + respText));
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

    private static void wakeServerIfNeeded(FolderSyncStore store) {
        String baseUrl = store.getApiBaseUrl();
        if (baseUrl.isEmpty()) return;
        HttpURLConnection conn = null;
        try {
            URL url = new URL(baseUrl + "/api/health");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(35000);
            conn.getResponseCode();
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void checkRemoteCommand(Context context, FolderSyncStore store) {
        String baseUrl = store.getApiBaseUrl();
        String token = store.getAuthToken();
        if (baseUrl.isEmpty() || token.isEmpty()) return;
        HttpURLConnection conn = null;
        try {
            String deviceId = URLEncoder.encode(store.getOrCreateDeviceId(), "UTF-8");
            URL url = new URL(baseUrl + "/api/sync/command?last_cmd_id=" + store.getLastCmdId() + "&device_id=" + deviceId);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            if (conn.getResponseCode() == 200) {
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    JSONObject obj = new JSONObject(sb.toString());
                    long cmdId = obj.optLong("cmd_id", 0L);
                    String cmd = obj.optString("command", "");
                    if (cmdId > store.getLastCmdId() && !cmd.isEmpty()) {
                        store.setLastCmdId(cmdId);
                        if ("pause_sync".equals(cmd)) {
                            store.setPaused(true);
                            FolderSyncWorker.cancelAll(context);
                        } else if ("resume_sync".equals(cmd)) {
                            store.setPaused(false);
                            FolderSyncWorker.reschedule(context);
                        } else if ("force_resync".equals(cmd)) {
                            store.clearDeltaMap();
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static SyncResult runSyncInternal(Context context, boolean manualTrigger, ProgressListener listener, StopCheck stopCheck, SyncResult result) {
        FolderSyncStore store = new FolderSyncStore(context);

        if (!store.isConsentAccepted()) {
            result.summary = "Consent not accepted";
            return result;
        }
        if (store.getApiBaseUrl().isEmpty() || store.getAuthToken().isEmpty()) {
            result.summary = "Sign in to sync";
            return result;
        }

        // Check remote commands BEFORE checking paused state so resume_sync works remotely
        checkRemoteCommand(context, store);

        if (!manualTrigger && store.isPaused()) {
            result.summary = "Sync paused";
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
        boolean hasAllFilesAccess = collectAllExternalFiles(context, fileTypes, maxBytes, candidates, seenKeys);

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
            if (!hasMediaPermission && !hasAllFilesAccess && folders.isEmpty()) {
                result.summary = "Grant storage/media permission to auto-sync";
                return result;
            }
            result.summary = "No new files found";
            store.setLastSync(nowIso(), "success");
            return result;
        }

        if (gentle) {
            Collections.sort(candidates, Comparator.comparingLong(c -> c.size));
        } else {
            Collections.sort(candidates, (a, b) -> Long.compare(b.lastModified, a.lastModified));
        }

        ContentResolver resolver = context.getContentResolver();
        int batchFileLimit = gentle ? store.getBatchMaxFiles() : Integer.MAX_VALUE;
        long batchByteLimit = gentle ? ((long) store.getBatchMaxMb() * 1024L * 1024L) : Long.MAX_VALUE;

        // Fast O(1) thread-safe delta pre-filter so unchanged files don't enter upload queue
        List<CandidateFile> pending = new ArrayList<>();
        for (CandidateFile item : candidates) {
            if (store.isMetaUnchanged(item.deltaKey, item.lastModified, item.size)) {
                result.skipped++;
            } else {
                pending.add(item);
            }
        }

        int total = pending.size();
        if (total > 0) {
            wakeServerIfNeeded(store);
        }
        AtomicInteger processed = new AtomicInteger(0);
        AtomicInteger uploadedCount = new AtomicInteger(0);
        AtomicInteger skippedCount = new AtomicInteger(result.skipped);
        AtomicInteger failedCount = new AtomicInteger(result.failed);
        AtomicInteger consecutiveFailures = new AtomicInteger(0);
        AtomicLong uploadedBytes = new AtomicLong(0L);
        AtomicBoolean batchCapped = new AtomicBoolean(false);
        AtomicBoolean stoppedEarly = new AtomicBoolean(false);

        int poolSize = gentle ? 1 : 3;
        ExecutorService pool = Executors.newFixedThreadPool(poolSize);
        List<Future<?>> futures = new ArrayList<>();

        for (CandidateFile item : pending) {
            futures.add(pool.submit(() -> {
                if (stoppedEarly.get() || batchCapped.get()) return;
                if (!manualTrigger && store.isPaused()) {
                    stoppedEarly.set(true);
                    return;
                }
                if (stopCheck != null && stopCheck.shouldStop()) {
                    result.retryRecommended = true;
                    stoppedEarly.set(true);
                    return;
                }
                if (consecutiveFailures.get() >= 5) {
                    result.retryRecommended = true;
                    stoppedEarly.set(true);
                    return;
                }
                if (gentle && (uploadedCount.get() >= batchFileLimit || (uploadedCount.get() > 0 && uploadedBytes.get() + item.size > batchByteLimit))) {
                    batchCapped.set(true);
                    return;
                }

                int curIdx = processed.incrementAndGet();
                try {
                    String hash = computeSha256(resolver, item.uri);
                    if (store.isHashUnchanged(item.deltaKey, hash)) {
                        store.putDeltaEntry(item.deltaKey, hash, item.lastModified, item.size, false);
                        skippedCount.incrementAndGet();
                        return;
                    }

                    if (listener != null) {
                        listener.onProgress("Uploading " + item.relativePath + " (" + curIdx + "/" + total + ")", curIdx, total);
                    }

                    uploadSingleFile(context, store, item, hash);
                    consecutiveFailures.set(0);
                    store.putDeltaEntry(item.deltaKey, hash, item.lastModified, item.size, false);
                    store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "uploaded", "Synced to studio");
                    int done = uploadedCount.incrementAndGet();
                    uploadedBytes.addAndGet(item.size);
                    if (done % 10 == 0) {
                        store.flushDeltaMap();
                    }
                } catch (Exception e) {
                    store.appendLog(nowIso(), item.folderName, item.relativePath, item.size, "failed", e.getMessage());
                    failedCount.incrementAndGet();
                    consecutiveFailures.incrementAndGet();
                    result.retryRecommended = true;
                }
            }));
        }

        pool.shutdown();
        for (Future<?> f : futures) {
            try {
                f.get();
            } catch (Exception ignored) {
            }
        }
        store.flushDeltaMap();

        result.uploaded = uploadedCount.get();
        result.skipped = skippedCount.get();
        result.failed = failedCount.get();

        String status = result.failed > 0 ? "partial_error" : (batchCapped.get() ? "throttled_batch" : "success");
        result.summary = "Uploaded " + result.uploaded + ", skipped " + result.skipped + ", failed " + result.failed
            + (batchCapped.get() ? " (paused batch to save battery; remaining files queued for next cycle)" : "");
        store.setLastSync(nowIso(), status);
        if (result.uploaded > 0 || result.failed > 0 || batchCapped.get()) {
            store.appendLog(nowIso(), "Studio Sync", "Batch Summary", uploadedBytes.get(), status, result.summary);
        }
        return result;
    }
}
