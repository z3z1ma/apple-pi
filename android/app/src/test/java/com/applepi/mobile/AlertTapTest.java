package com.applepi.mobile;

import static org.junit.Assert.*;

import java.util.List;
import org.junit.Test;

public final class AlertTapTest {
  private final Host first = new Host("https://one.ts.net", "A".repeat(43), "/task/7");
  private final Host second = new Host("https://two.ts.net", "B".repeat(43), "/");
  private final List<Host> hosts = List.of(first, second);
  private final String id = AlertTap.id(first);

  @Test
  public void onlyMatchesTheSavedPairing() {
    assertTrue(id.matches("[a-zA-Z0-9_-]{43}"));
    for (String forged : new String[] {null, first.origin, first.credential, id + "x"}) {
      assertNull(AlertTap.resolve(forged, hosts, null, true));
    }
    Host pairedAgain = new Host(first.origin, "C".repeat(43), "/");
    assertNull(AlertTap.resolve(id, List.of(second, pairedAgain), null, true));
    assertNotEquals(id, AlertTap.id(new Host(second.origin, first.credential, "/")));
  }

  @Test
  public void confirmsSwitchWithoutReloadingActiveWorkspace() {
    Host moved = new Host(first.origin, first.credential, "/files");
    assertEquals(AlertTap.Action.SHOW, AlertTap.resolve(id, hosts, moved, false).action);
    assertEquals(AlertTap.Action.CONFIRM, AlertTap.resolve(id, hosts, second, false).action);
    assertEquals(AlertTap.Action.CONFIRM, AlertTap.resolve(id, hosts, null, false).action);
    var cold = AlertTap.resolve(AlertTap.id(second), hosts, null, true);
    assertEquals(AlertTap.Action.OPEN, cold.action);
    assertSame(second, cold.target);
  }
}
