package com.applepi.mobile;

import static org.junit.Assert.*;

import java.net.SocketTimeoutException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.Buffer;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public final class HostTest {
  private static final String ORIGIN = "https://work.lan";
  private static final String SECRET = "a_b-" + "z".repeat(39);

  private static String invite(String origin) {
    return "applepi://pair?origin="
        + URLEncoder.encode(origin, StandardCharsets.UTF_8)
        + "&code="
        + SECRET;
  }

  @Test
  public void acceptsCanonicalHttpsAndPreservesTheExactAuthority() {
    for (String origin :
        new String[] {
          ORIGIN,
          ORIGIN + ":8443",
          "https://build-server",
          "https://10.2.0.10:8443",
          "https://100.64.0.2",
          "https://192.168.2.60",
          "https://[2001:db8::1]:9443"
        }) {
      var candidate = new Host.Invite(invite(origin));
      assertEquals(origin, candidate.origin);
      assertEquals(SECRET, candidate.code);
      Host host = new Host(origin, SECRET, "/");
      assertTrue(host.owns(origin + "/"));
      assertFalse(host.owns(origin + ".example.org/"));
      assertFalse(host.owns(origin + "@example.org/"));
      assertFalse(host.owns(origin + ":1234/"));
    }
  }

  @Test
  public void rejectsAmbiguousOriginsAndCredentials() {
    for (String bad :
        new String[] {
          "http://localhost",
          "file:///android_asset",
          "https://",
          "https://a@b",
          "https://a:b@c",
          "https://EXAMPLE.COM",
          "https://apple.pi:443",
          "https://apple.pi:0",
          "https://apple.pi:65536",
          "https://a\\evil",
          "https://a\r\n.example.com",
          "https://apple.pi.",
          "https://127.1",
          "https://0177.0.0.1",
          "https://0x7f000001",
          "https://10.0.0.0x",
          ORIGIN + "#frag",
          ORIGIN + "?x",
          ORIGIN + "/",
          ORIGIN + "/workspace"
        }) {
      assertThrows(bad, IllegalArgumentException.class, () -> new Host.Invite(invite(bad)));
    }
    String good = invite(ORIGIN);
    for (String bad :
        new String[] {
          null,
          "",
          ORIGIN + "/#code=" + SECRET,
          good + "=",
          good + "&code=" + SECRET,
          good + "&origin=example.org",
          good.replace("%3A", "%253A"),
          good.replace("%3A", "%QQ"),
          good.replace("pair?", "pair/?"),
          good.substring(0, good.length() - 1),
          good.replace(SECRET, "_".repeat(44))
        }) {
      assertThrows(IllegalArgumentException.class, () -> new Host.Invite(bad));
    }
  }

  @Test
  public void terminalCodeMatchesTheHostAndRequiresAnHttpsAuthority() {
    String code = "0123-4567-89AB-CDEF-GHJK";
    String token = "OzEWBGNtJqOi0WacnB8KGkFphqsHhICetZbgQrFn6Oo";
    for (String input : new String[] {code, "oI23 4567 89ab cdef ghjk", "ol23456789ABCDEFGHJK"}) {
      Host.Invite typed = Host.inviteFromCode(" HTTPS://Work.LAN:443/ ", input);
      assertEquals(ORIGIN, typed.origin);
      assertEquals(token, typed.code);
    }
    assertEquals("https://10.1.0.2:8443", Host.inviteFromCode("10.1.0.2:8443", code).origin);
    assertEquals("https://[fd00::1]", Host.inviteFromCode("[fd00::1]", code).origin);
    for (String bad :
        new String[] {
          null,
          "",
          "123456",
          code + "1",
          code.replace('J', 'U'),
          code.replace('J', '!'),
          code.replace('J', 'ß')
        }) assertThrows(IllegalArgumentException.class, () -> Host.inviteFromCode(ORIGIN, bad));
    for (String bad :
        new String[] {
          null,
          "",
          "http://work.lan",
          "https:///work.lan",
          "work.lan:0",
          "work.lan:65536",
          "work.lan/a/..",
          "work.lan?x",
          "work.lan#x",
          "work.lan@evil",
          "work.lan%2Fevil",
          "127.1"
        }) assertThrows(IllegalArgumentException.class, () -> Host.inviteFromCode(bad, code));
  }

  @Test
  public void resumesOnlyWorkspaceRoutesAndNeverLaunchSecrets() throws Exception {
    for (String path :
        new String[] {
          "/agent/Me%20Too?tab=agent%3AFred&tab=file%3Asrc&main=1",
          "/floor",
          "/files?file=main&code=1",
          "/task/42?instrument=monitor",
          "/network/work?remote=%2Ftasks"
        }) {
      String route = Host.route(ORIGIN, ORIGIN + path + "#code=" + SECRET);
      assertEquals(path, route);
      Host restored = Host.decode(new Host(ORIGIN, SECRET, route).encode());
      assertEquals(path, restored.route);
      assertEquals(SECRET, restored.credential);
    }
    for (String bad :
        new String[] {
          "/api/devices",
          "/agent/../api/session",
          "/files/%2E%2E/api/session",
          "//other",
          "/?network=peer",
          "/files?network",
          "/files?%6eetwork=peer",
          "/frame",
          "/files\\folder",
          "/#code=" + SECRET
        }) {
      assertEquals("/", Host.route(ORIGIN, ORIGIN + bad));
    }
    assertEquals("/", Host.route(ORIGIN, ORIGIN + ".other/agent/alice"));
  }

  @Test
  public void approvalBindsIdAndPreservesLeadingZeroes() throws Exception {
    JSONObject response =
        new JSONObject()
            .put("id", "device-1")
            .put("claim", SECRET)
            .put("match", "003137")
            .put("expiresAt", 1234L);
    var pending = Devices.CLIENT.new Pending(ORIGIN, response);
    assertEquals("003137", pending.match);
    assertNull(pending.approved(new JSONObject().put("status", "pending")));
    JSONObject approved =
        new JSONObject().put("status", "approved").put("id", "device-1").put("credential", SECRET);
    assertEquals(ORIGIN, pending.approved(approved).origin);
    assertThrows(JSONException.class, () -> pending.approved(approved.put("id", "device-2")));
    assertThrows(
        JSONException.class,
        () -> Devices.CLIENT.new Pending(ORIGIN, response.put("match", "12345")));
    assertThrows(
        IllegalArgumentException.class,
        () -> pending.approved(approved.put("id", "device-1").put("credential", "wrong")));
  }

  @Test
  public void savedHostsKeepIndependentNetworkHintsAndCredentials() throws Exception {
    Host first = new Host(ORIGIN, SECRET, "/task/27");
    JSONObject legacy = first.encode();
    legacy.remove("hint");
    assertEquals(NetworkHint.NONE, Host.decode(legacy).hint);
    assertEquals(NetworkHint.NONE, Host.decode(legacy.put("hint", "future")).hint);
    Host second = new Host(ORIGIN + ":9443", "b".repeat(43), "/");
    Host edited = second.withHint(NetworkHint.WIREGUARD).withRoute("/files");
    Host restored = Host.decode(edited.encode());
    assertEquals(second.origin, restored.origin);
    assertEquals(second.credential, restored.credential);
    assertEquals("/files", restored.route);
    assertEquals(NetworkHint.WIREGUARD, restored.hint);
    assertEquals(AlertTap.id(second), AlertTap.id(restored));
    assertNotEquals(AlertTap.id(first), AlertTap.id(restored));
    assertFalse(first.owns(restored.launchUrl(SECRET)));
  }

  private record Exchange(String endpoint, String key, String value, JSONObject reply) {}

  @Test
  public void pairSwitchAndRelaunchAtPrivateAddressAfterTimeout() throws Exception {
    String origin = "https://10.22.0.2:9443";
    String claim = "c".repeat(43), credential = "d".repeat(43), code = "l".repeat(43);
    Host other = new Host(ORIGIN, "m".repeat(43), "/floor");
    var pending =
        new JSONObject()
            .put("id", "device")
            .put("claim", claim)
            .put("match", "003137")
            .put("expiresAt", 1234L);
    var approval =
        new JSONObject()
            .put("status", "approved")
            .put("id", "device")
            .put("credential", credential);
    var launch = new JSONObject().put("code", code);
    var script = new ArrayDeque<Exchange>();
    String api = origin + "/api/devices/";
    script.add(new Exchange(api + "pair", "code", SECRET, pending));
    script.add(new Exchange(api + "claim", "claim", claim, approval));
    script.add(new Exchange(api + "launch", "credential", credential, null));
    script.add(
        new Exchange(other.origin + "/api/devices/launch", "credential", other.credential, launch));
    script.add(new Exchange(api + "launch", "credential", credential, launch));
    var http =
        new OkHttpClient.Builder()
            .addInterceptor(
                chain -> {
                  Exchange step = script.remove();
                  var request = chain.request();
                  assertEquals("POST", request.method());
                  assertEquals(step.endpoint, request.url().toString());
                  Buffer buffer = new Buffer();
                  request.body().writeTo(buffer);
                  try {
                    var data = new JSONObject(buffer.readUtf8());
                    assertEquals(step.value, data.getString(step.key));
                    if (step.key.equals("credential")) assertEquals(1, data.length());
                  } catch (JSONException malformed) {
                    throw new AssertionError(malformed);
                  }
                  if (step.reply == null) throw new SocketTimeoutException();
                  return new Response.Builder()
                      .request(request)
                      .protocol(Protocol.HTTP_1_1)
                      .code(200)
                      .message("OK")
                      .body(
                          ResponseBody.create(
                              step.reply.toString(), MediaType.get("application/json")))
                      .build();
                })
            .build();
    Devices devices = new Devices(http);
    var pairing = devices.pair(new Host.Invite(invite(origin)), "Phone");
    assertEquals("003137", pairing.match);
    Host saved = Host.decode(pairing.poll().withRoute("/task/42").encode());
    assertThrows(SocketTimeoutException.class, () -> devices.launch(saved));
    assertEquals(other.origin + "/floor#code=" + code, other.launchUrl(devices.launch(other)));
    assertEquals(origin + "/task/42#code=" + code, saved.launchUrl(devices.launch(saved)));
    assertTrue(script.isEmpty());
  }

  @Test
  public void saveFrameDoesNotConfuseTitleWithBinaryData() {
    var file = new Documents.Download("té/st\0x\0y".getBytes(StandardCharsets.UTF_8));
    assertEquals("té_st", file.name);
    assertEquals(3, file.data.length - file.offset);
    for (String bad :
        new String[] {"", "\0contents", "missing delimiter", "..\0data", "a".repeat(1025) + "\0"})
      assertThrows(
          IllegalArgumentException.class,
          () -> new Documents.Download(bad.getBytes(StandardCharsets.UTF_8)));
    byte[] oversized = new byte[10 * 1024 * 1024 + 3];
    oversized[0] = 'x';
    assertThrows(IllegalArgumentException.class, () -> new Documents.Download(oversized));
  }
}
