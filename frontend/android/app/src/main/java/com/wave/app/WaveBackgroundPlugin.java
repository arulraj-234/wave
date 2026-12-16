package com.wave.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "WaveBackground")
public class WaveBackgroundPlugin extends Plugin {

    private static final Intent[] AUTOSTART_INTENTS = new Intent[] {
        // Xiaomi / Redmi / POCO (MIUI / HyperOS)
        new Intent().setComponent(new ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
        // Oppo / Realme (ColorOS / RealmeUI)
        new Intent().setComponent(new ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")),
        new Intent().setComponent(new ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity")),
        new Intent().setComponent(new ComponentName("com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity")),
        new Intent().setComponent(new ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity")),
        // Vivo / iQOO
        new Intent().setComponent(new ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity")),
        new Intent().setComponent(new ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager")),
        new Intent().setComponent(new ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")),
        // OnePlus
        new Intent().setComponent(new ComponentName("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity")),
        // Huawei / Honor
        new Intent().setComponent(new ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")),
        new Intent().setComponent(new ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity")),
        // Samsung Device Care / Battery
        new Intent().setComponent(new ComponentName("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity")),
        new Intent().setComponent(new ComponentName("com.samsung.android.sm", "com.samsung.android.sm.battery.ui.BatteryActivity")),
        // Asus
        new Intent().setComponent(new ComponentName("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity")),
        // Meizu
        new Intent().setComponent(new ComponentName("com.meizu.safe", "com.meizu.safe.permission.SmartBGActivity")),
    };

    private boolean isIgnoringBatteryOptimizations() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return true;
        }
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    private Intent findAutoStartIntent() {
        PackageManager pm = getContext().getPackageManager();
        for (Intent intent : AUTOSTART_INTENTS) {
            ResolveInfo info = pm.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
            if (info != null) {
                return new Intent(intent).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            }
        }
        return null;
    }

    private long batteryPromptStartMs = 0L;
    private boolean triedBatterySettingsFallback = false;

    private JSObject buildStatusObject() {
        JSObject ret = new JSObject();
        ret.put("ignoringBatteryOptimizations", isIgnoringBatteryOptimizations());
        ret.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "Android");
        ret.put("model", Build.MODEL != null ? Build.MODEL : "");
        ret.put("hasAutoStartSettings", findAutoStartIntent() != null);
        return ret;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || isIgnoringBatteryOptimizations()) {
            call.resolve(buildStatusObject());
            return;
        }
        try {
            batteryPromptStartMs = SystemClock.elapsedRealtime();
            triedBatterySettingsFallback = false;
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            startActivityForResult(call, intent, "batteryOptCallback");
        } catch (Exception e) {
            launchBatterySettingsFallback(call);
        }
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        triedBatterySettingsFallback = true;
        launchBatterySettingsFallback(call);
    }

    private void launchBatterySettingsFallback(PluginCall call) {
        try {
            Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            startActivityForResult(call, fallback, "batteryOptCallback");
        } catch (Exception ex) {
            try {
                Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                details.setData(Uri.parse("package:" + getContext().getPackageName()));
                startActivityForResult(call, details, "batteryOptCallback");
            } catch (Exception ignored) {
                call.resolve(buildStatusObject());
            }
        }
    }

    @ActivityCallback
    private void batteryOptCallback(PluginCall call, ActivityResult result) {
        if (call == null) return;
        // If OEM/Android 14 silently rejected ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS almost instantly,
        // fall back to opening the system Battery Optimization settings list so user can set Unrestricted.
        if (!isIgnoringBatteryOptimizations()
                && !triedBatterySettingsFallback
                && (SystemClock.elapsedRealtime() - batteryPromptStartMs) < 500L) {
            triedBatterySettingsFallback = true;
            launchBatterySettingsFallback(call);
            return;
        }
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void openAutoStartSettings(PluginCall call) {
        try {
            Intent autoStart = findAutoStartIntent();
            if (autoStart != null) {
                getActivity().startActivity(autoStart);
                JSObject ret = new JSObject();
                ret.put("opened", "autostart");
                call.resolve(ret);
                return;
            }
        } catch (Exception ignored) {
        }
        openAppDetailsSettings();
        JSObject ret = new JSObject();
        ret.put("opened", "app_details");
        call.resolve(ret);
    }

    private void openAppDetailsSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(intent);
        } catch (Exception ignored) {
        }
    }
}
