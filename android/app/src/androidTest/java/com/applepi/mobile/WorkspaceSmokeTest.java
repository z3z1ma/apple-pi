package com.applepi.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.junit.Assume.assumeTrue;

import android.content.Context;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.Button;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.IOException;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Predicate;
import javax.net.ssl.SSLException;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import org.junit.Test;

/** Runs only on the disposable API 35 AVD in android-smoke.yml, with fresh storage per test. */
public final class WorkspaceSmokeTest {
  private static final String DIRECT = "https://10.0.2.2:8443";
  private static final String MANAGED = "https://10.0.2.2:8444";

  private static Context disposableContext() {
    assumeTrue("yes".equals(InstrumentationRegistry.getArguments().getString("disposableAvd")));
    assertEquals("ranchu", Build.HARDWARE);
    var context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    assertEquals("com.applepi.mobile.debug", context.getPackageName());
    return context;
  }

  @Test
  public void relaunchesCurrentRouteAfterTransportFailure() throws Exception {
    exercise(disposableContext(), new Host(DIRECT, "x".repeat(43), "/task/1"), new OkHttpClient());
  }

  @Test
  public void pairsAndReconnectsWithoutUserCa() throws Exception {
    var context = disposableContext();
    var invite = Host.inviteFromCode(MANAGED, "0123-4567-89AB-CDEF-GHJK-MNPQ");
    try {
      Devices.CLIENT.pair(invite, "Tamper");
      fail("Accepted a changed comparison number");
    } catch (IOException expected) {
      assertEquals("Invalid pairing proof", expected.getMessage());
    }
    var pending = Devices.CLIENT.pair(invite, "Emulator");
    assertEquals("123456", pending.match);
    Host host = pending.poll();
    assertEquals(InstrumentationRegistry.getArguments().getString("expectedPin"), host.pin);
    Host wrong = new Host(MANAGED, host.credential, "/", Host.digest("wrong certificate"));
    try {
      Devices.CLIENT.launch(wrong, 49000);
      fail("Accepted a different certificate");
    } catch (SSLException expected) {
      // A transport timeout or an HTTP refusal is not evidence of a pin check.
    }
    exercise(
        context, host.withRoute("/task/1"), PinnedTls.client(new OkHttpClient(), MANAGED, host.pin));
  }

  private void exercise(Context context, Host host, OkHttpClient client) throws Exception {
    MainActivity.STORAGE
        .submit(
            () -> {
              Vault vault = new Vault(context);
              assertTrue(vault.read().isEmpty());
              vault.write(Collections.singletonList(host));
              assertEquals(host.pin, vault.read().get(0).pin);
              return null;
            })
        .get();

    try (var scenario = ActivityScenario.launch(MainActivity.class)) {
      await(
          scenario,
          "initial WebView ready",
          view -> {
            if (!ready(view, host, "First launch")) return false;
            ((WebView) view).evaluateJavascript("ApplePiMobile.postMessage('reconnect')", null);
            return true;
          });
      await(
          scenario,
          "offline screen",
          view -> view instanceof Button b && "Retry".contentEquals(b.getText()));
      scenario.moveToState(Lifecycle.State.CREATED);
      // The server drops launch responses until this point. No manual retry or direct app callback.
      var restore =
          new Request.Builder()
              .url(host.origin + "/restore")
              .post(RequestBody.create("", null))
              .build();
      try (var response = client.newCall(restore).execute()) {
        assertEquals(204, response.code());
      }
      scenario.moveToState(Lifecycle.State.RESUMED);
      await(scenario, "reconnected WebView ready", view -> ready(view, host, "Reconnected"));
    }
  }

  private static boolean ready(View view, Host host, String title) {
    return view instanceof WebView web
        && web.isShown()
        && title.equals(web.getTitle())
        && (host.pin == null
            ? (host.origin + "/task/2").equals(web.getUrl())
            : web.getUrl().matches("http://127[.]0[.]0[.]1:[0-9]+/task/2"))
        // Only the real origin-scoped ready message dismisses the native loading overlay.
        && ((ViewGroup) web.getParent()).getChildCount() == 1;
  }

  private static void await(
      ActivityScenario<MainActivity> scenario, String step, Predicate<View> condition) {
    long deadline = SystemClock.elapsedRealtime() + 45000;
    AtomicBoolean found = new AtomicBoolean();
    while (SystemClock.elapsedRealtime() < deadline) {
      scenario.onActivity(
          activity -> found.set(matches(activity.findViewById(android.R.id.content), condition)));
      if (found.get()) return;
      SystemClock.sleep(100);
    }
    fail("Timed out waiting for " + step);
  }

  private static boolean matches(View view, Predicate<View> condition) {
    if (condition.test(view)) return true;
    if (view instanceof ViewGroup group) {
      for (int i = 0; i < group.getChildCount(); i++)
        if (matches(group.getChildAt(i), condition)) return true;
    }
    return false;
  }
}
