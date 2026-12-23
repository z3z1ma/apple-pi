package com.applepi.mobile;

import android.Manifest;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.lifecycle.Lifecycle;

/** The workspace may open this panel, never grant permission or opt in itself. */
final class AlertSettings {
  private final MainActivity activity;
  private final ActivityResultLauncher<String> permission;
  private AlertDialog dialog;
  private boolean granted;

  AlertSettings(MainActivity activity) {
    this.activity = activity;
    permission =
        activity.registerForActivityResult(
            new ActivityResultContracts.RequestPermission(),
            allowed -> {
              // A permission result can arrive before onResume or while already visible.
              if (!allowed) blocked();
              else if (activity.getLifecycle().getCurrentState() == Lifecycle.State.RESUMED)
                enable();
              else granted = true;
            });
  }

  void resume() {
    if (granted) {
      granted = false;
      enable();
    } else if (AlertService.enabled(activity)) AlertService.refresh(activity);
  }

  void show() {
    if (dialog != null && dialog.isShowing()) return;
    boolean on = AlertService.enabled(activity);
    boolean blocked = on && !AlertService.available(activity);
    var panel =
        new AlertDialog.Builder(activity)
            .setTitle("Background alerts · " + (blocked ? "Blocked" : on ? "On" : "Off"))
            .setMessage(
                "Get a private notification when a computer needs you. Apple Pi keeps a direct"
                    + " connection to all saved computers, including any you pair later. No cloud"
                    + " relay or question text in notifications.\n\n"
                    + "Android shows an ongoing notification. This uses battery and data. Keep your"
                    + " computers reachable and reopen Apple Pi after restarting your phone.")
            .setNegativeButton("Cancel", null);
    if (on)
      panel.setPositiveButton(
          "Turn off",
          (d, w) -> {
            AlertService.stop(activity);
            activity.note("Background alerts off");
          });
    else
      panel.setPositiveButton(
          "Turn on",
          (d, w) -> {
            if (Build.VERSION.SDK_INT >= 33
                && activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED)
              permission.launch(Manifest.permission.POST_NOTIFICATIONS);
            else enable();
          });
    if (blocked) panel.setNeutralButton("Settings", (d, w) -> settings());
    dialog = panel.show();
  }

  private void enable() {
    if (!AlertService.available(activity)) {
      blocked();
      return;
    }
    try {
      AlertService.start(activity);
      activity.note("Background alerts on");
    } catch (RuntimeException error) {
      activity.note("Android couldn’t start background alerts. Try again.");
    }
  }

  private void blocked() {
    dialog =
        new AlertDialog.Builder(activity)
            .setTitle("Notifications blocked")
            .setMessage(
                "Allow Apple Pi notifications in Android settings, then return here and turn on"
                    + " Background alerts.")
            .setNegativeButton("Not now", null)
            .setPositiveButton("Settings", (d, w) -> settings())
            .show();
  }

  private void settings() {
    try {
      activity.startActivity(
          new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName()));
    } catch (ActivityNotFoundException absent) {
      activity.note("Open Android Settings → Apps → Apple Pi → Notifications");
    }
  }

  void dismiss() {
    if (dialog != null) dialog.dismiss();
  }
}
