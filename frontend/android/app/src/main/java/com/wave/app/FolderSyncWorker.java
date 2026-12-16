package com.wave.app;

import android.app.Notification;
import android.content.Context;
import android.content.pm.ServiceInfo;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.ForegroundInfo;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.TimeUnit;

/**
 * WorkManager worker for scheduled periodic background sync and retryable immediate sync.
 * Runs as a foreground worker showing the persistent "Syncing to Studio" notification.
 */
public class FolderSyncWorker extends Worker {

    public static final String PERIODIC_WORK_NAME = "wave_studio_folder_sync_periodic";
    public static final String ONE_TIME_WORK_NAME = "wave_studio_folder_sync_now";

    public FolderSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    public static void reschedule(Context context) {
        FolderSyncStore store = new FolderSyncStore(context);
        WorkManager wm = WorkManager.getInstance(context.getApplicationContext());

        if (!store.isConsentAccepted() || store.isPaused() || store.getFoldersList().isEmpty()) {
            wm.cancelUniqueWork(PERIODIC_WORK_NAME);
            return;
        }

        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(store.isWifiOnly() ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .setRequiresCharging(store.isChargingOnly())
            .setRequiresBatteryNotLow(store.isGentleMode())
            .build();

        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(
            FolderSyncWorker.class,
            store.getIntervalMinutes(),
            TimeUnit.MINUTES,
            15,
            TimeUnit.MINUTES
        )
            .setInitialDelay(15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 5, TimeUnit.MINUTES)
            .build();

        wm.enqueueUniquePeriodicWork(PERIODIC_WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, req);
    }

    public static void cancelAll(Context context) {
        WorkManager wm = WorkManager.getInstance(context.getApplicationContext());
        wm.cancelUniqueWork(PERIODIC_WORK_NAME);
        wm.cancelUniqueWork(ONE_TIME_WORK_NAME);
    }

    public static void triggerImmediate(Context context) {
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build();

        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(FolderSyncWorker.class)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build();

        WorkManager.getInstance(context.getApplicationContext())
            .enqueueUniqueWork(ONE_TIME_WORK_NAME, ExistingWorkPolicy.REPLACE, req);
    }

    private ForegroundInfo createForegroundInfo(String contentText, int progress, int max) {
        Notification notification = FolderSyncNotificationHelper.buildNotification(
            getApplicationContext(),
            "Syncing to Studio",
            contentText,
            progress,
            max,
            max == 0
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return new ForegroundInfo(
                FolderSyncNotificationHelper.NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            );
        }
        return new ForegroundInfo(FolderSyncNotificationHelper.NOTIFICATION_ID, notification);
    }

    @NonNull
    @Override
    public Result doWork() {
        if (FolderSyncNotificationHelper.NOTIFICATIONS_ENABLED) {
            try {
                setForegroundAsync(createForegroundInfo("Checking selected folders...", 0, 0));
            } catch (Exception ignored) {
            }
        }

        FolderSyncEngine.SyncResult result = FolderSyncEngine.runSync(
            getApplicationContext(),
            false,
            FolderSyncNotificationHelper.NOTIFICATIONS_ENABLED
                ? (text, done, total) -> FolderSyncNotificationHelper.updateNotification(
                    getApplicationContext(),
                    "Syncing to Studio",
                    text,
                    done,
                    total,
                    total == 0
                )
                : null
        );

        WaveFolderSyncPlugin.notifyStateChanged();

        if (result.retryRecommended && getRunAttemptCount() < 3) {
            return Result.retry();
        }
        return Result.success();
    }
}
