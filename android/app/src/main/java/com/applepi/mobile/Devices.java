package com.applepi.mobile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.concurrent.TimeUnit;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okio.BufferedSource;
import org.json.JSONException;
import org.json.JSONObject;

/** Native exchanges never enter WebView storage or history. */
final class Devices {
  static final Devices CLIENT =
      new Devices(
          new OkHttpClient.Builder()
              .callTimeout(15, TimeUnit.SECONDS)
              .retryOnConnectionFailure(false)
              .followRedirects(false)
              .followSslRedirects(false)
              .build());
  private final OkHttpClient http;

  Devices(OkHttpClient http) {
    this.http = http;
  }

  static final class Refused extends IOException {
    final int status;

    Refused(int status) {
      this.status = status;
    }
  }

  private JSONObject post(String origin, String pin, String endpoint, JSONObject body)
      throws IOException, JSONException {
    Request request =
        new Request.Builder()
            .url(origin + "/api/devices/" + endpoint)
            .post(RequestBody.create(body.toString(), MediaType.get("application/json")))
            .build();
    try (Response response = PinnedTls.client(http, origin, pin).newCall(request).execute()) {
      if (!response.isSuccessful()) throw new Refused(response.code());
      BufferedSource source = response.body().source();
      if (source.request(8193)) throw new IOException();
      return new JSONObject(source.readUtf8());
    }
  }

  final class Pending {
    final String origin, claim, match, id, pin;
    final long expiresAt;

    Pending(String origin, JSONObject response) throws JSONException {
      this(origin, null, response);
    }

    private Pending(String origin, String pin, JSONObject response) throws JSONException {
      this.pin = pin;
      this.origin = origin;
      claim = Host.secret(response.getString("claim"));
      id = response.getString("id");
      match = response.getString("match");
      expiresAt = response.getLong("expiresAt");
      if (id.isEmpty() || !match.matches("[0-9]{6}")) throw new JSONException("Invalid approval");
    }

    Host approved(JSONObject result) throws JSONException {
      String status = result.getString("status");
      if (status.equals("pending")) return null;
      if (!status.equals("approved") || !id.equals(result.getString("id")))
        throw new JSONException("Invalid approval");
      return new Host(origin, result.getString("credential"), "/", pin);
    }

    Host poll() throws Exception {
      return approved(post(origin, pin, "claim", new JSONObject().put("claim", claim)));
    }
  }

  Pending pair(Host.Invite invite, String name) throws Exception {
    String pin = invite.pinned ? PinnedTls.probe(invite.origin) : null;
    String code = invite.pinned ? requestCode(invite, pin) : invite.code;
    JSONObject response =
        post(invite.origin, pin, "pair", new JSONObject().put("code", code).put("name", name));
    return pending(invite, pin, response);
  }

  static String requestCode(Host.Invite invite, String pin) throws IOException {
    return mac(invite.code, "apple-pi/request/v2:" + invite.origin + ":" + pin);
  }

  Pending pending(Host.Invite invite, String pin, JSONObject response)
      throws IOException, JSONException {
    if (invite.pinned != (pin != null)) throw new IOException("Pairing mode mismatch");
    Pending pending = new Pending(invite.origin, pin, response);
    if (invite.pinned) {
      String proof =
          mac(
              invite.code,
              "apple-pi/response/v2:"
                  + invite.origin
                  + ":"
                  + pin
                  + ":"
                  + pending.id
                  + ":"
                  + pending.claim
                  + ":"
                  + pending.match);
      if (!MessageDigest.isEqual(
          proof.getBytes(StandardCharsets.UTF_8),
          response.optString("proof").getBytes(StandardCharsets.UTF_8)))
        throw new IOException("Invalid pairing proof");
    }
    return pending;
  }

  private static String mac(String key, String message) throws IOException {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
      return Base64.getUrlEncoder()
          .withoutPadding()
          .encodeToString(mac.doFinal(message.getBytes(StandardCharsets.UTF_8)));
    } catch (GeneralSecurityException failure) {
      throw new IOException(failure);
    }
  }

  String launch(Host host) throws Exception {
    return launch(host, 0);
  }

  String launch(Host host, int webPort) throws Exception {
    JSONObject request = new JSONObject().put("credential", host.credential);
    if (host.pin != null) {
      if (webPort < 1024 || webPort > 65535) throw new IllegalArgumentException();
      request.put("webPort", webPort);
    } else if (webPort != 0) throw new IllegalArgumentException();
    return Host.secret(post(host.origin, host.pin, "launch", request).getString("code"));
  }

  void forget(Host host) throws Exception {
    if (!post(host.origin, host.pin, "forget", new JSONObject().put("credential", host.credential))
        .getBoolean("ok")) throw new IOException();
  }
}
