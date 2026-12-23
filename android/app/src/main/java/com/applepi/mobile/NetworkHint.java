package com.applepi.mobile;

/** Local shortcut only. Never inferred from an origin or supplied by a pairing link. */
enum NetworkHint {
  NONE("None", null),
  TAILSCALE("Tailscale", "com.tailscale.ipn"),
  WIREGUARD("WireGuard", "com.wireguard.android"),
  OTHER("Other", null);
  final String label, packageName;

  NetworkHint(String label, String packageName) {
    this.label = label;
    this.packageName = packageName;
  }

  static NetworkHint parse(String name) {
    for (NetworkHint hint : values()) if (hint.name().equals(name)) return hint;
    return NONE;
  }
}
