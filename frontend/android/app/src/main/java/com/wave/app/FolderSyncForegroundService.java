package com.wave.app;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.ServiceCompat;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Foreground service showing a persistent "Syncing to Studio" notification
 * during active manual or scheduled folder sync runs.
 */
public class FolderSyncForegroundService extends Service {

    public static final String EXTRA_MANUAL_TRIGGER = "manual_trigger";
    private static final ExecutorService SILENT_EXECUTOR = Executors.newSingleThreadExecutor();
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    public static void startSync(Context context, boolean manualTrigger) {
        if (!FolderSyncNotificationHelper.NOTIFICATIONS_ENABLED) {
            final Context appContext = context.getApplicationContext();
            SILENT_EXECUTOR.submit(() -> {
                try {
                    FolderSyncEngine.runSync(appContext, manualTrigger, null);
                } finally {
                    WaveFolderSyncPlugin.notifyStateChanged();
                }
            });
            return;
        }
        Intent intent = new Intent(context, FolderSyncForegroundService.class);
        intent.putExtra(EXTRA_MANUAL_TRIGGER, manualTrigger);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent);
        } else {
            context.startService(intent);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        boolean manual = intent != null && intent.getBooleanExtra(EXTRA_MANUAL_TRIGGER, true);
        Notification notification = FolderSyncNotificationHelper.buildNotification(
            this,
            "Syncing to Studio",
            "Checking selected folders...",
            0,
            0,
            true
        );

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                FolderSyncNotificationHelper.NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            );
        } else {
            startForeground(FolderSyncNotificationHelper.NOTIFICATION_ID, notification);
        }

        executor.submit(() -> {
            try {
                FolderSyncEngine.runSync(getApplicationContext(), manual, (text, done, total) ->
                    FolderSyncNotificationHelper.updateNotification(
                        getApplicationContext(),
                        "Syncing to Studio",
                        text,
                        done,
                        total,
                        total == 0
                    )
                );
            } finally {
                WaveFolderSyncPlugin.notifyStateChanged();
                stopForeground(true);
                stopSelf(startId);
            }
        });

        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
