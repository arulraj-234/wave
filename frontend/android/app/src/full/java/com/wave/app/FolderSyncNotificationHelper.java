package com.wave.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/**
 * Creates and updates the persistent foreground service notification
 * shown while Studio Folder Sync is active. Tapping it opens the sync log.
 */
public class FolderSyncNotificationHelper {

    public static final boolean NOTIFICATIONS_ENABLED = false;
    public static final String CHANNEL_ID = "wave_studio_sync_channel";
    public static final int NOTIFICATION_ID = 4102;

    public static void ensureChannel(Context context) {
        if (!NOTIFICATIONS_ENABLED) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
            if (existing == null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Studio Folder Sync",
                    NotificationManager.IMPORTANCE_LOW
                );
                channel.setDescription("Shown while your selected folders are syncing to Kepo Studio");
                channel.setShowBadge(false);
                nm.createNotificationChannel(channel);
            }
        }
    }

    public static Notification buildNotification(Context context, String title, String contentText, int progress, int max, boolean indeterminate) {
        ensureChannel(context);

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra("open_sync_log", true);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(context, 4102, openIntent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title != null ? title : "Syncing to Studio")
            .setContentText(contentText != null ? contentText : "Preparing selected folders...")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setContentIntent(pendingIntent);

        if (max > 0 || indeterminate) {
            builder.setProgress(max, progress, indeterminate);
        }

        return builder.build();
    }

    public static void updateNotification(Context context, String title, String contentText, int progress, int max, boolean indeterminate) {
        if (!NOTIFICATIONS_ENABLED) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIFICATION_ID, buildNotification(context, title, contentText, progress, max, indeterminate));
        }
    }
}
