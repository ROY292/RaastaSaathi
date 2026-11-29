package com.raastasaathi.partner.tracking;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;

import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationAvailability;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.raastasaathi.partner.R;

import org.json.JSONException;
import org.json.JSONObject;

import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;

/**
 * Foreground service that owns GPS collection. It keeps running with the screen locked, writes
 * every fix to {@link TrackingJournal}, and never depends on the WebView or JavaScript timers.
 */
public class LocationTrackingService extends Service {

    public static final String ACTION_START = "com.raastasaathi.partner.tracking.START";
    public static final String ACTION_STOP = "com.raastasaathi.partner.tracking.STOP";
    public static final String EXTRA_WAKE_LOCK = "wakeLock";

    private static final String PREFS = "tracking_state";
    private static final String KEY_REQUESTED = "requested";
    private static final String KEY_WAKE_LOCK = "wakeLock";
    private static final String CHANNEL_ID = "delivery_tracking";
    private static final int NOTIFICATION_ID = 4101;
    private static final long UPDATE_INTERVAL_MS = 3_000L;
    private static final long MIN_UPDATE_INTERVAL_MS = 1_000L;
    private static final long WATCHDOG_INTERVAL_MS = 10_000L;
    private static final long NO_FIX_THRESHOLD_MS = 20_000L;
    private static final long NOTIFICATION_UPDATE_MS = 5_000L;

    private static volatile boolean running;
    private static volatile String stopReason = "The tracking service was destroyed by Android or the app.";

    private TrackingJournal journal;
    private HandlerThread thread;
    private Handler handler;
    private FusedLocationProviderClient client;
    private LocationCallback callback;
    private PowerManager.WakeLock wakeLock;

    private boolean started;
    private boolean locationAvailable = true;
    private boolean noFixReported;
    private long fixCount;
    private long startedElapsed;
    private long lastFixElapsed;
    private long lastNotificationElapsed;

    public static boolean isRunning() {
        return running;
    }

    public static boolean isTrackingRequested(Context context) {
        return prefs(context).getBoolean(KEY_REQUESTED, false);
    }

    public static void setTrackingRequested(Context context, boolean requested, boolean wakeLockEnabled) {
        prefs(context).edit().putBoolean(KEY_REQUESTED, requested).putBoolean(KEY_WAKE_LOCK, wakeLockEnabled).apply();
    }

    /** Called by the app before it stops the service so the stop is recorded as intentional. */
    public static void requestStop(Context context, String reason) {
        setTrackingRequested(context, false, false);
        stopReason = reason;
        context.stopService(new Intent(context, LocationTrackingService.class));
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        journal = TrackingJournal.get(this);
        thread = new HandlerThread("raastasaathi-tracking");
        thread.start();
        handler = new Handler(thread.getLooper());
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();

        if (ACTION_STOP.equals(action)) {
            stopReason = "Stopped from the tracking notification.";
            setTrackingRequested(this, false, false);
            stopSelf();
            return START_NOT_STICKY;
        }

        // Android requires startForeground() promptly after startForegroundService(), even if we then stop.
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification("Starting GPS…"),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } catch (RuntimeException e) {
            journal.appendEvent("start_failed", "Android refused to start the location service: " + e.getMessage());
            stopReason = null;
            stopSelf();
            return START_NOT_STICKY;
        }

        boolean systemRestart = !ACTION_START.equals(action);
        if (systemRestart && !isTrackingRequested(this)) {
            stopReason = null;
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!hasLocationPermission()) {
            journal.appendEvent("permission_lost", "Location permission is not granted, so tracking cannot run.");
            setTrackingRequested(this, false, false);
            stopReason = null;
            stopSelf();
            return START_NOT_STICKY;
        }
        if (started) return START_STICKY;

        started = true;
        running = true;
        boolean useWakeLock = intent != null && ACTION_START.equals(action)
                ? intent.getBooleanExtra(EXTRA_WAKE_LOCK, false)
                : prefs(this).getBoolean(KEY_WAKE_LOCK, false);
        if (useWakeLock) acquireWakeLock();
        startedElapsed = SystemClock.elapsedRealtime();
        lastFixElapsed = startedElapsed;
        stopReason = "The tracking service was destroyed by Android or the app.";

