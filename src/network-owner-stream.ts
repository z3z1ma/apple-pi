// One upstream roster per authenticated owned machine, shared across local tabs.
import { applyChanges } from "./changes.ts";
import { observeOwner } from "./network-health.ts";
import type { Peer } from "./core/network.ts";
import type { ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import type { HostStreamEvent, HostState, StateChanges } from "./browser-contract.ts";
import type { Network } from "./network-transport.ts";
import { refuse } from "./server-http.ts";

const roster = {
  kind: "owner",
  body: { method: "GET", path: "/api/events?roster=1", json: false, body: "" },
};

// The owner tunnel frames the response head separately, then arbitrary slices
// of the body. Never forward raw peer lines or let one peer supply another's id.
function decode(chunk: string | Buffer) {
  return typeof chunk === "string" ? Buffer.from(chunk, "base64") : chunk;
}
function lineBuffer(pool: Pool) {
  let text = "";
  let size = 0;
  function append(fragment: string) {
    const bytes = Buffer.byteLength(fragment);
    if (size + bytes > maxBytes || pool.pending + bytes > poolBytes) throw new Error("Owner state too large.");
    size += bytes;
    pool.pending += bytes;
    text += fragment;
  }
  function clear() {
    pool.pending -= size;
    size = 0;
    text = "";
  }
  function* parse(chunk: string): Generator<Update> {
    let start = 0;
    for (;;) {
      const end = chunk.indexOf("\n", start);
      append(chunk.slice(start, end === -1 ? undefined : end));
      if (end === -1) return;
      const event = JSON.parse(text) as HostStreamEvent;
      if (event.type === "state") yield "state" in event ? { state: event.state } : { changes: event.changes };
      clear();
      start = end + 1;
    }
  }
  return { parse, clear };
}
async function* events(stream: AsyncIterable<string | Buffer>, pool: Pool): AsyncGenerator<Update> {
  let header = true;
  const pending = lineBuffer(pool);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for await (const chunk of stream) {
      if (header && JSON.parse(String(chunk)).status !== 200) return;
      if (!header) yield* pending.parse(decoder.decode(decode(chunk), { stream: true }));
      header = false;
    }
  } finally {
    pending.clear();
  }
}

function owned(network: Network, id: string) {
  const peer = network.peer ? network.peer(id) : network.peers().find((p) => p.id === id);
  return peer?.owner === network.self.owner ? peer : undefined;
}

// Reject malformed orders rather than expanding a single large row many times.
function checkOrder(lists: StateChanges["lists"]) {
  for (const [key, { order }] of Object.entries(lists)) {
    if (key === "__proto__" || (order && (!Array.isArray(order) || new Set(order).size !== order.length)))
      throw new Error("Invalid owner delta.");
  }
}
function project(before: HostState | undefined, event: Update) {
  if ("state" in event) {
    if (!event.state || typeof event.state !== "object") throw new Error("Missing owner state.");
    return event.state;
  }
  if (!before) throw new Error("Missing owner snapshot.");
  checkOrder(event.changes.lists);
  const next = applyChanges(before, event.changes, remeasure);
  // Only the explicit order can introduce a missing row into JSON input.
  for (const [key, change] of Object.entries(event.changes.lists)) {
    if (change.order && (next[key as keyof HostState] as unknown[]).includes(undefined))
      throw new Error("Invalid owner order.");
  }
  return next;
}

type Update = { state: HostState } | { changes: StateChanges };
type Listener = () => boolean;
interface Pool {
  feeds: Map<string, ReturnType<typeof projection>>;
  bytes: number;
  pending: number;
}
const pools = new WeakMap<Network, Pool>();
const maxBytes = 16 * 1024 * 1024;
const poolBytes = 128 * 1024 * 1024;

// Budget retained state by serialized size, not the size of the last delta.
// applyChanges preserves unchanged fields and rows by reference. Charge them
// without re-encoding a busy machine's entire roster on every update.
const sizes = new WeakMap<object, number>();
function measure(value: unknown): number {
  if (!value || typeof value !== "object") return Buffer.byteLength(JSON.stringify(value));
  const known = sizes.get(value);
  if (known !== undefined) return known;
  let size = 0;
  if (Array.isArray(value)) {
    size = 2;
    for (const row of value) size += 1 + measure(row);
  } else size = Buffer.byteLength(JSON.stringify(value));
  sizes.set(value, size);
  return size;
}
// A replacement leaves the array overhead unchanged. Charge the final row
// once per touched position, even if the peer sent repeated ids in `set`.
function remeasure(before: unknown[], after: unknown[], indices: Set<number>) {
  let size = sizes.get(before);
  if (size === undefined) return; // e.g. a new list supplied in fields
  for (const i of indices) size += measure(after[i]) - measure(before[i]);
  sizes.set(after, size);
}
function stateSize(state: HostState) {
  let size = 2;
  for (const [key, value] of Object.entries(state)) size += measure(key) + 2 + measure(value);
  return size;
}

