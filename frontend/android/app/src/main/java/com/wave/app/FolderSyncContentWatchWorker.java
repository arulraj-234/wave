package com.wave.app;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/**
 * Lightweight OS-managed ContentUri watcher triggered automatically by Android
 * within seconds whenever new media/files are added or changed, even when closed.
 */
public class FolderSyncContentWatchWorker extends Worker {

    public FolderSyncContentWatchWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context appContext = getApplicationContext();
        FolderSyncStore store = new FolderSyncStore(appContext);
        if (store.isConsentAccepted() && !store.isPaused()) {
            FolderSyncWorker.triggerImmediate(appContext, false);
        }
        return Result.success();
    }
}