        journal.appendEvent(systemRestart ? "service_restarted" : "service_started",
                (systemRestart ? "Android restarted the tracking service. " : "Tracking service started. ")
                        + "CPU wake lock: " + (useWakeLock ? "on" : "off") + ".");
        beginLocationUpdates();
        handler.postDelayed(watchdog, WATCHDOG_INTERVAL_MS);
        return START_STICKY;
    }

    private void beginLocationUpdates() {
        LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, UPDATE_INTERVAL_MS)
                .setMinUpdateIntervalMillis(MIN_UPDATE_INTERVAL_MS)
                .setMinUpdateDistanceMeters(0f)
                .setWaitForAccurateLocation(false)
                .build();
        client = LocationServices.getFusedLocationProviderClient(this);
        callback = new LocationCallback() {
            @Override
            public void onLocationResult(LocationResult result) {
                handleLocations(result.getLocations());
            }

            @Override
            public void onLocationAvailability(LocationAvailability availability) {
                handleAvailability(availability.isLocationAvailable());
            }
        };
        try {
            client.requestLocationUpdates(request, callback, handler.getLooper())
                    .addOnFailureListener(error -> journal.appendEvent("start_failed",
                            "Location updates could not start: " + error.getMessage()));
        } catch (SecurityException e) {
            journal.appendEvent("permission_lost", "Location permission was revoked: " + e.getMessage());
        }
    }

    private void handleLocations(List<Location> locations) {
        List<Location> ordered = new ArrayList<>(locations);
        Collections.sort(ordered, (a, b) -> Long.compare(a.getTime(), b.getTime()));
        for (Location location : ordered) {
            try {
                JSONObject fix = new JSONObject();
                fix.put("type", "fix");
                fix.put("latitude", location.getLatitude());
                fix.put("longitude", location.getLongitude());
                fix.put("accuracy", location.hasAccuracy() ? location.getAccuracy() : JSONObject.NULL);
                fix.put("timestamp", location.getTime());
                fix.put("elapsedRealtimeMs", location.getElapsedRealtimeNanos() / 1_000_000L);
                fix.put("receivedAt", System.currentTimeMillis());
                fix.put("speed", location.hasSpeed() ? location.getSpeed() : JSONObject.NULL);
                fix.put("bearing", location.hasBearing() ? location.getBearing() : JSONObject.NULL);
                fix.put("provider", location.getProvider());
                journal.append(fix);
                fixCount++;
            } catch (JSONException ignored) {
                // Only fails on non-finite numbers; skip a malformed fix rather than stop tracking.
            }
        }
        lastFixElapsed = SystemClock.elapsedRealtime();
        noFixReported = false;
        locationAvailable = true;
        updateNotificationThrottled(ordered.isEmpty() ? null : ordered.get(ordered.size() - 1));
    }

    private void handleAvailability(boolean available) {
        if (available == locationAvailable) return;
        locationAvailable = available;
        if (available) {
            journal.appendEvent("location_available", "GPS location is available again.");
        } else {
            journal.appendEvent("location_unavailable", "GPS location is unavailable (no signal or location turned off).");
        }
    }

    private final Runnable watchdog = new Runnable() {
        @Override
        public void run() {
            long now = SystemClock.elapsedRealtime();
            long silentMs = now - lastFixElapsed;
            if (silentMs > NO_FIX_THRESHOLD_MS && !noFixReported) {
                noFixReported = true;
                LocationManager manager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
                boolean enabled = manager != null && LocationManagerCompat.isLocationEnabled(manager);
                journal.appendEvent(enabled ? "no_fix" : "location_unavailable",
                        enabled ? "No GPS fix for " + (silentMs / 1000) + " s."
                                : "Location is turned off in system settings.");
                updateNotification("Waiting for GPS…");
            }
            handler.postDelayed(this, WATCHDOG_INTERVAL_MS);
        }
    };

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void acquireWakeLock() {
        PowerManager powerManager = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (powerManager == null) return;
        wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RaastaSaathi:tracking");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire();
    }

    private void updateNotificationThrottled(Location last) {
        long now = SystemClock.elapsedRealtime();
        if (last == null || now - lastNotificationElapsed < NOTIFICATION_UPDATE_MS) return;
        lastNotificationElapsed = now;
        String time = DateFormat.getTimeInstance(DateFormat.MEDIUM).format(new Date(last.getTime()));
        String accuracy = last.hasAccuracy() ? " · ±" + Math.round(last.getAccuracy()) + " m" : "";
        updateNotification("Last GPS fix " + time + accuracy + " · " + fixCount + " fixes");
    }

    private void updateNotification(String text) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.notify(NOTIFICATION_ID, buildNotification(text));
    }

    private Notification buildNotification(String text) {
        Intent openIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent stopIntent = new Intent(this, LocationTrackingService.class).setAction(ACTION_STOP);
        PendingIntent stopPendingIntent = PendingIntent.getService(this, 1, stopIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_tracking)
                .setContentTitle("RaastaSaathi is tracking your delivery")
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(contentIntent)
                .addAction(0, "Stop tracking", stopPendingIntent)
                .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Delivery tracking", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Shown while RaastaSaathi records your location during a delivery.");
        channel.setShowBadge(false);
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.createNotificationChannel(channel);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        journal.appendEvent("task_removed", "The app was swiped away from Recents; the tracking service is still running.");
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (client != null && callback != null) client.removeLocationUpdates(callback);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (started && stopReason != null) journal.appendEvent("service_stopped", stopReason);
        running = false;
        thread.quitSafely();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
