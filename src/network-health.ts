import { Type } from "typebox";
import type { Peer } from "./core/network.ts";
import { publicPeer } from "./network-link.ts";
import type { Network } from "./network-rpc.ts";
import { defineOperation } from "./operations.ts";
import { peerAlias, standalonePeer } from "./peer-address.ts";
import type { Store } from "./store.ts";

// Peer objects belong to one authenticated channel, not just a host ID. A
// late result cannot revive stale health after a reconnect or identity change.
const directories = new WeakMap<Peer, { available: boolean; at: string; elapsedMs: number }>();
export async function observeDirectory<T>(session: Peer, action: () => Promise<T>): Promise<T> {
  const start = performance.now();
  let available = false;
  try {
    const result = await action();
    available = true;
    return result;
  } finally {
    directories.set(session, {
      available,
      at: new Date().toISOString(),
      elapsedMs: Math.round(performance.now() - start),
    });
  }
}

export function offlineHint(net: Network) {
  if (net.online()) return;
  const relay = net.diagnostics?.().relay;
  switch (relay?.lastFailure?.reason) {
    case "authentication-or-duplicate":
      return "Relay rejected this peer. Check its credentials and identity, or close the other session. Retrying automatically.";
    case "invalid-roster":
      return "Unexpected relay roster. Check relay compatibility and peer identity. Retrying automatically.";
    default:
      return `Waiting for the relay. Check the ${relay?.transport === "ssh" ? "SSH tunnel" : "relay connection"}. Retrying automatically.`;
  }
}

function identity(peer: Peer) {
  return { ...publicPeer(peer), alias: peerAlias(peer) };
}

function snapshot(net?: Network) {
  if (!net) return { self: identity(standalonePeer()), relay: { state: "standalone" }, peers: [] };
  const diagnostics = net.diagnostics?.();
  const self = identity(net.self);
  const relay = diagnostics?.relay ?? { state: "unknown" };
  const peers = net.peers().map((peer) => ({
    ...identity(peer),
    ...diagnostics?.sessions.get(peer.id),
    directory: directories.get(peer) ?? null,
  }));
  return { self, relay, peers };
}

export function networkHealth(network?: () => Network, store?: Store, scope?: string) {
  return defineOperation({
    name: "network",
    description:
      "Inspect local connectivity, authenticated peer sessions, last directory outcomes and your network deliveries. Does not probe peers.",
    parameters: Type.Object({}, { additionalProperties: false }),
    run(caller) {
      const net = network?.();
      const deliveries =
        scope && store ? store.network.delivery.summary(scope, caller.trajectory?.id ?? "human") : null;
      const result = { ...snapshot(net), deliveries };
      return { ...result, text: JSON.stringify(result) };
    },
  });
}
