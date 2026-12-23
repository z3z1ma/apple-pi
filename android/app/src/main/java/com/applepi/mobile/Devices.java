package com.applepi.mobile;

import java.io.IOException;
import java.util.concurrent.TimeUnit;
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

  private JSONObject post(String origin, String endpoint, JSONObject body)
      throws IOException, JSONException {
    Request request =
        new Request.Builder()
            .url(origin + "/api/devices/" + endpoint)
            .post(RequestBody.create(body.toString(), MediaType.get("application/json")))
            .build();
    try (Response response = http.newCall(request).execute()) {
      if (!response.isSuccessful()) throw new Refused(response.code());
      BufferedSource source = response.body().source();
      if (source.request(8193)) throw new IOException();
      return new JSONObject(source.readUtf8());
    }
  }

  final class Pending {
    final String origin, claim, match, id;
    final long expiresAt;

    Pending(String origin, JSONObject response) throws JSONException {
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
      return new Host(origin, result.getString("credential"), "/");
    }

    Host poll() throws Exception {
      return approved(post(origin, "claim", new JSONObject().put("claim", claim)));
    }
  }

  Pending pair(Host.Invite invite, String name) throws Exception {
    return new Pending(
        invite.origin,
        post(invite.origin, "pair", new JSONObject().put("code", invite.code).put("name", name)));
  }

  String launch(Host host) throws Exception {
    return Host.secret(
        post(host.origin, "launch", new JSONObject().put("credential", host.credential))
            .getString("code"));
  }

  void forget(Host host) throws Exception {
    if (!post(host.origin, "forget", new JSONObject().put("credential", host.credential))
        .getBoolean("ok")) throw new IOException();
  }
}
