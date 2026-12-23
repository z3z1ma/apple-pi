package com.applepi.mobile;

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
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** User-started only. Lifecycle, subscription registry and notification state live on main. */
public final class AlertService extends Service {
  static final String ACTION_NEEDS = "com.applepi.mobile.NEEDS";
  static final String EXTRA_ACCOUNT_ID = "account";
  private static final String STOP = "com.applepi.mobile.STOP";
  private static final String STATUS = "alert_service", NEEDS = "needs_you";
  private static final String ENABLED = "enabled", REVOKED = "revoked";
  private static final int ONGOING = 1, ALERT = 2;
  private static AlertService running;

  private final Handler main = new Handler(Looper.getMainLooper());
  private final Map<String, Subscription> subscriptions = new HashMap<>();
  private int generation;
  private ConnectivityManager connectivity;
  private final ConnectivityManager.NetworkCallback networkChanges =
      new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(Network network) {
          // A new default route can make an unreachable host reachable immediately.
          // Don't wait for the old VPN's socket timeout or reconnect backoff.
          if (running != AlertService.this || subscriptions.isEmpty()) return;
          clearStreams();
          reload();
        }
      };

  private void watchNetwork() {
    if (connectivity != null) return;
    try {
      ConnectivityManager manager = getSystemService(ConnectivityManager.class);
      manager.registerDefaultNetworkCallback(networkChanges, main);
      connectivity = manager;
    } catch (RuntimeException unavailable) {
      // Each stream still retries independently if Android rejects the callback.
    }
  }

  private static SharedPreferences prefs(Context context) {
    return context.getSharedPreferences("alerts", MODE_PRIVATE);
  }

  static boolean enabled(Context context) {
    return prefs(context).getBoolean(ENABLED, false);
  }

  static boolean available(Context context) {
    if (Build.VERSION.SDK_INT >= 33
        && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) return false;
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    if (!manager.areNotificationsEnabled()) return false;
    for (String name : new String[] {STATUS, NEEDS}) {
      NotificationChannel channel = manager.getNotificationChannel(name);
      if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE)
        return false;
    }
    return true;
  }

  static void start(Context context) {
    if (!available(context)) throw new IllegalStateException();
    prefs(context).edit().putBoolean(ENABLED, true).apply();
    try {
      context.startForegroundService(new Intent(context, AlertService.class));
    } catch (RuntimeException refused) {
      stop(context);
      throw refused;
    }
  }

  static void refreshIfRunning(Context context) {
    if (running != null) refresh(context);
  }

  static void refresh(Context context) {
    if (!enabled(context)) return;
    if (!available(context)) stop(context);
    else if (running != null) running.reload();
    else {
      try {
        context.startForegroundService(new Intent(context, AlertService.class));
      } catch (RuntimeException background) {
        // Android may still restrict a foreground start. Retry on the next visible resume.
      }
    }
  }

  static void stop(Context context) {
    SharedPreferences state = prefs(context);
    state.edit().remove(ENABLED).apply();
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    for (String key : state.getAll().keySet()) manager.cancel(key, ALERT);
    if (running != null) running.finish();
  }

  @Override
  public IBinder onBind(Intent ignored) {
    return null;
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    if (intent != null && STOP.equals(intent.getAction())) {
      stop(this);
      stopSelf();
      return START_NOT_STICKY;
    }
    try {
      if (running == null) startForeground(ONGOING, status());
      running = this;
      if (!enabled(this) || !available(this)) {
        stop(this);
        return START_NOT_STICKY;
      }
      watchNetwork();
      reload();
      return START_STICKY;
    } catch (RuntimeException denied) {
      stop(this);
      stopSelf();
      return START_NOT_STICKY;
    }
  }

  private Notification status() {
    NotificationManager manager = getSystemService(NotificationManager.class);
    var channel =
        new NotificationChannel(
            STATUS, "Background connection", NotificationManager.IMPORTANCE_LOW);
    channel.setShowBadge(false);
    channel.setSound(null, null);
    manager.createNotificationChannel(channel);
    manager.createNotificationChannel(
        new NotificationChannel(NEEDS, "Needs you", NotificationManager.IMPORTANCE_DEFAULT));
    var stop =
        PendingIntent.getService(
            this,
            0,
            new Intent(this, AlertService.class).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE);
    return notification(STATUS)
        .setContentTitle("Apple Pi")
        .setContentText("Listening for private alerts")
        .setCategory(Notification.CATEGORY_SERVICE)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .addAction(new Notification.Action.Builder((Icon) null, "Stop", stop).build())
        .build();
  }

  private Notification.Builder notification(String channel) {
    return new Notification.Builder(this, channel)
        .setSmallIcon(R.drawable.alert_icon)
        .setVisibility(Notification.VISIBILITY_SECRET)
        .setShowWhen(false)
        .setLocalOnly(true);
  }

  private Notification needs(String key) {
    // Extras alone do not distinguish PendingIntents. One category per pairing prevents aliasing.
    var intent =
        new Intent(this, MainActivity.class)
            .setAction(ACTION_NEEDS)
            .addCategory(key)
            .putExtra(EXTRA_ACCOUNT_ID, key)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    var open = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    // Only this generic prompt may appear on a lock screen. Keep the ongoing
    // service and its Stop action secret; never add a host or question here.
    return notification(NEEDS)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setContentTitle("Apple Pi needs you")
        .setContentText("Open to review")
        .setContentIntent(open)
        .setAutoCancel(true)
        .build();
  }

  private void reload() {
    int version = ++generation;
    MainActivity.STORAGE.execute(
        () -> {
          try {
            List<Host> saved = new Vault(this).read();
            main.post(
                () -> {
                  if (generation == version) reconcile(saved);
                });
          } catch (Exception locked) {
            main.post(
                () -> {
                  if (generation == version) finish();
                });
          }
        });
  }

  private void reconcile(List<Host> saved) {
    Map<String, Host> hosts = new HashMap<>();
    for (Host host : saved) hosts.put(AlertTap.id(host), host);
    subscriptions
        .entrySet()
        .removeIf(
            entry -> {
              if (hosts.containsKey(entry.getKey())) return false;
              entry.getValue().stream.stop();
              return true;
            });
    SharedPreferences state = prefs(this);
    for (String key : state.getAll().keySet()) {
      if (key.equals(ENABLED) || hosts.containsKey(key)) continue;
      getSystemService(NotificationManager.class).cancel(key, ALERT);
      state.edit().remove(key).apply();
    }
    hosts.forEach(
        (key, host) -> {
          if (subscriptions.containsKey(key) || REVOKED.equals(state.getString(key, null))) return;
          var subscription = new Subscription(key, host);
          subscriptions.put(key, subscription);
          subscription.stream.start();
        });
    if (subscriptions.isEmpty()) stop(this);
  }

  private final class Subscription {
    final String key;
    final AlertStream stream;

    Subscription(String key, Host host) {
      this.key = key;
      stream =
          new AlertStream(
              host,
              snapshot -> {
                // Bound queued work even if a host emits snapshots faster than the UI can process.
                main.removeCallbacksAndMessages(this);
                main.postDelayed(() -> publish(snapshot), this, 0);
              },
              () -> main.post(this::revoked));
    }

    void revoked() {
      if (!subscriptions.remove(key, this)) return;
      prefs(AlertService.this).edit().putString(key, REVOKED).apply();
      getSystemService(NotificationManager.class).cancel(key, ALERT);
      if (subscriptions.isEmpty()) stop(AlertService.this);
    }

    void publish(AlertStream.Snapshot snapshot) {
      if (subscriptions.get(key) != this) return;
      if (!available(AlertService.this)) {
        stop(AlertService.this);
        return;
      }
      SharedPreferences state = prefs(AlertService.this);
      AlertStream.Change change = snapshot.since(state.getString(key, null));
      if (change == AlertStream.Change.NONE) return;
      NotificationManager manager = getSystemService(NotificationManager.class);
      try {
        if (change == AlertStream.Change.NOTIFY) manager.notify(key, ALERT, needs(key));
        else manager.cancel(key, ALERT);
        state.edit().putString(key, snapshot.revision).apply();
      } catch (SecurityException denied) {
        stop(AlertService.this);
      }
    }
  }

  private void finish() {
    disconnect();
    stopForeground(STOP_FOREGROUND_REMOVE);
    stopSelf();
  }

  private void disconnect() {
    running = null;
    generation++;
    if (connectivity != null) {
      connectivity.unregisterNetworkCallback(networkChanges);
      connectivity = null;
    }
    clearStreams();
    main.removeCallbacksAndMessages(null);
  }

  private void clearStreams() {
    for (Subscription subscription : subscriptions.values()) subscription.stream.stop();
    subscriptions.clear();
  }

  @Override
  public void onDestroy() {
    disconnect();
    super.onDestroy();
  }
}
