import { createHash, randomUUID } from "node:crypto";
import { hostname, userInfo } from "node:os";
import type { Peer } from "./core/network.ts";
import type { Network } from "./network-transport.ts";
import { canonicalReference } from "./references.ts";
import type { Caller } from "./operations.ts";

// Parse before dispatch. A malformed or conflicting route must never become a local action.
export function splitAddress(value: string, host?: string) {
  if (!value.includes("/")) return { host, agent: value };
  const match = /^([\w-]{1,64})\/([^/]+)$/.exec(value.trim());
  if (!match || !match[2]!.trim() || (host !== undefined && host !== match[1]))
    throw new Error("Use host/name or host/UUID without a conflicting host.");
  return { host: match[1]!, agent: match[2]! };
}

// A tool invocation, not its payload, identifies an effect. Two identical messages
// in a single assistant turn are distinct; replay of the same call is not.
export function retryKey(caller: Caller, id?: string) {
  if (id !== undefined) return id;
  if (!caller.toolCallId) return randomUUID();
  return (
    "call:" +
    createHash("sha256")
      .update(JSON.stringify([caller.assistantEntry?.(), caller.toolCallId]))
      .digest("hex")
  );
}

// Only public input accepts aliases. Pins, receipts, grants and wire requests
// continue to use the authenticated roster ID, never an SSH destination.
export const hostPattern = String.raw`^(?:[a-zA-Z0-9_-]{1,64}|[^@/\s#]{1,256}@[^@/\s#]{1,256})$`;
const valid = new RegExp(hostPattern);
export function peerAlias({ user, host }: Pick<Peer, "user" | "host">) {
  const alias = `${user}@${host}`;
  return valid.test(alias) ? alias : undefined;
}
export function peerRoutes(
  network: () => Pick<Network, "self" | "peers">,
  known: (user: string, machine: string) => string[],
) {
  function lookup(value: string) {
    if (!valid.test(value)) throw new Error("Use a peer ID or user@machine.");
    if (!value.includes("@")) return value;
    const net = network();
    const [user, machine] = value.split("@");
    const ids = new Set(known(user!, machine!));
    for (const peer of [net.self, ...net.peers()]) if (peerAlias(peer) === value) ids.add(peer.id);
    if (ids.size > 1) throw new Error(`Ambiguous peer ${value}. Use its peer ID.`);
    return ids.values().next().value;
  }
  function host(value: string) {
    const id = lookup(value);
    if (!id) throw new Error(`Unknown peer ${value}. Check peers or use its peer ID.`);
    return id;
  }
  function agent(value: string) {
    value = value.trim();
    const slash = value.indexOf("/");
    if (slash < 0 || !value.slice(0, slash).includes("@")) return value;
    return host(value.slice(0, slash)) + value.slice(slash);
  }
  function evidence(value: string) {
    return canonicalReference(value, agent);
  }
  return { host, lookup, agent, evidence };
}
export type PeerRoutes = ReturnType<typeof peerRoutes>;

export function standalonePeer(): Peer {
  return { id: "local", owner: "solo", host: hostname(), user: userInfo().username };
}
export function standaloneRoutes() {
  const self = standalonePeer();
  return peerRoutes(
    () => ({ self, peers: () => [] }),
    () => [],
  );
}
