package com.applepi.mobile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import okhttp3.Call;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okio.BufferedSource;
import org.json.JSONException;
import org.json.JSONObject;

/** One independent, cancellable subscription per pairing. Never shares WebView cookies. */
final class AlertStream {
  static final OkHttpClient CLIENT =
      new OkHttpClient.Builder()
          .followRedirects(false)
          .followSslRedirects(false)
          .retryOnConnectionFailure(false)
          .readTimeout(60, TimeUnit.SECONDS) // Server sends a heartbeat every 25s.
          .build();

  static String digest(String value) {
    try {
      byte[] bytes =
          MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
      return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    } catch (NoSuchAlgorithmException impossible) {
      throw new AssertionError(impossible);
    }
  }

  enum Change {
    NONE,
    NOTIFY,
    CLEAR
  }

  static final class Snapshot {
    final String revision;
    private final boolean pending;

    Change since(String previous) {
      if (revision.equals(previous)) return Change.NONE;
      return pending ? Change.NOTIFY : Change.CLEAR;
    }

    Snapshot(String line) throws JSONException {
      JSONObject item = new JSONObject(line);
      if (!(item.get("revision") instanceof String token)
          || !token.matches("[a-zA-Z0-9_-]{43}")
          || !(item.get("count") instanceof Integer count)
          || count < 0) {
        throw new JSONException("Invalid alert snapshot");
      }
      revision = digest(token);
      pending = count > 0;
    }
  }

  private final Host host;
  private final Consumer<Snapshot> update;
  private final Runnable revoked;
  private final Thread worker = new Thread(this::run, "Apple Pi alerts");
  private volatile Call active;
  private volatile boolean closed;

  AlertStream(Host host, Consumer<Snapshot> update, Runnable revoked) {
    this.host = host;
    this.update = update;
    this.revoked = revoked;
  }

  void start() {
    worker.start();
  }

  void stop() {
    closed = true;
    Call call = active;
    if (call != null) call.cancel();
    worker.interrupt();
  }

  static Request request(Host host) throws JSONException {
    String body = new JSONObject().put("credential", host.credential).toString();
    return new Request.Builder()
        .url(host.origin + "/api/devices/alerts")
        .post(RequestBody.create(body, MediaType.get("application/json")))
        .build();
  }

  // Returns only on permanent refusal; EOF (even after the initial snapshot) must back off.
  static void listen(Call call, Consumer<Snapshot> update) throws IOException, JSONException {
    try (Response response = call.execute()) {
      if (response.code() == 401) return;
      if (response.code() != 200) throw new IOException();
      BufferedSource source = response.body().source();
      while (!call.isCanceled()) update.accept(new Snapshot(source.readUtf8LineStrict(1024)));
      throw new IOException();
    }
  }

  private void run() {
    long delay = 2;
    while (!closed) {
      long since = System.nanoTime();
      try {
        active = CLIENT.newCall(request(host));
        if (closed) return;
        listen(active, update);
        if (!closed) revoked.run();
        return;
      } catch (IOException | JSONException | RuntimeException disconnected) {
        if (closed) return;
        if (System.nanoTime() - since > TimeUnit.SECONDS.toNanos(30)) delay = 2;
        try {
          TimeUnit.SECONDS.sleep(delay);
        } catch (InterruptedException stopped) {
          return;
        }
        delay = Math.min(120, delay * 2);
      } finally {
        active = null;
      }
    }
  }
}
