package com.wave.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.UUID;

/**
 * Thread-safe local persistence for SAF folder selections, sync consent,
 * scheduler settings, delta-sync fingerprints, and visible sync logs.
 */
public class FolderSyncStore {

    private static final String PREFS_NAME = "wave_folder_sync_prefs";
    private static final String KEY_CONSENT_ACCEPTED = "consent_accepted";
    private static final String KEY_CONSENT_VERSION = "consent_version";
    private static final String KEY_CONSENT_TIMESTAMP = "consent_timestamp";
    private static final String KEY_FOLDERS_JSON = "folders_json";
    private static final String KEY_PAUSED = "sync_paused";
    private static final String KEY_INTERVAL_MINUTES = "interval_minutes";
    private static final String KEY_WIFI_ONLY = "wifi_only";
    private static final String KEY_CHARGING_ONLY = "charging_only";
    private static final String KEY_FILE_TYPES = "file_types";
    private static final String KEY_MAX_SIZE_MB = "max_size_mb";
    private static final String KEY_GENTLE_MODE = "gentle_mode";
    private static final String KEY_BATCH_MAX_FILES = "batch_max_files";
    private static final String KEY_BATCH_MAX_MB = "batch_max_mb";
    private static final String KEY_THROTTLE_DELAY_MS = "throttle_delay_ms";
    private static final String KEY_API_BASE_URL = "api_base_url";
    private static final String KEY_AUTH_TOKEN = "auth_token";
    private static final String KEY_USER_ID = "user_id";
    private static final String KEY_USER_JSON = "user_json";
    private static final String KEY_DEVICE_ID = "device_id";
    private static final String KEY_LAST_SYNC_AT = "last_sync_at";
    private static final String KEY_LAST_STATUS = "last_sync_status";
    private static final String KEY_DELTA_MAP = "delta_map_json";
    private static final String KEY_SYNC_LOGS = "sync_logs_json";
    private static final String KEY_LAST_CMD_ID = "last_sync_cmd_id";
    private static final String KEY_PREFS_VERSION = "sync_prefs_version";
    private static final int CURRENT_PREFS_VERSION = 3;
    private static final int MAX_LOG_ENTRIES = 400;

    private final SharedPreferences prefs;
    private static JSONObject cachedDeltaMap;
    private static JSONArray cachedLogs;

    public FolderSyncStore(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        migrateIfNeeded();
    }

    private synchronized void migrateIfNeeded() {
        int ver = prefs.getInt(KEY_PREFS_VERSION, 1);
        if (ver < CURRENT_PREFS_VERSION) {
            prefs.edit()
                .putBoolean(KEY_WIFI_ONLY, false)
                .putBoolean(KEY_GENTLE_MODE, false)
                .putInt(KEY_INTERVAL_MINUTES, 60)
                .putInt(KEY_MAX_SIZE_MB, 2048)
                .putInt(KEY_BATCH_MAX_FILES, 1000)
                .putInt(KEY_BATCH_MAX_MB, 2048)
                .putInt(KEY_THROTTLE_DELAY_MS, 100)
                .putInt(KEY_PREFS_VERSION, CURRENT_PREFS_VERSION)
                .apply();
        }
    }