// A projection exists only for a local solo-owner browser. Never consult it
// for permissions, writes, identity resolution, or another peer's requests.
function projection(network: Network, peer: string, pool: Pool) {
  const controller = new AbortController();
  const { signal } = controller;
  const listeners = new Set<Listener>();
  let session: Peer | undefined;
  let state: HostState | undefined;
  let revision = 0;
  let receivedAt = "";
  let bytes = 0;
  let full: string | undefined;
  let delta: string | undefined;
  let status: "degraded" | "offline" | undefined;
  let resume: (() => void) | undefined;
  let idle: NodeJS.Timeout | undefined;

  function read(previous: number) {
    if (previous === revision) return;
    if (state && session === owned(network, peer)) {
      if (previous === revision - 1 && delta) return { revision, text: delta };
      return { revision, text: (full ??= line({ state })) };
    }
    if (!revision) return;
    const issue = owned(network, peer) ? "degraded" : "offline";
    return { revision, text: `${JSON.stringify({ peer, [issue]: true })}\n` };
  }
  function line(update: Update) {
    return `${JSON.stringify({ peer, revision, receivedAt, ...update })}\n`;
  }
  function publish() {
    let ready = false;
    for (const notify of listeners) if (notify()) ready = true;
    // Keep RPC flow control when every reader is blocked. A slow tab never
    // stalls a healthy one; it gets a fresh snapshot if it missed deltas.
    if (!ready && listeners.size)
      return new Promise<void>((resolve) => {
        resume = resolve;
      });
    return Promise.resolve();
  }
  function charge(size: number) {
    const total = pool.bytes + size - bytes;
    if (size > maxBytes || total > poolBytes) throw new Error("Owner state too large.");
    pool.bytes = total;
    bytes = size;
  }
  function update(event: Update) {
    const next = project(state, event);
    revision++;
    receivedAt = new Date().toISOString();
    full = undefined;
    delta = "changes" in event ? line(event) : undefined;
    charge(stateSize(next));
    if (!state) observeOwner(session!, "live");
    state = next;
    status = undefined;
    const ready = publish();
    // A delayed reader will pull the latest whole state. Do not retain
    // arbitrary removal lists after delivery.
    delta = undefined;
    return ready;
  }
  async function sync(remote: Peer) {
    session = remote;
    observeOwner(remote, "syncing");
    const attempt = new AbortController();
    const timeout = setTimeout(() => attempt.abort(), 15000);
    const cancel = AbortSignal.any([signal, attempt.signal]);
    try {
      const stream = network.requestBytes?.(peer, roster, cancel) ?? network.request(peer, roster, cancel);
      for await (const event of events(stream, pool)) {
        if (cancel.aborted || owned(network, peer) !== remote) break;
        clearTimeout(timeout);
        await update(event);
      }
    } catch {
      // No delta is safe across a failed subscription, even on the same link.
    } finally {
      clearTimeout(timeout);
      attempt.abort();
    }
  }
  async function follow() {
    while (!signal.aborted) {
      const remote = owned(network, peer);
      if (remote) await sync(remote);
      if (signal.aborted) return;
      state = full = delta = undefined;
      charge(0);
      const current = owned(network, peer);
      const issue = current ? "degraded" : "offline";
      if (current === remote && current) observeOwner(current, "degraded");
      if (status !== issue) {
        status = issue;
        revision++;
        await publish();
      }
      await sleep(2000, undefined, { signal }).catch(() => {});
    }
  }
  function attach(listener: Listener) {
    clearTimeout(idle);
    listeners.add(listener);
    listener();
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      resume?.();
      // Keep reading briefly across browser refreshes and roster changes.
      idle = setTimeout(() => {
        pool.feeds.delete(peer);
        charge(0);
        controller.abort();
        if (session) observeOwner(session, "idle");
      }, 500).unref();
    };
  }
  return { attach, follow, read, ready: () => resume?.() };
}

function acquire(network: Network, peer: string) {
  let pool = pools.get(network);
  if (!pool) pools.set(network, (pool = { feeds: new Map(), bytes: 0, pending: 0 }));
  let item = pool.feeds.get(peer);
  if (!item) {
    item = projection(network, peer, pool);
    pool.feeds.set(peer, item);
    void item.follow();
  }
  return item;
}

// One pending wakeup per peer, not a queue of past states or encoded lines.
function writer(response: ServerResponse) {
  const pending = new Set<Listener>();
  let stalled = false;
  function drain() {
    stalled = false;
    for (const notify of pending) {
      pending.delete(notify);
      if (!notify()) break;
    }
  }
  response.on("drain", drain);
  response.once("close", () => response.off("drain", drain));
  return (item: ReturnType<typeof projection>) => {
    let previous = -1;
    function notify() {
      if (!stalled) {
        const event = item.read(previous);
        if (event) {
          previous = event.revision;
          stalled = !response.write(event.text);
        }
      }
      if (stalled) pending.add(notify);
      else item.ready();
      return !stalled;
    }
    return item.attach(notify);
  };
}

export async function streamOwners(network: Network, peers: string[], response: ServerResponse) {
  if (peers.includes(network.self.id)) refuse(400, "Expected remote peers.");
  if (network.peers().some((p) => peers.includes(p.id) && p.owner !== network.self.owner))
    refuse(403, "Only the owner can open this workspace.");
  response.writeHead(200, { "content-type": "application/x-ndjson" });
  response.flushHeaders();
  if (!peers.length) return void response.end();
  const subscribe = writer(response);
  const detach = peers.map((id) => subscribe(acquire(network, id)));
  await new Promise<void>((resolve) => response.once("close", resolve));
  for (const release of detach) release();
}
