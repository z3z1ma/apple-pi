import { Type } from "typebox";
import { z } from "zod";
import type { Peer } from "./core/network.ts";
import type { Network } from "./network-transport.ts";
import type { Receipt } from "./network-delivery-store.ts";
import { RemoteRefusal } from "./network-rpc.ts";
import { defineOperation } from "./operations.ts";
import type { Store } from "./store.ts";

interface Hooks {
  changed: () => void;
  store: Store;
  network: () => Network;
  binding: (peer: Peer) => string;
  rpc: (network: Network, host: string, body: unknown, signal: AbortSignal) => Promise<unknown>;
}

function peerId(peer: string): string {
  return JSON.parse(peer).id;
}

function receipt(row: Receipt) {
  const { id, target, peer, status, expires } = row;
  const to = `${peerId(peer)}/${target}`;
  const title = status[0]!.toUpperCase() + status.slice(1);
  const expiry = new Date(expires).toISOString();
  const note = status === "queued" ? ` Retrying until ${expiry}; not confirmed.` : "";
  return {
    id,
    to,
    status,
    ...(status === "queued" && { expires: expiry }),
    text: `${title} network message ${id} for ${to}.${note}`,
  };
}

// A refusal is an application result. Only a missing or ambiguous receipt is
// automatically retried. In particular don't wait for a private agent to open.
function refused(error: unknown) {
  if (error instanceof RemoteRefusal) return error.message !== "Network peer busy.";
  return error instanceof Error && error.message === "Network frame too large.";
}

export function outbox({ store, network, binding, rpc, changed }: Hooks, scope: string) {
  const db = store.network.delivery;
  const active = new Map<string, { controller: AbortController; result: Promise<ReturnType<typeof receipt>> }>();
  let timer: NodeJS.Timeout | undefined;
  let started = false;
  let stopping = false;

  function get(id: string) {
    const row = db.receipt(scope, id);
    if (!row) throw new Error("No such delivery.");
    return row;
  }
  function cancel(id: string) {
    db.done(id, "cancelled");
    changed();
    active.get(id)?.controller.abort();
  }
  const control = defineOperation({
    name: "delivery",
    description:
      "Check an outbound network message by receipt UUID. Cancel stops queued retries, not delivery already in progress.",
    parameters: Type.Object(
      { id: Type.String({ minLength: 1 }), cancel: Type.Optional(Type.Boolean()) },
      { additionalProperties: false },
    ),
    run(caller, { id, cancel: stop }) {
      if (db.sweep(scope)) changed();
      if (get(id).actor !== (caller.trajectory?.id ?? "human")) throw new Error("No such delivery.");
      if (stop) cancel(id);
      return receipt(get(id));
    },
  });
  async function attempt(id: string, signal: AbortSignal) {
    const row = get(id);
    const host = peerId(row.peer);
    const link = network();
    const live = link.peers().find((p) => p.id === host);
    if (row.status !== "queued" || !live || stopping) return receipt(row);
    try {
      if (binding(live) !== row.peer) throw new RemoteRefusal("Peer identity changed. Refusing delivery.");
      const ack = await rpc(link, host, db.payload(id), signal);
      if (!z.object({ id: z.literal(id) }).safeParse(ack).success) throw new Error("No receipt.");
      db.done(id, "accepted");
      changed();
    } catch (error) {
      if (refused(error)) {
        db.done(id, "refused");
        changed();
        throw error;
      }
      db.defer(id);
    }
    return receipt(get(id));
  }
  function dispatch(id: string, signal?: AbortSignal) {
    const existing = active.get(id);
    if (existing) return existing.result;
    const controller = new AbortController();
    const abort = () => cancel(id);
    signal?.addEventListener("abort", abort, { once: true });
    const result = attempt(id, controller.signal).finally(() => {
      signal?.removeEventListener("abort", abort);
      active.delete(id);
      schedule();
    });
    active.set(id, { controller, result });
    return result;
  }

  // No periodic database writes or scans when there is no work. Roster
  // changes drain immediately; otherwise only outstanding mail needs a timer.
  function schedule() {
    if (!started || stopping || timer || !db.pending(scope)) return;
    timer = setTimeout(() => {
      timer = undefined;
      drain();
    }, 1000).unref();
  }
  function drain(reconnect = false) {
    if (stopping) return;
    const live = network().peers();
    if (reconnect)
      store.transaction(() => {
        for (const p of live) db.remember(scope, p.id, binding(p));
      });
    if (db.sweep(scope)) changed();
    schedule();
    const slots = 4 - active.size;
    if (slots < 1 || !live.length) return;
    const now = reconnect ? Number.MAX_SAFE_INTEGER : Date.now();
    const due = db.due(
      scope,
      live.map((p) => p.id),
      [...active.keys()],
      now,
      slots,
    );
    for (const { id } of due) void dispatch(id).catch(() => {});
  }
  function startOutbox() {
    if (stopping) return;
    started = true;
    drain(true);
  }
  async function stopOutbox() {
    stopping = true;
    clearTimeout(timer);
    const pending = [...active.values()];
    for (const item of pending) item.controller.abort();
    await Promise.allSettled(pending.map((item) => item.result));
  }
  return { dispatch, controls: [control], startOutbox, stopOutbox };
}
