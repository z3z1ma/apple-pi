package com.applepi.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.junit.Assume.assumeTrue;

import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.Button;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Predicate;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import org.junit.Test;

/** Only the disposable API 33 AVD in android-smoke.yml has this fixture and its user CA. */
public final class WorkspaceSmokeTest {
  private static final String ORIGIN = "https://10.0.2.2:8443";

  @Test
  public void relaunchesCurrentRouteAfterTransportFailure() throws Exception {
    assumeTrue("yes".equals(InstrumentationRegistry.getArguments().getString("disposableAvd")));
    assertEquals("ranchu", Build.HARDWARE);
    var context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    assertEquals("com.applepi.mobile.debug", context.getPackageName());
    MainActivity.STORAGE
        .submit(
            () -> {
              Vault vault = new Vault(context);
              assertTrue(vault.read().isEmpty());
              vault.write(Collections.singletonList(new Host(ORIGIN, "x".repeat(43), "/task/1")));
              return null;
            })
        .get();

    try (var scenario = ActivityScenario.launch(MainActivity.class)) {
      await(
          scenario,
          "initial WebView ready",
          view -> {
            if (!ready(view, "First launch")) return false;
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
          new Request.Builder().url(ORIGIN + "/restore").post(RequestBody.create("", null)).build();
      try (var response = new OkHttpClient().newCall(restore).execute()) {
        assertEquals(204, response.code());
      }
      scenario.moveToState(Lifecycle.State.RESUMED);
      await(scenario, "reconnected WebView ready", view -> ready(view, "Reconnected"));
    }
  }

  private static boolean ready(View view, String title) {
    return view instanceof WebView web
        && web.isShown()
        && title.equals(web.getTitle())
        && (ORIGIN + "/task/2").equals(web.getUrl())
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
