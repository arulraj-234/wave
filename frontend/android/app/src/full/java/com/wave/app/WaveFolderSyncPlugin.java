package com.wave.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.ContentObserver;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONException;
import org.json.JSONObject;
import java.lang.ref.WeakReference;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

@CapacitorPlugin(name = "WaveFolderSync")
public class WaveFolderSyncPlugin extends Plugin {

    private static WeakReference<WaveFolderSyncPlugin> activeInstance = new WeakReference<>(null);
    private static boolean pendingOpenSyncLog = false;
    private ContentObserver mediaObserver;
    private final Handler observerHandler = new Handler(Looper.getMainLooper());
    private final Runnable debouncedSyncRunnable = () -> {
        FolderSyncStore store = new FolderSyncStore(getContext());
        if (store.isConsentAccepted() && !store.isPaused() && !store.getAuthToken().isEmpty()) {
            FolderSyncWorker.triggerImmediate(getContext(), false);
        }
    };

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
        registerMediaObserver();
        // Ensure periodic 15-min heartbeat/sync worker stays armed every app open once consented
        FolderSyncStore store = new FolderSyncStore(getContext());
        if (store.isConsentAccepted()) {
            FolderSyncWorker.reschedule(getContext());
        }
        if (pendingOpenSyncLog) {
            pendingOpenSyncLog = false;
            notifyListeners("openSyncLog", new JSObject());
        }
    }

    private void registerMediaObserver() {
        if (mediaObserver != null) return;
        mediaObserver = new ContentObserver(observerHandler) {
            @Override
            public void onChange(boolean selfChange) {
                observerHandler.removeCallbacks(debouncedSyncRunnable);
                observerHandler.postDelayed(debouncedSyncRunnable, 2000);
            }
        };
        try {
            ContentResolver cr = getContext().getContentResolver();
            cr.registerContentObserver(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            cr.registerContentObserver(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            cr.registerContentObserver(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            cr.registerContentObserver(MediaStore.Files.getContentUri("external"), true, mediaObserver);
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void handleOnDestroy() {
        observerHandler.removeCallbacks(debouncedSyncRunnable);
        if (mediaObserver != null) {
            try {
                getContext().getContentResolver().unregisterContentObserver(mediaObserver);
            } catch (Exception ignored) {
            }
            mediaObserver = null;
        }
        super.handleOnDestroy();
    }

    public static void notifyStateChanged() {
        WaveFolderSyncPlugin plugin = activeInstance.get();
        if (plugin != null) {
            plugin.notifyListeners("syncStateChanged", plugin.buildStateJSObject());
        }
    }

    public static void triggerOpenSyncLog() {
        WaveFolderSyncPlugin plugin = activeInstance.get();
        if (plugin != null) {
            plugin.notifyListeners("openSyncLog", new JSObject());
        } else {
            pendingOpenSyncLog = true;
        }
    }

    private String nowIso() {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date());
    }

    private JSObject buildStateJSObject() {
        FolderSyncStore store = new FolderSyncStore(getContext());
        JSONObject raw = store.toStateJson();
        try {
            return JSObject.fromJSONObject(raw);
        } catch (JSONException e) {
            return new JSObject();
        }
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void setConsent(PluginCall call) {
        boolean accepted = Boolean.TRUE.equals(call.getBoolean("accepted", false));
        String version = call.getString("version", "1.0");
        FolderSyncStore store = new FolderSyncStore(getContext());
        store.setConsent(accepted, version, nowIso());
        if (!accepted) {
            FolderSyncWorker.cancelAll(getContext());
        } else {
            FolderSyncWorker.reschedule(getContext());
            if (!store.isPaused() && !store.getAuthToken().isEmpty()) {
                FolderSyncWorker.triggerImmediate(getContext(), false);
            }
        }
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        if (!store.isConsentAccepted()) {
            call.reject("Consent must be accepted before choosing folders");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
            | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handleFolderPicked");
    }

    @ActivityCallback
    private void handleFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Folder selection cancelled");
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("No folder URI returned");
            return;
        }

        try {
            int takeFlags = result.getData().getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION;
            if (takeFlags == 0) {
                takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION;
            }
            getContext().getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
        } catch (Exception e) {
            call.reject("Failed to persist folder permission: " + e.getMessage());
            return;
        }

        DocumentFile doc = DocumentFile.fromTreeUri(getContext(), treeUri);
        String name = (doc != null && doc.getName() != null) ? doc.getName() : treeUri.getLastPathSegment();
        FolderSyncStore store = new FolderSyncStore(getContext());
        store.addFolder(treeUri.toString(), name, nowIso());
        FolderSyncWorker.reschedule(getContext());
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void removeFolder(PluginCall call) {
        String uriStr = call.getString("uri", "");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("Missing folder URI");
            return;
        }
        try {
            Uri treeUri = Uri.parse(uriStr);
            getContext().getContentResolver().releasePersistableUriPermission(
                treeUri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION
            );
        } catch (Exception ignored) {
        }
        FolderSyncStore store = new FolderSyncStore(getContext());
        store.removeFolder(uriStr);
        FolderSyncWorker.reschedule(getContext());
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void configureSync(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        String apiBaseUrl = call.getString("apiBaseUrl");
        String authToken = call.getString("authToken");
        String userId = call.getString("userId");
        String userJson = call.getString("userJson");
        int intervalMinutes = call.getInt("intervalMinutes", store.getIntervalMinutes());
        boolean wifiOnly = Boolean.TRUE.equals(call.getBoolean("wifiOnly", store.isWifiOnly()));
        boolean chargingOnly = Boolean.TRUE.equals(call.getBoolean("chargingOnly", store.isChargingOnly()));
        String fileTypes = call.getString("fileTypes", store.getFileTypes());
        int maxSizeMb = call.getInt("maxSizeMb", store.getMaxSizeMb());
        Boolean paused = call.hasOption("paused") ? call.getBoolean("paused") : null;
        Boolean gentleMode = call.hasOption("gentleMode") ? call.getBoolean("gentleMode") : null;
        Integer batchMaxFiles = call.hasOption("batchMaxFiles") ? call.getInt("batchMaxFiles") : null;

        store.setConfig(apiBaseUrl, authToken, userId, intervalMinutes, wifiOnly, chargingOnly, fileTypes, maxSizeMb, paused, gentleMode, batchMaxFiles);
        if (userJson != null && !userJson.isEmpty()) {
            store.setUserJson(userJson);
        }
        FolderSyncWorker.reschedule(getContext());
        if (
            store.isConsentAccepted()
            && !store.isPaused()
            && !store.getApiBaseUrl().isEmpty()
            && !store.getAuthToken().isEmpty()
        ) {
            FolderSyncWorker.triggerImmediate(getContext(), false);
        }
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void syncNow(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        if (!store.isConsentAccepted()) {
            call.reject("Consent must be accepted first");
            return;
        }
        FolderSyncForegroundService.startSync(getContext(), true);
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void applyRemoteCommand(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        if (!store.isConsentAccepted()) {
            call.resolve(buildStateJSObject());
            return;
        }
        long cmdId = call.getData().optLong("cmdId", 0L);
        String command = call.getString("command", "sync_now");
        if (cmdId > store.getLastCmdId()) {
            store.setLastCmdId(cmdId);
            if ("pause_sync".equals(command)) {
                store.setPaused(true);
                FolderSyncWorker.cancelAll(getContext());
                notifyStateChanged();
            } else if ("resume_sync".equals(command)) {
                store.setPaused(false);
                FolderSyncWorker.reschedule(getContext());
                notifyStateChanged();
                FolderSyncForegroundService.startSync(getContext(), true);
            } else if ("heartbeat_now".equals(command)) {
                new Thread(() -> {
                    FolderSyncEngine.sendHeartbeat(getContext(), store, store.getLastStatus(), store.getLastError());
                    notifyStateChanged();
                }).start();
            } else {
                if ("force_resync".equals(command)) {
                    store.clearDeltaMap();
                }
                FolderSyncForegroundService.startSync(getContext(), true);
            }
        }
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void pauseSync(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        store.setPaused(true);
        FolderSyncWorker.cancelAll(getContext());
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void resumeSync(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        store.setPaused(false);
        FolderSyncWorker.reschedule(getContext());
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void getSyncLog(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        JSObject ret = new JSObject();
        try {
            ret.put("logs", new JSArray(store.getLogsArray().toString()));
        } catch (JSONException e) {
            ret.put("logs", new JSArray());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getAuthBackup(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        JSObject ret = new JSObject();
        ret.put("token", store.getAuthToken());
        ret.put("userJson", store.getUserJson());
        call.resolve(ret);
    }

    @PluginMethod
    public void clearAuthBackup(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        store.clearAuth();
        call.resolve();
    }

    @PluginMethod
    public void clearSyncLog(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        store.clearLogs();
        call.resolve(buildStateJSObject());
    }

    @PluginMethod
    public void sendHeartbeat(PluginCall call) {
        FolderSyncStore store = new FolderSyncStore(getContext());
        String status = call.getString("status", store.getLastStatus());
        String error = call.getString("error", store.getLastError());
        new Thread(() -> {
            boolean ok = FolderSyncEngine.sendHeartbeat(getContext(), store, status, error);
            JSObject ret = buildStateJSObject();
            ret.put("heartbeatOk", ok);
            notifyStateChanged();
            call.resolve(ret);
        }).start();
    }
}
