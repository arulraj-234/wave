package com.wave.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "WavePermissions",
    permissions = {
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = { Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_AUDIO }, alias = "mediaStorage"),
        @Permission(strings = { Manifest.permission.READ_EXTERNAL_STORAGE }, alias = "legacyStorage")
    }
)
public class WavePermissionsPlugin extends Plugin {

    private String checkSingle(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED
            ? "granted"
            : "denied";
    }

    private JSObject buildStatusObject() {
        JSObject ret = new JSObject();
        ret.put("camera", checkSingle(Manifest.permission.CAMERA));
        ret.put("microphone", checkSingle(Manifest.permission.RECORD_AUDIO));

        String storageState;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean images = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED;
            boolean video = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED;
            boolean audio = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
            storageState = (images || video || audio) ? "granted" : "denied";
        } else {
            storageState = checkSingle(Manifest.permission.READ_EXTERNAL_STORAGE);
        }
        ret.put("storage", storageState);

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

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        call.resolve(buildStatusObject());
    }
}
