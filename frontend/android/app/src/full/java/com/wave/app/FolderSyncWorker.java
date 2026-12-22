package com.wave.app;

import android.app.Notification;
import android.content.Context;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.SystemClock;
import android.provider.MediaStore;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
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
    public static final String CONTENT_WATCH_WORK_NAME = "wave_studio_content_watch";
    public static final String KEY_MANUAL_TRIGGER = "manual_trigger";
    private static final long MAX_SILENT_SLICE_MS = 8L * 60L * 1000L;

    public FolderSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    public static void reschedule(Context context) {
        FolderSyncStore store = new FolderSyncStore(context);
        WorkManager wm = WorkManager.getInstance(context.getApplicationContext());

        if (!store.isConsentAccepted() || store.isPaused()) {
            wm.cancelUniqueWork(PERIODIC_WORK_NAME);
            wm.cancelUniqueWork(CONTENT_WATCH_WORK_NAME);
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
            .setInitialDelay(5, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build();

        wm.enqueueUniquePeriodicWork(PERIODIC_WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, req);
        scheduleContentWatcher(context);
    }

    public static void scheduleContentWatcher(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        FolderSyncStore store = new FolderSyncStore(context);
        WorkManager wm = WorkManager.getInstance(context.getApplicationContext());
        if (!store.isConsentAccepted() || store.isPaused()) {
            wm.cancelUniqueWork(CONTENT_WATCH_WORK_NAME);
            return;
        }

        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(store.isWifiOnly() ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .addContentUriTrigger(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true)
            .addContentUriTrigger(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true)
            .addContentUriTrigger(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true)
            .addContentUriTrigger(MediaStore.Files.getContentUri("external"), true)
            .setTriggerContentUpdateDelay(2, TimeUnit.SECONDS)
            .setTriggerContentMaxDelay(10, TimeUnit.SECONDS)
            .build();

        OneTimeWorkRequest watchReq = new OneTimeWorkRequest.Builder(FolderSyncContentWatchWorker.class)
            .setConstraints(constraints)
            .build();

        wm.enqueueUniqueWork(CONTENT_WATCH_WORK_NAME, ExistingWorkPolicy.KEEP, watchReq);
    }

    public static void cancelAll(Context context) {
        WorkManager wm = WorkManager.getInstance(context.getApplicationContext());
        wm.cancelUniqueWork(PERIODIC_WORK_NAME);
        wm.cancelUniqueWork(ONE_TIME_WORK_NAME);
        wm.cancelUniqueWork(CONTENT_WATCH_WORK_NAME);
    }

    public static void triggerImmediate(Context context) {
        triggerImmediate(context, false);
    }

    public static void triggerImmediate(Context context, boolean manualTrigger) {
        FolderSyncStore store = new FolderSyncStore(context);
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType((!manualTrigger && store.isWifiOnly()) ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .build();

        Data input = new Data.Builder()
            .putBoolean(KEY_MANUAL_TRIGGER, manualTrigger)
            .build();

        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(FolderSyncWorker.class)
            .setInputData(input)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build();

        WorkManager.getInstance(context.getApplicationContext())
            .enqueueUniqueWork(
                ONE_TIME_WORK_NAME,
                manualTrigger ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.KEEP,
                req
            );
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
        boolean manualTrigger = getInputData().getBoolean(KEY_MANUAL_TRIGGER, false);
        long startMs = SystemClock.elapsedRealtime();

        if (FolderSyncNotificationHelper.NOTIFICATIONS_ENABLED) {
            try {
                setForegroundAsync(createForegroundInfo("Checking selected folders...", 0, 0));
            } catch (Exception ignored) {
            }
        }

        FolderSyncEngine.SyncResult result = FolderSyncEngine.runSync(
            getApplicationContext(),
            manualTrigger,
            FolderSyncNotificationHelper.NOTIFICATIONS_ENABLED
                ? (text, done, total) -> FolderSyncNotificationHelper.updateNotification(
                    getApplicationContext(),
                    "Syncing to Studio",
                    text,
                    done,
                    total,
                    total == 0
                )
                : null,
            () -> isStopped() || (!FolderSyncNotificationHelper.NOTIFICATIONS_ENABLED
                && (SystemClock.elapsedRealtime() - startMs) >= MAX_SILENT_SLICE_MS)
        );

        WaveFolderSyncPlugin.notifyStateChanged();
        scheduleContentWatcher(getApplicationContext());

        String lastStatus = new FolderSyncStore(getApplicationContext()).getLastStatus();
        if ("auth_expired".equals(lastStatus) || "paused".equals(lastStatus) || "permission_needed".equals(lastStatus)) {
            return Result.success();
        }
        if ("throttled_batch".equals(lastStatus)) {
            // Drain next bounded slice cleanly after brief breather
            OneTimeWorkRequest next = new OneTimeWorkRequest.Builder(FolderSyncWorker.class)
                .setInputData(new Data.Builder().putBoolean(KEY_MANUAL_TRIGGER, manualTrigger).build())
                .setConstraints(new Constraints.Builder()
                    .setRequiredNetworkType((!manualTrigger && new FolderSyncStore(getApplicationContext()).isWifiOnly())
                        ? NetworkType.UNMETERED : NetworkType.CONNECTED)
                    .build())
                .setInitialDelay(10, TimeUnit.SECONDS)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build();
            WorkManager.getInstance(getApplicationContext())
                .enqueueUniqueWork(ONE_TIME_WORK_NAME, ExistingWorkPolicy.REPLACE, next);
            return Result.success();
        }
        if (result.retryRecommended && getRunAttemptCount() < 25) {
            return Result.retry();
        }
        return Result.success();
    }
}
