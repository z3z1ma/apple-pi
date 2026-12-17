import type { NetworkDirectory, NetworkPeer, Peer } from "../core/network.ts";

function sameMachine(a: Peer, b: Peer) {
  return a.id === b.id && a.owner === b.owner && a.user === b.user && a.host === b.host;
}

// Only remember our own agents for orientation and copying links. A failed
// read is not an empty listing. An authoritative empty listing always wins.
export function mergeDirectory(next: NetworkDirectory, previous?: NetworkDirectory): NetworkDirectory {
  if (!previous || !sameMachine(previous.self, next.self)) return next;
  const peers = new Map(next.peers.map((p) => [p.id, p]));
  for (const p of previous.peers) {
    if (p.owner !== next.self.owner) continue;
    const live = peers.get(p.id);
    if (!live) peers.set(p.id, { ...p, online: false, available: false });
    else if (sameMachine(p, live) && (!live.online || live.available === false))
      peers.set(p.id, { ...live, agents: p.agents });
  }
  return { ...next, peers: [...peers.values()] };
}

export type StreamIssue = "offline" | "degraded";

// Never infer transport loss from a failed read. A live owner stream can still
// supply current rows and actions even if a separate directory lookup failed.
export function machineHealth(
  peer: NetworkPeer,
  relay: boolean,
  stale: boolean,
  ownerLive?: boolean,
  issue?: StreamIssue,
) {
  if (!relay) return { connected: false, live: false, status: "No relay" };
  if (!peer.online || issue === "offline") return { connected: false, live: false, status: "Offline" };
  const live = ownerLive ?? (!stale && peer.available !== false && !issue);
  const degraded = stale || issue || ownerLive === false;
  return { connected: true, live, status: degraded ? "Degraded" : serviceStatus(peer) };
}

function serviceStatus(peer: NetworkPeer) {
  if (peer.available === false || peer.application === "degraded") return "Degraded";
  if (peer.application === "syncing") return "Syncing";
  return peer.application === "connected" ? "Connected" : "Healthy";
}
