import { Type } from "typebox";
import { taskCompletionFilter } from "./core/task-outcome.ts";
import { Value } from "typebox/value";
import { z } from "zod";
import type { Peer } from "./core/network.ts";
import type { Network } from "./network-transport.ts";
import {
  matchRecordLeaf,
  originFilter,
  remoteEventSchema,
  recordEvidence,
  type RemoteEvent,
} from "./select-records.ts";
import type { Store } from "./store.ts";
import { findTaskCompletion } from "./task-completions.ts";

function origin(event: RemoteEvent) {
  return "agent_idle" in event ? event.agent_idle.split("/")[0]! : originFilter(event)!.host!;
}
const batchSize = 128;
const uuid = z.uuid();
const query = z.strictObject({
  events: z
    .array(z.custom<RemoteEvent>((v) => Value.Check(remoteEventSchema, v)))
    .min(1)
    .max(batchSize),
});

// Only the idle bit is visible across owners, with the same live grant as
// directory presence. Never disclose that a private UUID exists.
function observed(store: Store, event: RemoteEvent, scope: string, from: Peer, owned: boolean) {
  if ("agent_idle" in event) {
    const id = event.agent_idle.split("/")[1]!;
    if (!owned && store.network.access(scope, id, from) === "private") return null;
    const agent = store.trajectoryById(id);
    return agent?.state === "idle" && !agent.retired_at ? true : null;
  }
  if ("task_result" in event) {
    const record = findTaskCompletion(store.taskCompletions(event.task_result.task), event.task_result);
    return record ? { task_result: record } : null;
  }
  return matchRecordLeaf(store, event) ?? null;
}

function valid(event: RemoteEvent, self: Peer, owned: boolean) {
  if (origin(event) !== self.id) return false;
  if (!("agent_idle" in event)) return owned;
  return uuid.safeParse(event.agent_idle.slice(self.id.length + 1)).success;
}

// Recheck after each change, including changes that happen during a yield.
// Replay current state on every new stream; never latch an idle observation.
export async function* serveEvents(
  store: Store,
  self: Peer,
  scope: string,
  from: Peer,
  body: unknown,
  signal: AbortSignal,
  listeners: Set<() => void>,
) {
  const request = query.safeParse(body).data;
  const owned = self.owner === from.owner;
  if (!request || !request.events.every((e) => valid(e, self, owned))) throw new Error("Invalid event query.");
  const previous = new Map<number, string>();
  let ready = Promise.withResolvers<void>();
  const notify = () => ready.resolve();
  listeners.add(notify);
  signal.addEventListener("abort", notify, { once: true });
  function* changes(events: RemoteEvent[]) {
    for (const [index, event] of events.entries()) {
      if (signal.aborted) return;
      const value = observed(store, event, scope, from, owned);
      const text = JSON.stringify({ index, value });
      if (previous.get(index) === text) continue;
      const first = !previous.has(index);
      previous.set(index, text);
      if (!first || value !== null) yield text;
    }
  }
  try {
    while (!signal.aborted) {
      yield* changes(request.events);
      await ready.promise;
      ready = Promise.withResolvers<void>();
    }
  } finally {
    signal.removeEventListener("abort", notify);
    listeners.delete(notify);
  }
}

const update = z.strictObject({
  index: z.int().nonnegative(),
  value: z.union([z.null(), z.literal(true), z.record(z.string(), z.object({}).passthrough())]),
});
const nullableText = Type.Union([Type.String(), Type.Null()]);
const remoteEvidence = Type.Union([
  recordEvidence,
  Type.Object({
    task_result: Type.Object({
      id: Type.String(),
      task: Type.Integer(),
      outcome: Type.Required(taskCompletionFilter).properties.outcome,
      result: Type.Unknown(),
      detail: nullableText,
      changedBy: nullableText,
      completedAt: Type.String(),
      host: Type.String(),
    }),
  }),
]);
function evidence(event: RemoteEvent, value: z.infer<typeof update>["value"]) {
  if (value === null) return undefined;
  if ("agent_idle" in event && value === true) return event;
  const field = Object.keys(event)[0]!;
  if (value === true || "agent_idle" in event || !Object.hasOwn(value, field))
    throw new Error("Unexpected event response.");
  const result: unknown = { [field]: { ...value[field], host: origin(event) } };
  Value.Assert(remoteEvidence, result);
  return result;
}

export function eventStreams(network: () => Network, changed: () => void) {
  const active = new Map<string, { controller: AbortController; events: RemoteEvent[] }>();
  const matches = new Map<string, ReturnType<typeof evidence>>();
  function clear(events: RemoteEvent[]) {
    for (const event of events) matches.delete(JSON.stringify(event));
  }
  async function subscribe(key: string, host: string, events: RemoteEvent[]) {
    const controller = new AbortController();
    active.set(key, { controller, events });
    const { signal } = controller;
    try {
      for await (const chunk of network().request(host, { kind: "runs", body: { events } }, signal)) {
        if (signal.aborted) return;
        const { index, value } = update.parse(JSON.parse(chunk));
        const event = events[index];
        if (!event) throw new Error("Unknown event index.");
        matches.set(JSON.stringify(event), evidence(event, value));
        changed();
      }
    } catch {
      /* Offline or incompatible: a new stream always starts with a fresh snapshot. */
    }
    if (signal.aborted) return;
    clear(events);
    changed();
    const retry = setTimeout(() => {
      active.delete(key);
      changed();
    }, 5000);
    signal.addEventListener("abort", () => clearTimeout(retry), { once: true });
  }
  function batches(events: RemoteEvent[]) {
    const net = network();
    const grouped = new Map(
      net.peers().map((peer) => [peer.id, { owned: peer.owner === net.self.owner, group: [] as RemoteEvent[] }]),
    );
    for (const event of new Map(events.map((e) => [JSON.stringify(e), e])).values()) {
      const target = grouped.get(origin(event));
      if (target && (target.owned || "agent_idle" in event)) target.group.push(event);
    }
    const result = new Map<string, RemoteEvent[]>();
    for (const { group } of grouped.values()) {
      for (let i = 0; i < group.length; i += batchSize) {
        const batch = group.slice(i, i + batchSize);
        result.set(JSON.stringify(batch), batch);
      }
    }
    return result;
  }
  function cancel(key: string) {
    const stream = active.get(key)!;
    active.delete(key);
    stream.controller.abort();
    clear(stream.events);
  }
  return {
    event: (event: RemoteEvent) => matches.get(JSON.stringify(event)),
    reconcile(events: RemoteEvent[]) {
      const wanted = batches(events);
      for (const key of active.keys()) if (!wanted.has(key)) cancel(key);
      for (const [key, batch] of wanted) if (!active.has(key)) void subscribe(key, origin(batch[0]!), batch);
    },
    close() {
      for (const key of active.keys()) cancel(key);
    },
  };
}
