package com.wave.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Re-schedules periodic 1-hour sync and resumes any interrupted sync
 * after device reboot or app update without requiring the user to open the app.
 */
public class FolderSyncBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            Context appContext = context.getApplicationContext();
            FolderSyncStore store = new FolderSyncStore(appContext);
            if (store.isConsentAccepted()) {
                FolderSyncWorker.reschedule(appContext);
                if (!store.isPaused() && !store.getApiBaseUrl().isEmpty() && !store.getAuthToken().isEmpty()) {
                    FolderSyncWorker.triggerImmediate(appContext, false);
                }
            }
        }
    }
}
