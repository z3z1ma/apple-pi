package com.applepi.mobile;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.Proxy;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.Buffer;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public final class PinnedTlsTest {
  private static final String ORIGIN = "https://10.22.0.2:9443";
  private static final String CODE = "0123-4567-89AB-CDEF-GHJK-MNPQ";
  private static final String KEY = "aOYyL6wgR0uCE9JsbEGcNESnTOaQshZ3lBk_hPCN2_w";
  private static final String PIN = "x".repeat(43);

  private static String link(String origin) {
    return "applepi://pair?origin="
        + URLEncoder.encode(origin, StandardCharsets.UTF_8)
        + "&key="
        + KEY;
  }

  @Test
  public void manualAndQrAgreeOnlyForPrivateIpLiterals() {
    for (String address :
        new String[] {
          "10.22.0.2:9443",
          "172.16.0.1",
          "172.31.0.1",
          "192.168.4.1",
          "100.64.0.1",
          "100.127.255.255",
          "[fc00::1]",
          "[fdff::1]:8443"
        }) {
      var manual = Host.inviteFromCode(address, "ol23 4567 89ab-cdef-ghjk mnpq");
      var scan = new Host.Invite(link("https://" + address));
      assertTrue(manual.pinned && scan.pinned);
      assertEquals(scan.origin, manual.origin);
      assertEquals(KEY, manual.code);
      assertEquals(KEY, scan.code);
    }
    for (String address :
        new String[] {
          "work.lan",
          "10.1.2.3.example",
          "10.0.0.01",
          "127.0.0.1",
          "8.8.8.8",
          "169.254.1.1",
          "172.15.0.1",
          "172.32.0.1",
          "100.63.255.255",
          "100.128.0.1",
          "[fc::1]",
          "[fd0::1]",
          "[fe80::1]",
          "[::ffff:10.0.0.1]"
        }) {
      String origin = "https://" + address;
      assertThrows(
          address, IllegalArgumentException.class, () -> Host.inviteFromCode(origin, CODE));
      assertThrows(address, IllegalArgumentException.class, () -> new Host.Invite(link(origin)));
      assertThrows(address, IllegalArgumentException.class, () -> new Host(origin, KEY, "/", PIN));
    }
    assertFalse(new Host.Invite(link(ORIGIN).replace("&key=", "&code=")).pinned);
    assertThrows(
        IllegalArgumentException.class, () -> new Host.Invite(link(ORIGIN) + "&code=" + KEY));
    assertThrows(
        IllegalArgumentException.class, () -> Host.inviteFromCode(ORIGIN, CODE.replace('Q', 'U')));
  }

  @Test
  public void pairProofBindsComparisonAndClaimBeforeSavingPin() throws Exception {
    var invite = Host.inviteFromCode(ORIGIN, CODE);
    assertEquals("ebhbrQDTGBQ5Hcjwj9kIaMDiCuA_kX1gqlM8TDkIgJg", Devices.requestCode(invite, PIN));
    JSONObject response =
        new JSONObject()
            .put("id", "device")
            .put("claim", "c".repeat(43))
            .put("match", "003137")
            .put("expiresAt", 12L);
    assertThrows(IOException.class, () -> Devices.CLIENT.pending(invite, PIN, response));
    response.put("proof", "3I-PGdaKPFdsD-B4wwpJekfubwwkSVhkHv4i-qtKDRs");
    for (String key : new String[] {"id", "claim", "match", "proof"}) {
      JSONObject changed =
          new JSONObject(response.toString()).put(key, key.equals("match") ? "123456" : KEY);
      assertThrows(IOException.class, () -> Devices.CLIENT.pending(invite, PIN, changed));
    }
    assertThrows(IOException.class, () -> Devices.CLIENT.pending(invite, null, response));
    assertThrows(IOException.class, () -> Devices.CLIENT.pending(invite, KEY, response));
    var pending = Devices.CLIENT.pending(invite, PIN, response);
    Host host =
        pending.approved(
            new JSONObject().put("status", "approved").put("id", "device").put("credential", KEY));
    JSONObject saved = host.withRoute("/floor").withHint(NetworkHint.WIREGUARD).encode();
    assertEquals(PIN, Host.decode(saved).pin);
    assertThrows(IllegalArgumentException.class, () -> Host.decode(saved.put("pin", "bad")));
    assertNull(Host.decode(new Host(ORIGIN, KEY, "/").encode()).pin);
  }

  @Test
  public void pinnedTlsRequiresExactSelfSignedDerAndIpSanNotCommonName() throws Exception {
    // Public test certificate only; CN=10.22.0.3, IP SANs 10.22.0.2 and fd00::1.
    String pem =
        """
        -----BEGIN CERTIFICATE-----
        MIIBfjCCASSgAwIBAgIUdEFOBsHFrcTEkf3qLhE1v2c+5EwwCgYIKoZIzj0EAwIw
        FDESMBAGA1UEAwwJMTAuMjIuMC4zMCAXDTAwMDEwMTAwMDAwMFoYDzIxMjAwMTAx
        MDAwMDAwWjAUMRIwEAYDVQQDDAkxMC4yMi4wLjMwWTATBgcqhkjOPQIBBggqhkjO
        PQMBBwNCAAQGyvsPd4g3+Ao9+L/IzzozfH5NeL+xBFYQp+EzeTnV3zCfmCthxLSj
        2xgQHswfxuNdzesgvOrGj2REI9+W09jco1IwUDAdBgNVHQ4EFgQUiV41L3DaPg3z
        mCzb34DfpA9cducwIQYDVR0RBBowGIcEChYAAocQ/QAAAAAAAAAAAAAAAAAAATAM
        BgNVHRMBAf8EAjAAMAoGCCqGSM49BAMCA0gAMEUCIQCCkOnD/y2zGgQu6Tl1wtkU
        kxyiac+fXP9AAnujETlnFAIgOqT3uq2XEC4bVziNf6wlS9hTQ+Vu4JP6FUN2Il1y
        DPE=
        -----END CERTIFICATE-----
        """;
    var leaf =
        (X509Certificate)
            CertificateFactory.getInstance("X.509")
                .generateCertificate(
                    new ByteArrayInputStream(pem.getBytes(StandardCharsets.US_ASCII)));
    String expected = "oF0hJxrYht9hg8dLgTTGM8En9r5iIXG2LH3pTtL1kiY";
    var chain = new X509Certificate[] {leaf};
    var base = AlertStream.CLIENT;
    assertSame(base, PinnedTls.client(base, ORIGIN, null));
    for (String origin : new String[] {ORIGIN, "https://[fd00::1]"}) {
      OkHttpClient client = PinnedTls.client(base, origin, expected);
      assertSame(Proxy.NO_PROXY, client.proxy());
      assertFalse(client.followRedirects());
      client.x509TrustManager().checkServerTrusted(chain, "EC");
    }
    assertThrows(
        CertificateException.class,
        () ->
            PinnedTls.client(base, ORIGIN, PIN).x509TrustManager().checkServerTrusted(chain, "EC"));
    assertThrows(
        CertificateException.class,
        () ->
            PinnedTls.client(base, "https://10.22.0.3", expected)
                .x509TrustManager()
                .checkServerTrusted(chain, "EC"));
    assertThrows(IOException.class, () -> PinnedTls.connect(new Host(ORIGIN, KEY, "/")));
  }

  @Test
  public void loopbackPortOnlyGoesToManagedLaunch() throws Exception {
    var http =
        new OkHttpClient.Builder()
            .addInterceptor(
                chain -> {
                  Buffer body = new Buffer();
                  chain.request().body().writeTo(body);
                  assertEquals(ORIGIN + "/api/devices/launch", chain.request().url().toString());
                  try {
                    var data = new JSONObject(body.readUtf8());
                    assertEquals(KEY, data.getString("credential"));
                    assertEquals(49152, data.get("webPort"));
                    return new Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(200)
                        .message("OK")
                        .body(
                            ResponseBody.create(
                                new JSONObject().put("code", KEY).toString(),
                                MediaType.get("application/json")))
                        .build();
                  } catch (JSONException malformed) {
                    throw new AssertionError(malformed);
                  }
                })
            .build();
    var devices = new Devices(http);
    Host host = new Host(ORIGIN, KEY, "/", PIN);
    assertEquals(KEY, devices.launch(host, 49152));
    assertThrows(IllegalArgumentException.class, () -> devices.launch(host));
    assertThrows(
        IllegalArgumentException.class, () -> devices.launch(new Host(ORIGIN, KEY, "/"), 49152));
  }
}
