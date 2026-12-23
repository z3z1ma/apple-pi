package com.applepi.mobile;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.InputFilter;
import android.text.InputType;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.WebStorage;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import javax.net.ssl.SSLException;

public final class MainActivity extends ComponentActivity {
  private static final String OFFLINE =
      "Host unreachable. Check your VPN or network connection and make sure Apple Pi is running.";
  static final ExecutorService STORAGE = Executors.newSingleThreadExecutor();
  private final ExecutorService network = Executors.newFixedThreadPool(2);
  private final Handler main = new Handler(Looper.getMainLooper());
  private final List<Host> hosts = new ArrayList<>();
  private final Documents documents = new Documents(this);
  // A scanner result can arrive while a recreated activity is still opening its vault.
  private boolean atHome, saving, foreground;
  private final AlertSettings alertSettings = new AlertSettings(this);
  private String pendingScan, queuedAlert, needsAccount;
  private AlertDialog leaveDialog;
  private final ActivityResultLauncher<Intent> scan =
      registerForActivityResult(
          new ActivityResultContracts.StartActivityForResult(),
          result -> {
            if (result.getResultCode() == RESULT_OK && result.getData() != null) {
              String uri = result.getData().getStringExtra("uri");
              if (saving) pendingScan = uri;
              else confirm(uri);
            }
          });
  private Vault vault;
  private FrameLayout root;
  private Workspace workspace;
  private WorkspaceRelay relay;
  private int generation;
  private long lastReconnect;
  private Runnable resumePoll;
  private final Reconnect recovery = new Reconnect(this::open);
  private final Runnable networkRetry = recovery::retry;
  private final ConnectivityManager.NetworkCallback changes =
      new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(Network network) {
          changed();
        }

        @Override
        public void onLinkPropertiesChanged(Network network, LinkProperties properties) {
          changed();
        }

