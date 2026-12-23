package com.applepi.mobile;

import java.io.IOException;
import java.util.List;
import java.util.function.Consumer;
import javax.net.ssl.SSLException;

/**
 * Main-thread only. Never reload a ready workspace: its stream resumes in place, preserving edits.
 */
final class Reconnect {
  private final Consumer<Host> open;
  private Host target;
  private boolean foreground;

  Reconnect(Consumer<Host> open) {
    this.open = open;
  }

  static boolean interrupted(Exception error) {
    return error instanceof IOException
        && !(error instanceof Devices.Refused)
        && !(error instanceof SSLException);
  }

  boolean active() {
    return target != null;
  }

  void select(Host host) {
    target = host;
  }

  void clear() {
    target = null;
  }

  // Keep only an opaque pairing identifier in Android saved state, never a credential or URL.
  String account() {
    return target == null ? null : AlertTap.id(target);
  }

  static Host restore(String account, List<Host> hosts) {
    if (account == null) return null;
    for (Host host : hosts) if (AlertTap.id(host).equals(account)) return host;
    return null;
  }

  void pause() {
    foreground = false;
  }

  void resume() {
    foreground = true;
    retry();
  }

  void retry() {
    if (foreground && target != null) open.accept(target);
  }
}
