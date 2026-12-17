import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { NetworkAgent, Peer } from "./core/network.ts";
import { observeListing } from "./network-health.ts";
import { RemoteRefusal, type Network } from "./network-rpc.ts";

// One read-only stream per session, not per caller, browser, filter or page.
// Over budget (including very large rosters), ordinary paged RPC still works.
const slots = 16;
const limit = 2 * 1024 * 1024;
const tooLarge = "Directory projection too large.";
const unsupported = "Expected an Apple Pi network request.";
const update = z.strictObject({
  revision: z.int().positive(),
  put: z.array(z.unknown()),
  order: z.array(z.uuid()).optional(),
  remove: z.array(z.uuid()),
});

// Compute the diff AFTER applying all visibility and lineage rules. Replacing
// whole rows also removes individual fields on a downgrade (read -> contact).
function encoder() {
  let before = new Map<string, string>();
  let revision = 0;
  return (agents: NetworkAgent[]) => {
    const next = new Map<string, string>();
    const put = [];
    let bytes = 0;
    for (const row of agents) {
      const encoded = JSON.stringify(row);
      bytes += Buffer.byteLength(encoded);
      if (bytes > limit) throw new Error(tooLarge);
      next.set(row.id, encoded);
      if (before.get(row.id) !== encoded) put.push(row);
    }
    const remove = [...before.keys()].filter((id) => !next.has(id));
    if (revision && !put.length && !remove.length) return;
    // Removes and appends preserve order. Only a newly visible agent in the
    // middle (e.g. after a grant) needs an explicit ordering of the UUIDs.
    for (const id of remove) before.delete(id);
    for (const row of put) before.set(row.id, "");
    const old = before.keys();
    const ids = [...next.keys()];
    const order = ids.some((id) => old.next().value !== id) ? ids : undefined;
    before = next;
    return JSON.stringify({ revision: ++revision, put, remove, order }) + "\n";
  };
}

function publicError(error: unknown) {
  return new Error(error instanceof Error && error.message === tooLarge ? tooLarge : "Directory unavailable.");
}

function* chunks(packet: string, signal: AbortSignal) {
  for (let i = 0; i < packet.length && !signal.aborted;) {
    // Keep ordinary UTF-8 encoding on a surrogate boundary.
    let end = i + 32768;
    if (/^[\uDC00-\uDFFF]/.test(packet.charAt(end))) end--;
    yield packet.slice(i, end);
    i = end;
  }
}

export function directoryPublisher(list: (peer: Peer) => NetworkAgent[]) {
  const listeners = new Map<Peer, () => void>();
  let timer: NodeJS.Timeout | undefined;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    for (const notify of listeners.values()) notify();
  }
  function changed() {
    if (listeners.size && !timer) timer = setTimeout(flush, 200).unref();
  }
  async function* receive(peer: Peer, body: unknown, signal: AbortSignal) {
    if (body !== 1 || listeners.has(peer) || listeners.size >= slots)
      throw new Error("Directory subscription unavailable.");
    const encode = encoder();
    let wake = Promise.withResolvers<void>();
    const notify = () => wake.resolve();
    listeners.set(peer, notify);
    signal.addEventListener("abort", notify);
    try {
      while (!signal.aborted) {
        // Arm before reading: changes during a backpressured yield coalesce
        // into exactly one fresh, reauthorized scan after credit returns.
        wake = Promise.withResolvers<void>();
        const packet = encode(list(peer));
        if (packet) yield* chunks(packet, signal);
        if (!signal.aborted) await wake.promise;
      }
    } catch (error) {
      throw publicError(error);
    } finally {
      listeners.delete(peer);
      signal.removeEventListener("abort", notify);
      if (!listeners.size) flush();
    }
  }
  return { receive, changed, flush };
}