        private void changed() {
          // A VPN can change DNS/routes without changing the default Network. Coalesce the burst.
          main.removeCallbacks(networkRetry);
          if (foreground && recovery.active()) main.postDelayed(networkRetry, 350);
        }
      };
  private boolean watching;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    root = new FrameLayout(this);
    root.setSaveFromParentEnabled(false);
    root.setBackgroundColor(Page.INK);
    ViewCompat.setOnApplyWindowInsetsListener(
        root,
        (v, insets) -> {
          var safe =
              insets.getInsets(
                  WindowInsetsCompat.Type.systemBars()
                      | WindowInsetsCompat.Type.displayCutout()
                      | WindowInsetsCompat.Type.ime());
          v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
          return WindowInsetsCompat.CONSUMED;
        });
    setContentView(root);
    getOnBackPressedDispatcher()
        .addCallback(
            this,
            new OnBackPressedCallback(true) {
              @Override
              public void handleOnBackPressed() {
                if (saving) return;
                if (workspace != null) workspace.back();
                else if (atHome) finish();
                else home();
              }
            });
    vault = new Vault(this);
    queuedAlert = state == null ? alertAccount(getIntent()) : state.getString("alert");
    try {
      getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(changes, main);
      watching = true;
    } catch (RuntimeException unavailable) {
      // Android limits callback registrations per UID. Resume and manual Retry still work.
    }
    read(
        state == null || state.getBoolean("resume"),
        state == null ? null : state.getString("recover"));
  }

  private static String alertAccount(Intent intent) {
    if (!AlertService.ACTION_NEEDS.equals(intent.getAction())
        || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return null;
    return intent.getStringExtra(AlertService.EXTRA_ACCOUNT_ID);
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    String account = alertAccount(intent);
    if (account == null) return;
    queuedAlert = account;
    if (!saving) handleAlert(false);
  }

  private boolean handleAlert(boolean startup) {
    AlertTap tap =
        AlertTap.resolve(
            queuedAlert, hosts, workspace == null ? null : workspace.host, startup || atHome);
    queuedAlert = null;
    if (tap == null) return false;
    alertSettings.dismiss();
    if (leaveDialog != null) leaveDialog.dismiss();
    switch (tap.action) {
      case SHOW -> {
        needsAccount = AlertTap.id(tap.target);
        showNeeds();
      }
      case OPEN -> openAlert(tap.target);
      case CONFIRM -> {
        int active = generation;
        leaveDialog =
            new AlertDialog.Builder(this)
                .setTitle("Open Needs you?")
                .setMessage(
                    tap.target.origin
                        + "\n\nThis leaves the current screen. Unsaved changes may be lost.")
                .setNegativeButton("Stay", null)
                .setPositiveButton(
                    "Open",
                    (d, w) -> {
                      if (active == generation) openAlert(tap.target);
                    })
                .show();
      }
    }
    return true;
  }

  private void openAlert(Host host) {
    needsAccount = AlertTap.id(host);
    lastReconnect = 0;
    open(host);
  }

  private void showNeeds() {
    if (foreground
        && needsAccount != null
        && needsAccount.equals(AlertTap.id(workspace.host))
        && workspace.showNeeds()) needsAccount = null;
  }

  void alerts() {
    if (foreground && !hosts.isEmpty()) alertSettings.show();
  }

  private void read(boolean autoOpen, String recover) {
    saving = true;
    busy("Opening Apple Pi", "");
    task(
        STORAGE,
        vault::read,
        saved -> {
          saving = false;
          hosts.clear();
          hosts.addAll(saved);
          if (pendingScan != null) {
            String scanned = pendingScan;
            pendingScan = null;
            confirm(scanned);
          } else if (!handleAlert(true)) {
            Host selected = Reconnect.restore(recover, hosts);
            if (selected != null) open(selected);
            else if (recover == null && autoOpen && !hosts.isEmpty()) open(hosts.get(0));
            else home();
          }
        },
        error -> locked());
  }

  private void locked() {
    Page page =
        page(
            "Can’t unlock saved hosts",
            "Unlock your phone and try again. If Android lost the encryption key, reset saved hosts"
                + " and revoke this phone on each computer before pairing again.");
    page.action("Try again", true, () -> read(false, null));
    page.action(
        "Reset saved hosts…",
        false,
        () ->
            new AlertDialog.Builder(this)
                .setTitle("Erase all saved hosts?")
                .setMessage("This does not revoke access on your computers.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton(
                    "Erase",
                    (d, w) -> {
                      AlertService.stop(this);
                      busy("Resetting", "");
                      task(
                          STORAGE,
                          () -> {
                            vault.reset();
                            return null;
                          },
                          ignored -> read(false, null),
                          error -> locked());
                    })
                .show());
    page.action("Close", false, this::finish);
  }

  private <T> void task(
      ExecutorService executor, Callable<T> work, Consumer<T> done, Consumer<Exception> fail) {
    int active = generation;
    executor.execute(
        () -> {
          try {
            T result = work.call();
            main.post(
                () -> {
                  if (active == generation) done.accept(result);
                });
          } catch (Exception error) {
            main.post(
                () -> {
                  if (active == generation) fail.accept(error);
                });
          }
        });
  }

  private Page page(String title, String detail) {
    alertSettings.dismiss();
    if (leaveDialog != null) leaveDialog.dismiss();
    generation++;
    recovery.clear();
    resumePoll = null;
    atHome = false;
    if (getCurrentFocus() != null)
      getSystemService(InputMethodManager.class).hideSoftInputFromWindow(root.getWindowToken(), 0);
    closeWorkspace();
    root.removeAllViews();
    Page page = new Page(this, title, detail);
    root.addView(page);
    return page;
  }

  private void busy(String title, String detail) {
    Page page = page(title, detail);
    ProgressBar spinner = new ProgressBar(this);
    page.add(spinner, 24);
    if (!saving) page.action("Back to hosts", false, this::home);
  }

  void confirmLeave() {
    if (leaveDialog != null && leaveDialog.isShowing()) return;
    leaveDialog =
        new AlertDialog.Builder(this)
            .setTitle("Go to saved hosts?")
            .setMessage("This closes the current workspace. Unsaved changes may be lost.")
            .setNegativeButton("Stay", null)
            .setPositiveButton("Leave", (d, w) -> home())
            .show();
  }

  void home() {
    needsAccount = null;
    lastReconnect = 0;
    Page page =
        page(
            hosts.isEmpty() ? "Pair a computer" : "Your computers",
            hosts.isEmpty()
                ? "Open Settings → Devices → Pair phone on your computer, or run apple-pi pair in"
                    + " your host’s terminal."
                : "Choose a host to pick up where you left off.");
    atHome = true;
    if (!hosts.isEmpty()) page.action("Background alerts…", false, this::alerts);
    for (Host host : hosts) {
      page.action(host.origin, false, () -> open(host));
    }
    page.action("Scan pairing code", true, () -> scan.launch(new Intent(this, ScanActivity.class)));
    page.action("Enter code", false, this::enterCode);
    page.action("Enter pairing link", false, this::paste);
    if (!hosts.isEmpty()) page.action("Manage saved hosts", false, this::manage);
    else
      page.note(
          "Keep your computer online and reachable. After pairing, you can turn on private"
              + " notifications in Settings → Background alerts.");
  }

  private void enterCode() {
    Page page =
        page(
            "Enter code",
            "Run apple-pi pair on the host. Enter the address and the private device code it"
                + " prints.");
    var origin = page.field("Host (IP:port or HTTPS address)", "", false);
    origin.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
    origin.setFilters(new InputFilter[] {new InputFilter.LengthFilter(2048)});
    var code = page.field("Device code", "", true);
    page.action(
        "Review host",
        true,
        () -> {
          Host.Invite invite;
          try {
            invite = Host.inviteFromCode(origin.getText().toString(), code.getText().toString());
          } catch (IllegalArgumentException invalid) {
            code.setError("Check the host and enter all 5 or 6 groups of the device code");
            return;
          }
          review(invite);
        });
    page.action("Cancel", false, this::home);
  }

  private void paste() {
    Page page =
        page(
            "Enter pairing link",
            "Paste the private pairing link from your host’s terminal or Settings → Devices.");
    var entry = page.field("Pairing link", "", true);
    page.action("Review host", true, () -> confirm(entry.getText().toString()));
    page.action("Cancel", false, this::home);
  }

  private void confirm(String text) {
    Host.Invite invite;
    try {
      invite = new Host.Invite(text);
    } catch (IllegalArgumentException invalid) {
      page(
              "Invalid pairing link",
              "Use a pairing link from the host terminal or Settings → Devices, not a browser"
                  + " sign-in link.")
          .action("Back to hosts", true, this::home);
      return;
    }
    review(invite);
  }

  private void review(Host.Invite invite) {
    for (Host host : hosts)
      if (host.origin.equals(invite.origin)) {
        Page page = page("Already paired", "To pair again, forget this host first.");
        page.address(host.origin);
        page.action("Open workspace", true, () -> open(host));
        page.action("Manage saved hosts", false, this::manage);
        return;
      }
    Page page =
        page(
            "Trust this computer?",
            "Check the full address against Apple Pi on your computer before continuing.");
    page.address(invite.origin);
    if (invite.pinned)
      page.note(
          "Apple Pi will verify this host using the invitation and remember its certificate. No"
              + " installation needed.");
    page.note("Name shown on the computer");
    var name = page.field("Phone name", Build.MODEL, false);
    page.action(
        "Request pairing",
        true,
        () -> {
          String label = name.getText().toString().trim();
          if (label.isEmpty() || label.matches(".*[\\p{Cc}\\p{Cf}].*")) {
            name.setError("Enter a phone name");
            return;
          }
          busy("Requesting pairing", invite.origin);
          task(network, () -> Devices.CLIENT.pair(invite, label), this::approval, this::pairFailed);
        });
    page.action("Cancel", false, this::home);
  }

  private void approval(Devices.Pending pending) {
    Page page =
        page(
            "Compare the codes",
            "In the host terminal, enter these six digits to approve. In Settings → Devices,"
                + " approve only if all six digits match.");
    page.match(pending.match);
    page.address(pending.origin);
    var countdown = page.note("Waiting for approval…");
    page.action("Back to hosts", false, this::home);
    int active = generation;
    Runnable poll =
        new Runnable() {
          @Override
          public void run() {
            if (active != generation) return;
            if (!foreground) {
              resumePoll = this;
              return;
            }
            long left = pending.expiresAt - System.currentTimeMillis();
            if (left <= 0) {
              pairFailed(new Devices.Refused(401));
              return;
            }
            countdown.setText("Waiting for approval · " + ((left + 999) / 1000) + "s");
            task(
                network,
                pending::poll,
                host -> {
                  if (host == null) main.postDelayed(this, 2000);
                  else savePair(host);
                },
                error -> {
                  if (Reconnect.interrupted(error)) {
                    countdown.setText("Connection interrupted. Trying again…");
                    main.postDelayed(this, 2000);
                  } else pairFailed(error);
                });
          }
        };
    main.postDelayed(poll, 2000);
  }

  private void pairFailed(Exception error) {
    page(
            "Couldn’t pair",
            refused(error)
                ? "This request expired, was cancelled or was already used. Create a new pairing"
                    + " code on the computer."
                : explain(error))
        .action("Back to hosts", true, this::home);
  }

  private void savePair(Host host) {
    List<Host> next = new ArrayList<>(hosts);
    next.add(0, host);
    persist(next, () -> open(host));
  }

  private void persist(List<Host> next, Runnable done) {
    saving = true;
    busy("Saving hosts", "");
    task(
        STORAGE,
        () -> {
          vault.write(next);
          return null;
        },
        ignored -> {
          hosts.clear();
          hosts.addAll(next);
          saving = false;
          if (hosts.isEmpty()) AlertService.stop(this);
          else AlertService.refreshIfRunning(this);
          done.run();
          handleAlert(false);
        },
        error -> {
          saving = false;
          Page page =
              page(
                  "Couldn’t save hosts",
                  "Check local storage and unlock your phone. If you leave without saving a new"
                      + " pairing, revoke it on the computer.");
          page.action("Retry", true, () -> persist(next, done));
          page.action("Back to hosts", false, this::home);
        });
  }

  private void manage() {
    Page page =
        page(
            "Manage saved hosts",
            "Choose an optional shortcut for when a host is unreachable. Forgetting a host revokes"
                + " this phone’s access and removes the saved connection.");
    for (Host host : hosts) {
      page.address(host.origin);
      page.action("Network/VPN: " + host.hint.label, false, () -> chooseNetwork(host));
      page.action(
          "Forget host…",
          false,
          () ->
              new AlertDialog.Builder(this)
                  .setTitle("Forget this host?")
                  .setMessage(host.origin + "\n\nYou’ll need a new pairing code to return.")
                  .setNegativeButton("Cancel", null)
                  .setPositiveButton("Forget", (d, w) -> forget(host))
                  .show());
    }
    page.action("Done", true, this::home);
  }

  private void chooseNetwork(Host host) {
    NetworkHint[] choices = NetworkHint.values();
    String[] labels = new String[choices.length];
    for (int i = 0; i < choices.length; i++) labels[i] = choices[i].label;
    leaveDialog =
        new AlertDialog.Builder(this)
            .setTitle("Network/VPN shortcut")
            .setSingleChoiceItems(
                labels,
                host.hint.ordinal(),
                (dialog, index) -> {
                  dialog.dismiss();
                  if (host.hint == choices[index]) return;
                  List<Host> next = new ArrayList<>(hosts);
                  next.set(hosts.indexOf(host), host.withHint(choices[index]));
                  persist(next, this::manage);
                })
            .setNegativeButton("Cancel", null)
            .show();
  }

  private void openNetwork(NetworkHint hint) {
    if (hint.packageName != null) {
      try {
        Intent launch = getPackageManager().getLaunchIntentForPackage(hint.packageName);
        if (launch != null) {
          startActivity(launch);
          return;
        }
      } catch (ActivityNotFoundException | SecurityException absent) {
        // Fall through to Android settings.
      }
    }
    try {
      startActivity(new Intent(Settings.ACTION_VPN_SETTINGS));
    } catch (ActivityNotFoundException | SecurityException absent) {
      note("Open your VPN app, then return to Apple Pi");
    }
  }

  private void forget(Host host) {
    busy("Revoking access", host.origin);
    task(
        network,
        () -> {
          Devices.CLIENT.forget(host);
          return null;
        },
        ignored -> remove(host),
        error -> {
          if (refused(error)) {
            remove(host);
            return;
          }
          Page page =
              page(
                  "Couldn’t confirm revocation",
                  explain(error)
                      + " If you remove this host locally, revoke this phone in Settings → Devices"
                      + " on the computer too.");
          page.address(host.origin);
          page.action("Try again", true, () -> forget(host));
          page.action("Remove locally", false, () -> remove(host));
          page.action("Cancel", false, this::home);
        });
  }

  private void remove(Host host) {
    List<Host> next = new ArrayList<>(hosts);
    next.removeIf(item -> item.origin.equals(host.origin));
    persist(
        next,
        () -> {
          WebStorage.getInstance().deleteOrigin(host.origin);
          home();
        });
  }

  private boolean refused(Exception error) {
    return error instanceof Devices.Refused r && r.status == 401;
  }

  private String explain(Exception error) {
    if (error instanceof SSLException)
      return "Check the host’s HTTPS certificate and your phone’s date and time.";
    if (error instanceof Devices.Refused r)
      return "The host replied with HTTP "
          + r.status
          + ". Check its HTTPS setup and Apple Pi version.";
    return OFFLINE;
  }

  private void open(Host host) {
    if (!Workspace.supported(host)) {
      page(
              "Update Android System WebView",
              "Opening a workspace needs a current Android System WebView or Chrome installation.")
          .action("Back to hosts", true, this::home);
      return;
    }
    // Leave queued changes intact across an in-flight → unreachable transition, but never
    // carry one into another launch. Navigation and ready both disarm recovery.
    main.removeCallbacks(networkRetry);
    busy("Opening workspace", host.origin);
    recovery.select(host);
    WorkspaceRelay launchRelay = host.pin == null ? null : new WorkspaceRelay(host);
    relay = launchRelay;
    task(
        network,
        () -> Devices.CLIENT.launch(host, launchRelay == null ? 0 : launchRelay.bind()),
        code -> {
          workspace = new Workspace(this, host, launchRelay);
          root.addView(workspace.view, 0);
          workspace.load(code);
        },
        error -> {
          if (refused(error)) {
            Page page =
                page(
                    "Access ended",
                    "Your computer no longer accepts this pairing. Remove it here, then pair again"
                        + " from Settings → Devices.");
            page.address(host.origin);
            page.action("Remove host", true, () -> remove(host));
            page.action("Back to hosts", false, this::home);
          } else if (host.pin != null && error instanceof SSLException) {
            offline(
                host,
                "Can’t verify this computer. Check the address and date. If its identity changed,"
                    + " verify it with the owner before removing and pairing again.");
          } else if (Reconnect.interrupted(error)) {
            unreachable(host);
          } else offline(host, explain(error));
        });
  }

  void connected() {
    recovery.clear();
    if (root.getChildCount() > 1) root.removeViewAt(1);
    workspace.view.requestFocus();
    showNeeds();
    remember();
  }

  void reconnect() {
    long now = SystemClock.elapsedRealtime();
    if (lastReconnect != 0 && now - lastReconnect < 30000) {
      webError("The session ended again. Check access on your computer.");
      return;
    }
    lastReconnect = now;
    open(workspace.current());
  }

  void webError(String message) {
    offline(workspace.current(), message);
  }

  void unreachable() {
    unreachable(workspace.current());
  }

  private void unreachable(Host host) {
    offline(host, OFFLINE);
    recovery.select(host);
  }

  private void offline(Host host, String detail) {
    Page page = page("Couldn’t open workspace", detail);
    page.address(host.origin);
    page.action("Retry", true, () -> open(host));
    if (host.hint != NetworkHint.NONE) {
      String label = host.hint == NetworkHint.OTHER ? "VPN settings" : host.hint.label;
      page.action("Open " + label, false, () -> openNetwork(host.hint));
    }
    page.action("Back to hosts", false, this::home);
  }

  void external(Uri uri) {
    if (uri.getHost() == null || uri.getUserInfo() != null) return;
    new AlertDialog.Builder(this)
        .setTitle("Open in browser?")
        .setMessage(uri.getHost())
        .setNegativeButton("Cancel", null)
        .setPositiveButton(
            "Open",
            (d, w) -> {
              try {
                startActivity(
                    new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
              } catch (ActivityNotFoundException missing) {
                note("No browser available");
              }
            })
        .show();
  }

  void note(String text) {
    Toast.makeText(this, text, Toast.LENGTH_LONG).show();
  }

  void pickFiles(ValueCallback<Uri[]> callback, FileChooserParams params) {
    documents.pick(callback, params);
  }

  void saveFile(byte[] frame) {
    documents.save(frame);
  }

  private void remember() {
    Host latest = workspace.current();
    if (!hosts.isEmpty()
        && hosts.get(0).origin.equals(latest.origin)
        && hosts.get(0).route.equals(latest.route)) return;
    hosts.removeIf(host -> host.origin.equals(latest.origin));
    hosts.add(0, latest);
    List<Host> snapshot = new ArrayList<>(hosts);
    task(
        STORAGE,
        () -> {
          vault.write(snapshot);
          return null;
        },
        ignored -> {},
        error -> note("Couldn’t remember your last page"));
  }

  private void closeWorkspace() {
    if (workspace != null) {
      remember();
      documents.cancel();
      workspace.close();
      workspace = null;
    }
    if (relay != null) relay.close();
    relay = null;
  }

  @Override
  protected void onSaveInstanceState(Bundle state) {
    super.onSaveInstanceState(state);
    state.putBoolean("resume", workspace != null);
    state.putString("recover", recovery.account());
    state.putString("alert", queuedAlert != null ? queuedAlert : needsAccount);
  }

  @Override
  protected void onResume() {
    super.onResume();
    foreground = true;
    recovery.resume();
    alertSettings.resume();
    if (workspace != null) {
      workspace.view.onResume();
      showNeeds();
    }
    if (resumePoll != null) {
      Runnable poll = resumePoll;
      resumePoll = null;
      poll.run();
    }
  }

  @Override
  protected void onPause() {
    foreground = false;
    main.removeCallbacks(networkRetry);
    recovery.pause();
    if (workspace != null) {
      remember();
      workspace.view.onPause();
    }
    super.onPause();
  }

  @Override
  protected void onDestroy() {
    alertSettings.dismiss();
    if (leaveDialog != null) leaveDialog.dismiss();
    if (watching) getSystemService(ConnectivityManager.class).unregisterNetworkCallback(changes);
    closeWorkspace();
    generation++;
    network.shutdownNow();
    main.removeCallbacksAndMessages(null);
    super.onDestroy();
  }
}
