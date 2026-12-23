package com.applepi.mobile;

import static org.junit.Assert.*;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import okhttp3.Call;
import okhttp3.MediaType;
import okhttp3.Protocol;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.Buffer;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public final class AlertStreamTest {
  private static final Host HOST = new Host("https://private.example:8443", "x".repeat(43), "/");
  private static final String A = "A".repeat(43), B = "B".repeat(43);

  @Test
  public void usesOnlyCredentialInPostAndNeverRedirects() throws Exception {
    var request = AlertStream.request(HOST);
    assertEquals(HOST.origin + "/api/devices/alerts", request.url().toString());
    assertEquals("POST", request.method());
    assertFalse(request.toString().contains(HOST.credential));
    Buffer body = new Buffer();
    request.body().writeTo(body);
    JSONObject data = new JSONObject(body.readUtf8());
    assertEquals(1, data.length());
    assertEquals(HOST.credential, data.getString("credential"));
    assertFalse(AlertStream.CLIENT.followRedirects());
    assertFalse(AlertStream.CLIENT.followSslRedirects());
    assertTrue(AlertStream.CLIENT.readTimeoutMillis() > 25000);
  }

  private static Call reply(int code, String text) throws JSONException {
    return AlertStream.CLIENT
        .newBuilder()
        .addInterceptor(
            chain ->
                new Response.Builder()
                    .request(chain.request())
                    .protocol(Protocol.HTTP_1_1)
                    .code(code)
                    .message("Test")
                    .body(ResponseBody.create(text, MediaType.get("application/x-ndjson")))
                    .build())
        .build()
        .newCall(AlertStream.request(HOST));
  }

  private static String frame(String token, int count) {
    return "{\"revision\":\"" + token + "\",\"count\":" + count + "}\n";
  }

  @Test
  public void deduplicatesHeartbeatsAndReconnectsByRevisionNotCount() throws Exception {
    var frames = new ArrayList<AlertStream.Snapshot>();
    String text = frame(A, 1) + frame(A, 1) + frame(B, 1) + frame("C".repeat(43), 0);
    assertThrows(IOException.class, () -> AlertStream.listen(reply(200, text), frames::add));
    var changes = new ArrayList<AlertStream.Change>();
    String previous = null;
    for (var snapshot : frames) {
      changes.add(snapshot.since(previous));
      previous = snapshot.revision;
    }
    assertEquals(
        List.of(
            AlertStream.Change.NOTIFY,
            AlertStream.Change.NONE,
            AlertStream.Change.NOTIFY,
            AlertStream.Change.CLEAR),
        changes);
    String persisted = frames.get(0).revision;
    assertNotEquals(A, persisted);
    assertEquals(AlertStream.Change.NONE, new AlertStream.Snapshot(frame(A, 1)).since(persisted));
    assertEquals(AlertStream.Change.NOTIFY, new AlertStream.Snapshot(frame(A, 1)).since(previous));
  }

  @Test
  public void onlyRevocationIsTerminal() throws Exception {
    AlertStream.listen(reply(401, frame(A, 1)), item -> fail());
    for (int code : new int[] {204, 307, 403, 404, 429, 500}) {
      assertThrows(
          IOException.class, () -> AlertStream.listen(reply(code, frame(A, 1)), item -> fail()));
    }
  }

  @Test
  public void rejectsOversizedTruncatedAndInvalidSnapshots() {
    for (String text : new String[] {frame(A, 1).trim(), " ".repeat(1025) + frame(A, 1)}) {
      assertThrows(IOException.class, () -> AlertStream.listen(reply(200, text), item -> fail()));
    }
    for (String text :
        new String[] {frame("bad", 1), frame(A, -1), frame(A, 1).replace(":1", ":true"), "{}\n"}) {
      assertThrows(JSONException.class, () -> AlertStream.listen(reply(200, text), item -> fail()));
    }
  }
}
