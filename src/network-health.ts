import { Type } from "typebox";
import type { ApplicationHealth, Peer } from "./core/network.ts";
import { publicPeer } from "./network-link.ts";
import type { Network } from "./network-rpc.ts";
import { defineOperation } from "./operations.ts";
import { peerAlias, standalonePeer } from "./peer-address.ts";
import type { Store } from "./store.ts";

// Peer objects belong to one authenticated channel, not just a host ID. A
// late result cannot revive stale health after a reconnect or identity change.
type Sample = { source: "projection" | "rpc"; available: boolean; at: string; elapsedMs: number };
const directories = new WeakMap<Peer, Sample>();
const rpcReads = new WeakMap<Peer, Sample>();
type Progress = "syncing" | "live" | "degraded" | "idle";
type Projection = { status: Progress; since: string; lastLive: string | null };
function projection() {
  const states = new WeakMap<Peer, Projection>();
  function observe(session: Peer, status: Progress) {
    const previous = states.get(session);
    if (status === previous?.status) return;
    const since = new Date().toISOString();
    const lastLive = status === "live" ? since : (previous?.lastLive ?? null);
    states.set(session, { status, since, lastLive });
  }
  return { observe, read: (session: Peer) => states.get(session) ?? null };
}
const owners = projection();
const listings = projection();
export const observeOwner = owners.observe;
export const observeListing = listings.observe;

// A live projection can legitimately be quiet. One-shot observations expire
// instead of treating a single old success or timeout as current evidence.
function recentDirectory(last: Sample | undefined): ApplicationHealth {
  if (!last || Date.now() - Date.parse(last.at) > 30000) return "connected";
  return last.available && last.elapsedMs < 2000 ? "healthy" : "degraded";
}
export function applicationHealth(session: Peer): ApplicationHealth {
  const streams = [owners.read(session), listings.read(session)];
  const recent = recentDirectory(directories.get(session));
  if (recentDirectory(rpcReads.get(session)) === "degraded") return "degraded";
  if (recent === "degraded" || streams.some((s) => s?.status === "degraded")) return "degraded";
  if (streams.some((s) => s?.status === "syncing")) return "syncing";
  return streams.some((s) => s?.status === "live") ? "healthy" : recent;
}

export async function observeDirectory<T>(
  session: Peer,
  action: () => Promise<T>,
  source: Sample["source"] = "rpc",
): Promise<T> {
  const start = performance.now();
  let available = false;
  try {
    const result = await action();
    available = true;
    return result;
  } finally {
    const sample = {
      source,
      available,
      at: new Date().toISOString(),
      elapsedMs: Math.round(performance.now() - start),
    };
    directories.set(session, sample);
    if (source === "rpc") rpcReads.set(session, sample);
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
    connected: true,
    application: applicationHealth(peer),
    ownerStream: owners.read(peer),
    directoryStream: listings.read(peer),
    directory: directories.get(peer) ?? null,
    directoryRpc: rpcReads.get(peer) ?? null,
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
