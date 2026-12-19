package com.wave.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int REQ_POST_NOTIFICATIONS = 1001;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(WaveBackgroundPlugin.class);
        registerPlugin(WavePermissionsPlugin.class);
        registerPlugin(WaveFolderSyncPlugin.class);
        super.onCreate(savedInstanceState);
        handleSyncLogIntent(getIntent());

        // Allow auto-play for audio and hand off APK/file downloads to Android's browser/installer
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
            webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    startActivity(intent);
                } catch (Exception ignored) {
                }
            });
        }

        // Notification permission prompt disabled for now
        if (FolderSyncNotificationHelper.NOTIFICATIONS_ENABLED && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                        this,
                        new String[] { Manifest.permission.POST_NOTIFICATIONS },
                        REQ_POST_NOTIFICATIONS
                );
            }
        }
    }

    private void keepWebViewAlive() {
        if (getBridge() != null) {
            WebView webView = getBridge().getWebView();
            if (webView != null) {
                webView.onResume();   // re-enable JS timers
                webView.resumeTimers(); // re-enable global JS timers
            }
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        // Resume WebView timers immediately so audio/JS keeps running in background
        keepWebViewAlive();
    }

    @Override
    public void onStop() {
        super.onStop();
        keepWebViewAlive();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleSyncLogIntent(intent);
    }

    private void handleSyncLogIntent(Intent intent) {
        if (intent != null && intent.getBooleanExtra("open_sync_log", false)) {
            WaveFolderSyncPlugin.triggerOpenSyncLog();
        }
    }

    @Override
    public void onResume() {
        super.onResume();
    }
}
