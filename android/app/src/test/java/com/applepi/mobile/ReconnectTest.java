package com.applepi.mobile;

import static org.junit.Assert.*;

import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;
import javax.net.ssl.SSLHandshakeException;
import org.junit.Test;

public final class ReconnectTest {
  private final Host office =
      new Host("https://mac.home:8443", "m".repeat(43), "/tasks").withHint(NetworkHint.TAILSCALE);
  private final Host server =
      new Host("https://10.20.1.2:9443", "s".repeat(43), "/agent/A")
          .withHint(NetworkHint.WIREGUARD);
  private final List<Host> launches = new ArrayList<>();
  private final Reconnect recovery = new Reconnect(launches::add);

  @Test
  public void switchNetworksWithoutReopeningAnOldOrReadyHost() {
    recovery.resume();
    recovery.select(office);
    recovery.clear(); // back to hosts while still unreachable
    recovery.retry();
    assertTrue(launches.isEmpty());
    recovery.select(server);
    recovery.retry(); // foreground route change
    recovery.pause();
    recovery.retry(); // switched VPN in another app
    assertEquals(List.of(server), launches);
    recovery.resume();
    assertEquals(List.of(server, server), launches);
    recovery.clear(); // ready: preserve the WebView
    recovery.retry();
    recovery.pause();
    recovery.resume();
    assertEquals(2, launches.size());
  }

  @Test
  public void restoredSelectionIsBoundToTheSamePairingNotTheFirstHostOrHint() throws Exception {
    recovery.select(server);
    String saved = recovery.account();
    assertFalse(saved.contains(server.credential));
    assertFalse(saved.contains(server.origin));
    Host restored = Host.decode(server.withRoute("/files").encode());
    assertSame(restored, Reconnect.restore(saved, List.of(office, restored)));
    assertEquals(NetworkHint.WIREGUARD, restored.hint);
    Host changed = restored.withHint(NetworkHint.OTHER);
    assertSame(changed, Reconnect.restore(saved, List.of(office, changed)));
    assertEquals(NetworkHint.TAILSCALE, office.hint);
    assertNull(
        Reconnect.restore(saved, List.of(office, new Host(server.origin, "x".repeat(43), "/"))));
    recovery.clear();
    assertNull(recovery.account());
  }

  @Test
  public void retryNetworkFailuresNotCertificateOrAuthorizationErrors() {
    assertTrue(Reconnect.interrupted(new UnknownHostException()));
    assertTrue(Reconnect.interrupted(new SocketTimeoutException()));
    assertFalse(Reconnect.interrupted(new SSLHandshakeException("Untrusted")));
    assertFalse(Reconnect.interrupted(new Devices.Refused(401)));
    assertFalse(Reconnect.interrupted(new Devices.Refused(403)));
  }
}
