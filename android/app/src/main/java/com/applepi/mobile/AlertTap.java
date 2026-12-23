package com.applepi.mobile;

import java.util.List;

/** A notification can select a saved pairing, never supply an origin or navigate to a URL. */
final class AlertTap {
  enum Action {
    SHOW,
    OPEN,
    CONFIRM
  }

  final Action action;
  final Host target;

  private AlertTap(Action action, Host target) {
    this.action = action;
    this.target = target;
  }

  // Bind to this pairing (not a route). Forgetting then re-pairing invalidates old taps.
  static String id(Host host) {
    return AlertStream.digest("alerts:" + host.origin + "\n" + host.credential);
  }

  static AlertTap resolve(String account, List<Host> hosts, Host current, boolean home) {
    if (account == null) return null;
    for (Host host : hosts) {
      if (!id(host).equals(account)) continue;
      if (current != null && id(current).equals(account)) return new AlertTap(Action.SHOW, host);
      return new AlertTap(current == null && home ? Action.OPEN : Action.CONFIRM, host);
    }
    return null;
  }
}