type Snapshot = { agents: NetworkAgent[]; projection: { revision: number; at: string } };
type Parse = (rows: unknown) => NetworkAgent[];
function ordered(rows: Map<string, NetworkAgent>, ids: string[]) {
  const next = new Map<string, NetworkAgent>();
  if (ids.length !== rows.size) throw new Error("Invalid directory order.");
  for (const id of ids) {
    const row = rows.get(id);
    if (!row || next.has(id)) throw new Error("Invalid directory order.");
    next.set(id, row);
  }
  return next;
}
function decoder(parse: Parse) {
  let revision = 0;
  let rows = new Map<string, NetworkAgent>();
  let bytes = 0;
  function discardSize(id: string) {
    const prior = rows.get(id);
    if (prior) bytes -= Buffer.byteLength(JSON.stringify(prior));
  }
  return (packet: string): Snapshot => {
    const delta = update.parse(JSON.parse(packet));
    if (delta.revision !== ++revision) throw new Error("Directory revision gap.");
    for (const id of delta.remove) {
      discardSize(id);
      rows.delete(id);
    }
    for (const row of parse(delta.put)) {
      discardSize(row.id);
      bytes += Buffer.byteLength(JSON.stringify(row));
      if (row.claim) Object.freeze(row.claim);
      rows.set(row.id, Object.freeze(row));
    }
    if (bytes > limit) throw new Error(tooLarge);
    if (delta.order) rows = ordered(rows, delta.order);
    const agents = [...rows.values()];
    Object.freeze(agents);
    return { agents, projection: Object.freeze({ revision, at: new Date().toISOString() }) };
  };
}

export function directorySubscriber(network: () => Network, parse: Parse) {
  let closed = false;
  const active = new Map<Peer, AbortController>();
  const snapshots = new Map<Peer, Snapshot>();
  // A spawn receipt can overtake coalesced updates. Never answer a subsequent
  // read from an older revision, even if another delta is already in flight.
  const pending = new WeakMap<Peer, Set<string>>();
  const restarts = new WeakMap<Peer, AbortController>();
  function barrier(peer: Peer) {
    const ids = new Set<string>();
    pending.set(peer, ids);
    // A newly spawned agent can retire before the first delta, or the
    // receipt may be a replay. Resnapshot instead of waiting indefinitely.
    setTimeout(() => {
      if (pending.get(peer) === ids) restarts.get(peer)?.abort();
    }, 5000).unref();
    return ids;
  }
  function spawned(peer: Peer, id: string) {
    if (!restarts.has(peer) || snapshots.get(peer)?.agents.some((row) => row.id === id)) return;
    const ids = pending.get(peer) ?? barrier(peer);
    if (ids.size < 64) ids.add(id);
    else restarts.get(peer)?.abort();
  }
  function publish(peer: Peer, snapshot: Snapshot) {
    const ids = pending.get(peer);
    if (ids) {
      for (const row of snapshot.agents) ids.delete(row.id);
      if (!ids.size) pending.delete(peer);
    }
    snapshots.set(peer, snapshot);
  }
  async function follow(peer: Peer, signal: AbortSignal) {
    const net = network();
    const decode = decoder(parse);
    let packet = "";
    const request = { kind: "directory-stream", body: 1 };
    for await (const chunk of net.request(peer.id, request, signal)) {
      if (signal.aborted || net.peer?.(peer.id) !== peer) return;
      packet += chunk;
      if (packet.length > 2 * limit) throw new Error(tooLarge);
      if (!packet.endsWith("\n")) {
        // A multipart update may include a revocation. Do not serve the
        // previous revision while waiting on remaining frames.
        snapshots.delete(peer);
        continue;
      }
      publish(peer, decode(packet));
      packet = "";
      observeListing(peer, "live");
    }
  }
  async function subscribe(peer: Peer, signal: AbortSignal) {
    while (!signal.aborted) {
      observeListing(peer, "syncing");
      let retry = true;
      const restart = new AbortController();
      restarts.set(peer, restart);
      try {
        await follow(peer, AbortSignal.any([signal, restart.signal]));
      } catch (error) {
        if (error instanceof RemoteRefusal && [unsupported, tooLarge].includes(error.message)) retry = false;
      } finally {
        restarts.delete(peer);
        pending.delete(peer);
        snapshots.delete(peer);
        observeListing(peer, signal.aborted || !retry ? "idle" : "degraded");
      }
      if (!retry || signal.aborted) return;
      if (!restart.signal.aborted) await sleep(5000, undefined, { signal, ref: false }).catch(() => {});
    }
  }
  function reconcile() {
    const peers = closed ? [] : network().peers();
    const wanted = new Set(peers.slice(0, slots));
    for (const [peer, controller] of active) {
      if (wanted.has(peer)) continue;
      active.delete(peer);
      snapshots.delete(peer);
      controller.abort();
    }
    for (const peer of wanted) {
      if (active.has(peer)) continue;
      const controller = new AbortController();
      active.set(peer, controller);
      void subscribe(peer, controller.signal);
    }
  }
  return {
    reconcile,
    close: () => {
      closed = true;
      reconcile();
    },
    spawned,
    get: (peer: Peer) => (pending.has(peer) ? undefined : snapshots.get(peer)),
  };
}
