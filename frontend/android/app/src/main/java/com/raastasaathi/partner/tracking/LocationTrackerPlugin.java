package com.raastasaathi.partner.tracking;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.util.ArrayList;
import java.util.List;

/** Bridge between the React app and the native foreground tracking service. */
@CapacitorPlugin(
        name = "LocationTracker",
        permissions = {
                @Permission(alias = "location", strings = {Manifest.permission.ACCESS_FINE_LOCATION}),
                @Permission(alias = "coarseLocation", strings = {Manifest.permission.ACCESS_COARSE_LOCATION}),
                @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})
        }
)
public class LocationTrackerPlugin extends Plugin {

    @Override
    public void load() {
        TrackingJournal.setListener(record -> {
            try {
                notifyListeners("record", JSObject.fromJSONObject(record));
            } catch (JSONException ignored) {
                // The record stays in the journal and is delivered by the next drain.
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        TrackingJournal.setListener(null);
    }

    @PluginMethod
    @Override
    public void checkPermissions(PluginCall call) {
        call.resolve(permissionStatus());
    }

    @PluginMethod
    @Override
    public void requestPermissions(PluginCall call) {
        List<String> aliases = new ArrayList<>();
        if (!hasFineLocation()) {
            aliases.add("location");
            aliases.add("coarseLocation");
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !notificationsEnabled()) {
            aliases.add("notifications");
        }
        if (aliases.isEmpty()) {
            call.resolve(permissionStatus());
            return;
        }
        requestPermissionForAliases(aliases.toArray(new String[0]), call, "permissionsResult");
    }

    @PermissionCallback
    private void permissionsResult(PluginCall call) {
        call.resolve(permissionStatus());
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!hasFineLocation()) {
            call.reject("Precise location permission is not granted.", "PERMISSION_DENIED");
            return;
        }
        if (!isLocationEnabled()) {
            call.reject("Location (GPS) is turned off in the phone's settings.", "LOCATION_DISABLED");
            return;
        }
        boolean wakeLock = Boolean.TRUE.equals(call.getBoolean("wakeLock", false));
        Context context = getContext();
        LocationTrackingService.setTrackingRequested(context, true, wakeLock);
        Intent intent = new Intent(context, LocationTrackingService.class)
                .setAction(LocationTrackingService.ACTION_START)
                .putExtra(LocationTrackingService.EXTRA_WAKE_LOCK, wakeLock);
        try {
            ContextCompat.startForegroundService(context, intent);
            call.resolve(status());
        } catch (RuntimeException e) {
            LocationTrackingService.setTrackingRequested(context, false, false);
            call.reject("Android refused to start the tracking service: " + e.getMessage(), "START_FAILED");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        LocationTrackingService.requestStop(getContext(), "Stopped from the app.");
        call.resolve();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    @PluginMethod
    public void getBufferedFixes(PluginCall call) {
        try {
            JSONObject result = JournalBridge.read(TrackingJournal.get(getContext()), call.getData());
            call.resolve(JSObject.fromJSONObject(result));
        } catch (IllegalArgumentException | JSONException e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void acknowledge(PluginCall call) {
        try {
            JournalBridge.acknowledge(TrackingJournal.get(getContext()), call.getData());
            call.resolve();
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String target = call.getString("target", "app");
        Context context = getContext();
        Intent intent;
        switch (target) {
            case "location":
                intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
                break;
            case "notifications":
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
                break;
            case "battery":
                intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                break;
            case "autostart":
                intent = new Intent().setComponent(new ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"));
                break;
            default:
                intent = appDetailsIntent(context);
        }
        boolean fallback = false;
        try {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (RuntimeException firstFailure) {
            fallback = true;
            try {
                context.startActivity(appDetailsIntent(context).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (RuntimeException secondFailure) {
                call.reject("Could not open phone settings.");
                return;
            }
        }
        JSObject result = new JSObject();
        result.put("fallback", fallback);
        call.resolve(result);
    }

    private Intent appDetailsIntent(Context context) {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.getPackageName()));
    }

    private boolean hasFineLocation() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasCoarseLocation() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean notificationsEnabled() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    private boolean isLocationEnabled() {
        LocationManager manager = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        return manager != null && LocationManagerCompat.isLocationEnabled(manager);
    }

    private JSObject permissionStatus() {
        JSObject result = new JSObject();
        result.put("location", hasFineLocation() ? "granted" : hasCoarseLocation() ? "approximate" : "denied");
        result.put("notifications", notificationsEnabled() ? "granted" : "denied");
        result.put("locationEnabled", isLocationEnabled());
        return result;
    }

    private JSObject status() {
        Context context = getContext();
        TrackingJournal journal = TrackingJournal.get(context);
        JSObject result = permissionStatus();
        result.put("serviceRunning", LocationTrackingService.isRunning());
        result.put("trackingRequested", LocationTrackingService.isTrackingRequested(context));
        result.put("lastSeq", journal.getLastSeq());
        result.put("pendingCount", journal.getPendingCount());
        PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        result.put("ignoringBatteryOptimizations", powerManager != null && powerManager.isIgnoringBatteryOptimizations(context.getPackageName()));
        result.put("manufacturer", Build.MANUFACTURER);
        result.put("model", Build.MODEL);
        result.put("androidVersion", Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
        String hyperOs = systemProperty("ro.mi.os.version.name");
        String miui = systemProperty("ro.miui.ui.version.name");
        result.put("osName", !hyperOs.isEmpty() ? "HyperOS " + systemProperty("ro.mi.os.version.incremental") : !miui.isEmpty() ? "MIUI " + miui : "");
        return result;
    }

    private String systemProperty(String name) {
        try {
            Process process = Runtime.getRuntime().exec(new String[]{"getprop", name});
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream()))) {
                String line = reader.readLine();
                return line == null ? "" : line.trim();
            }
        } catch (Exception e) {
            return "";
        }
    }
}
