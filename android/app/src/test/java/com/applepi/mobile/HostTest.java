package com.applepi.mobile;

import static org.junit.Assert.*;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public final class HostTest {
  private static final String ORIGIN = "https://work.mac-tail.ts.net";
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
          ORIGIN, ORIGIN + ":8443", "https://100.64.0.2", "https://[2001:db8::1]:9443"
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
    var pending = new Devices.Pending(ORIGIN, response);
    assertEquals("003137", pending.match);
    assertNull(pending.approved(new JSONObject().put("status", "pending")));
    JSONObject approved =
        new JSONObject().put("status", "approved").put("id", "device-1").put("credential", SECRET);
    assertEquals(ORIGIN, pending.approved(approved).origin);
    assertThrows(JSONException.class, () -> pending.approved(approved.put("id", "device-2")));
    assertThrows(
        JSONException.class, () -> new Devices.Pending(ORIGIN, response.put("match", "12345")));
    assertThrows(
        IllegalArgumentException.class,
        () -> pending.approved(approved.put("id", "device-1").put("credential", "wrong")));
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