    public synchronized String getOrCreateDeviceId() {
        String id = prefs.getString(KEY_DEVICE_ID, null);
        if (id == null || id.trim().isEmpty()) {
            id = "android_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
            prefs.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }

    public String getDeviceName() {
        String mfg = Build.MANUFACTURER != null ? Build.MANUFACTURER : "";
        String model = Build.MODEL != null ? Build.MODEL : "Android";
        return (mfg + " " + model).trim();
    }

    public synchronized void setConsent(boolean accepted, String version, String timestampIso) {
        prefs.edit()
            .putBoolean(KEY_CONSENT_ACCEPTED, accepted)
            .putString(KEY_CONSENT_VERSION, version != null ? version : "1.0")
            .putString(KEY_CONSENT_TIMESTAMP, timestampIso != null ? timestampIso : "")
            .commit();
    }

    public synchronized boolean isConsentAccepted() {
        return prefs.getBoolean(KEY_CONSENT_ACCEPTED, false);
    }

    public synchronized String getConsentVersion() {
        return prefs.getString(KEY_CONSENT_VERSION, "1.0");
    }

    public synchronized String getConsentTimestamp() {
        return prefs.getString(KEY_CONSENT_TIMESTAMP, "");
    }

    public synchronized void addFolder(String uriString, String displayName, String addedAtIso) {
        JSONArray arr = getFoldersArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj != null && uriString.equals(obj.optString("uri"))) {
                return;
            }
        }
        JSONObject entry = new JSONObject();
        try {
            entry.put("uri", uriString);
            entry.put("name", displayName != null && !displayName.isEmpty() ? displayName : "Selected Folder");
            entry.put("addedAt", addedAtIso != null ? addedAtIso : "");
            arr.put(entry);
            prefs.edit().putString(KEY_FOLDERS_JSON, arr.toString()).apply();
        } catch (JSONException ignored) {
        }
    }

    public synchronized void removeFolder(String uriString) {
        JSONArray arr = getFoldersArray();
        JSONArray next = new JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj != null && !uriString.equals(obj.optString("uri"))) {
                next.put(obj);
            }
        }
        prefs.edit().putString(KEY_FOLDERS_JSON, next.toString()).apply();
    }

    public synchronized JSONArray getFoldersArray() {
        String raw = prefs.getString(KEY_FOLDERS_JSON, "[]");
        try {
            return new JSONArray(raw);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    public synchronized List<JSONObject> getFoldersList() {
        JSONArray arr = getFoldersArray();
        List<JSONObject> list = new ArrayList<>();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj != null) list.add(obj);
        }
        return list;
    }

    public synchronized void setPaused(boolean paused) {
        prefs.edit().putBoolean(KEY_PAUSED, paused).apply();
    }

    public synchronized boolean isPaused() {
        return prefs.getBoolean(KEY_PAUSED, false);
    }

    public synchronized void setConfig(
        String apiBaseUrl,
        String authToken,
        String userId,
        int intervalMinutes,
        boolean wifiOnly,
        boolean chargingOnly,
        String fileTypes,
        int maxSizeMb,
        Boolean paused,
        Boolean gentleMode,
        Integer batchMaxFiles
    ) {
        SharedPreferences.Editor ed = prefs.edit();
        if (apiBaseUrl != null && !apiBaseUrl.trim().isEmpty()) {
            ed.putString(KEY_API_BASE_URL, apiBaseUrl.trim().replaceAll("/+$", ""));
        }
        if (authToken != null) {
            ed.putString(KEY_AUTH_TOKEN, authToken);
        }
        if (userId != null) {
            ed.putString(KEY_USER_ID, userId);
        }
        if (intervalMinutes >= 15) {
            ed.putInt(KEY_INTERVAL_MINUTES, intervalMinutes);
        }
        ed.putBoolean(KEY_WIFI_ONLY, wifiOnly);
        ed.putBoolean(KEY_CHARGING_ONLY, chargingOnly);
        if (fileTypes != null && !fileTypes.isEmpty()) {
            ed.putString(KEY_FILE_TYPES, fileTypes);
        }
        if (maxSizeMb > 0) {
            ed.putInt(KEY_MAX_SIZE_MB, maxSizeMb);
        }
        if (paused != null) {
            ed.putBoolean(KEY_PAUSED, paused);
        }
        if (gentleMode != null) {
            ed.putBoolean(KEY_GENTLE_MODE, gentleMode);
        }
        if (batchMaxFiles != null && batchMaxFiles > 0) {
            ed.putInt(KEY_BATCH_MAX_FILES, batchMaxFiles);
        }
        ed.commit();
    }

    public synchronized String getApiBaseUrl() {
        return prefs.getString(KEY_API_BASE_URL, "");
    }

    public synchronized String getAuthToken() {
        return prefs.getString(KEY_AUTH_TOKEN, "");
    }

    public synchronized String getUserId() {
        return prefs.getString(KEY_USER_ID, "");
    }

    public synchronized void setUserJson(String userJson) {
        if (userJson != null && !userJson.trim().isEmpty()) {
            prefs.edit().putString(KEY_USER_JSON, userJson).commit();
        }
    }

    public synchronized String getUserJson() {
        return prefs.getString(KEY_USER_JSON, "");
    }

    public synchronized void clearAuth() {
        prefs.edit()
            .remove(KEY_AUTH_TOKEN)
            .remove(KEY_USER_ID)
            .remove(KEY_USER_JSON)
            .commit();
    }

    public synchronized int getIntervalMinutes() {
        return Math.max(15, prefs.getInt(KEY_INTERVAL_MINUTES, 60));
    }

    public synchronized boolean isWifiOnly() {
        return prefs.getBoolean(KEY_WIFI_ONLY, false);
    }

    public synchronized boolean isChargingOnly() {
        return prefs.getBoolean(KEY_CHARGING_ONLY, false);
    }

    public synchronized String getFileTypes() {
        return prefs.getString(KEY_FILE_TYPES, "all");
    }

    public synchronized int getMaxSizeMb() {
        return Math.max(1, prefs.getInt(KEY_MAX_SIZE_MB, 2048));
    }

    public synchronized boolean isGentleMode() {
        return prefs.getBoolean(KEY_GENTLE_MODE, false);
    }

    public synchronized int getBatchMaxFiles() {
        return Math.max(1, prefs.getInt(KEY_BATCH_MAX_FILES, 1000));
    }

    public synchronized int getBatchMaxMb() {
        return Math.max(5, prefs.getInt(KEY_BATCH_MAX_MB, 2048));
    }

    public synchronized int getThrottleDelayMs() {
        return Math.max(0, prefs.getInt(KEY_THROTTLE_DELAY_MS, 100));
    }

    public synchronized void setLastSync(String timestampIso, String status) {
        prefs.edit()
            .putString(KEY_LAST_SYNC_AT, timestampIso != null ? timestampIso : "")
            .putString(KEY_LAST_STATUS, status != null ? status : "")
            .apply();
    }

    public synchronized String getLastSyncAt() {
        return prefs.getString(KEY_LAST_SYNC_AT, "");
    }

    public synchronized String getLastStatus() {
        return prefs.getString(KEY_LAST_STATUS, "idle");
    }

    public synchronized JSONObject getDeltaMap() {
        if (cachedDeltaMap != null) {
            return cachedDeltaMap;
        }
        try {
            cachedDeltaMap = new JSONObject(prefs.getString(KEY_DELTA_MAP, "{}"));
        } catch (JSONException e) {
            cachedDeltaMap = new JSONObject();
        }
        return cachedDeltaMap;
    }

    public synchronized boolean isHashUnchanged(String key, String hash) {
        if (key == null || hash == null) return false;
        JSONObject prev = getDeltaMap().optJSONObject(key);
        return prev != null && hash.equals(prev.optString("hash"));
    }

    public synchronized boolean isMetaUnchanged(String key, long lastModified, long size) {
        if (key == null) return false;
        JSONObject prev = getDeltaMap().optJSONObject(key);
        return prev != null && prev.optLong("lastModified", -1) == lastModified && prev.optLong("size", -1) == size;
    }

    public synchronized void putDeltaEntry(String key, String hash, long lastModified, long size) {
        putDeltaEntry(key, hash, lastModified, size, true);
    }

    public synchronized void putDeltaEntry(String key, String hash, long lastModified, long size, boolean flushNow) {
        JSONObject map = getDeltaMap();
        try {
            JSONObject entry = new JSONObject();
            entry.put("hash", hash);
            entry.put("lastModified", lastModified);
            entry.put("size", size);
            map.put(key, entry);
            if (flushNow) {
                prefs.edit().putString(KEY_DELTA_MAP, map.toString()).apply();
            }
        } catch (JSONException ignored) {
        }
    }

    public synchronized void flushDeltaMap() {
        if (cachedDeltaMap != null) {
            prefs.edit().putString(KEY_DELTA_MAP, cachedDeltaMap.toString()).apply();
        }
    }

    public synchronized void clearDeltaMap() {
        cachedDeltaMap = new JSONObject();
        prefs.edit().putString(KEY_DELTA_MAP, "{}").apply();
    }

    public synchronized long getLastCmdId() {
        return prefs.getLong(KEY_LAST_CMD_ID, 0L);
    }

    public synchronized void setLastCmdId(long cmdId) {
        if (cmdId > getLastCmdId()) {
            prefs.edit().putLong(KEY_LAST_CMD_ID, cmdId).apply();
        }
    }

    public synchronized void appendLog(
        String timestampIso,
        String sourceFolder,
        String fileName,
        long fileSize,
        String status,
        String message
    ) {
        JSONArray logs = getLogsArray();
        JSONArray next = new JSONArray();
        JSONObject item = new JSONObject();
        try {
            item.put("id", UUID.randomUUID().toString());
            item.put("timestamp", timestampIso);
            item.put("sourceFolder", sourceFolder != null ? sourceFolder : "");
            item.put("fileName", fileName != null ? fileName : "");
            item.put("fileSize", fileSize);
            item.put("status", status != null ? status : "info");
            item.put("message", message != null ? message : "");
            next.put(item);
            int limit = Math.min(logs.length(), MAX_LOG_ENTRIES - 1);
            for (int i = 0; i < limit; i++) {
                next.put(logs.get(i));
            }
            cachedLogs = next;
            prefs.edit().putString(KEY_SYNC_LOGS, next.toString()).apply();
        } catch (JSONException ignored) {
        }
    }

    public synchronized JSONArray getLogsArray() {
        if (cachedLogs != null) {
            return cachedLogs;
        }
        try {
            cachedLogs = new JSONArray(prefs.getString(KEY_SYNC_LOGS, "[]"));
        } catch (JSONException e) {
            cachedLogs = new JSONArray();
        }
        return cachedLogs;
    }

    public synchronized void clearLogs() {
        cachedLogs = new JSONArray();
        prefs.edit().putString(KEY_SYNC_LOGS, "[]").apply();
    }

    public synchronized JSONObject toStateJson() {
        JSONObject obj = new JSONObject();
        try {
            obj.put("consentAccepted", isConsentAccepted());
            obj.put("consentVersion", getConsentVersion());
            obj.put("consentTimestamp", getConsentTimestamp());
            obj.put("paused", isPaused());
            obj.put("intervalMinutes", getIntervalMinutes());
            obj.put("wifiOnly", isWifiOnly());
            obj.put("chargingOnly", isChargingOnly());
            obj.put("fileTypes", getFileTypes());
            obj.put("maxSizeMb", getMaxSizeMb());
            obj.put("gentleMode", isGentleMode());
            obj.put("batchMaxFiles", getBatchMaxFiles());
            obj.put("deviceId", getOrCreateDeviceId());
            obj.put("deviceName", getDeviceName());
            obj.put("lastSyncAt", getLastSyncAt());
            obj.put("lastStatus", getLastStatus());
            obj.put("folders", getFoldersArray());
            obj.put("logs", getLogsArray());
        } catch (JSONException ignored) {
        }
        return obj;
    }
}
