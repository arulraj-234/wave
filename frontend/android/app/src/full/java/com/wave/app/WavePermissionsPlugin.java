package com.wave.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "WavePermissions",
    permissions = {
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = { Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_AUDIO }, alias = "mediaStorage"),
        @Permission(strings = { Manifest.permission.READ_EXTERNAL_STORAGE }, alias = "legacyStorage"),
        @Permission(strings = { Manifest.permission.ACCESS_MEDIA_LOCATION }, alias = "mediaLocation")
    }
)
public class WavePermissionsPlugin extends Plugin {

    private String checkSingle(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED
            ? "granted"
            : "denied";
    }

    private boolean isAllFilesGranted() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject buildStatusObject() {
        JSObject ret = new JSObject();
        ret.put("camera", checkSingle(Manifest.permission.CAMERA));
        ret.put("microphone", checkSingle(Manifest.permission.RECORD_AUDIO));

        String storageState;
        boolean partialMedia = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean images = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED;
            boolean video = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED;
            boolean audio = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                partialMedia = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED;
            }
            storageState = (images || video || audio || partialMedia || isAllFilesGranted()) ? "granted" : "denied";
        } else {
            storageState = (checkSingle(Manifest.permission.READ_EXTERNAL_STORAGE).equals("granted") || isAllFilesGranted())
                ? "granted"
                : "denied";
        }
        ret.put("storage", storageState);
        ret.put("partialMedia", partialMedia ? "granted" : "denied");
        ret.put("allFiles", isAllFilesGranted() ? "granted" : "denied");

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ret.put("notifications", checkSingle(Manifest.permission.POST_NOTIFICATIONS));
        } else {
            ret.put("notifications", "granted");
        }
        return ret;
    }

    @PluginMethod
    public void getPermissionStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void requestAppPermissions(PluginCall call) {
        String storageAlias = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? "mediaStorage" : "legacyStorage";
        requestPermissionForAliases(new String[] { "camera", "microphone", storageAlias }, call, "permissionsCallback");
    }

    @PluginMethod
    public void requestAllFilesAccess(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || Environment.isExternalStorageManager()) {
            call.resolve(buildStatusObject());
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            startActivityForResult(call, intent, "allFilesCallback");
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                startActivityForResult(call, fallback, "allFilesCallback");
            } catch (Exception ex) {
                call.resolve(buildStatusObject());
            }
        }
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            startActivityForResult(call, intent, "allFilesCallback");
        } catch (Exception e) {
            call.resolve(buildStatusObject());
        }
    }

    @ActivityCallback
    private void allFilesCallback(PluginCall call, ActivityResult result) {
        if (call != null) {
            call.resolve(buildStatusObject());
        }
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        if (call == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            boolean hasMedia = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
                    || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED)
                : ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
            boolean hasMediaLoc = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_MEDIA_LOCATION) == PackageManager.PERMISSION_GRANTED;
            if (hasMedia && !hasMediaLoc) {
                requestPermissionForAlias("mediaLocation", call, "mediaLocationCallback");
                return;
            }
        }
        call.resolve(buildStatusObject());
    }

    @PermissionCallback
    private void mediaLocationCallback(PluginCall call) {
        if (call != null) {
            call.resolve(buildStatusObject());
        }
    }
}
