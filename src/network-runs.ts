import { serveEvents } from "./select-stream.ts";
import { z } from "zod";
import type { Peer } from "./core/network.ts";
import type { RunCompletion } from "./diagnostics.ts";
import type { Network } from "./network-transport.ts";
import type { RunFilter } from "./select.ts";
import type { Store } from "./store.ts";

const cursor = z.string().regex(/^(0|[1-9][0-9]*)$/);
const outcome = z.enum(["success", "failure", "cancelled", "suspended", "interrupted"]);
const watch = z.strictObject({
  agent: z.uuid(),
  outcome: outcome.optional(),
  after: cursor.optional(),
  runId: cursor.optional(),
});
const request = z.union([
  z.strictObject({ agent: z.string().min(1).max(1024) }),
  z.strictObject({ watch: z.array(watch).min(1).max(1024) }),
]);
const completion = z.object({
  id: cursor,
  runId: cursor,
  trajectoryId: z.uuid(),
  sessionId: z.uuid(),
  agent: z.string(),
  outcome,
  result: z.unknown(),
  detail: z.string().nullable(),
  atEntry: z.int().nullable(),
  startedAt: z.string(),
  endedAt: z.string(),
  completedAt: z.string(),
  status: z.string().optional(),
  message: z.string().optional(),
  refs: z.array(z.string()).optional(),
});
const history = z.object({ id: z.uuid(), cursor, completions: z.array(completion) });
const response = z.array(z.object({ index: z.int().nonnegative(), record: completion })).min(1);
const maxSize = 16 * 1024 * 1024;

// Long-poll the origin's durable records, not its notion of "running". The
// query and listener registration are synchronous; a completion cannot slip
// between them. Every new stream (including reconnect) runs the query first.
function firstMatches(store: Store, filters: z.infer<typeof watch>[]) {
  const matches = [];
  let size = 0;
  for (const [index, filter] of filters.entries()) {
    const record = store.runCompletions(filter.agent, 1, filter)[0];
    if (!record) continue;
    matches.push({ index, record });
    size += JSON.stringify(record).length;
    if (size >= maxSize / 2) break;
  }
  return matches;
}

export function runServer(store: Store, self: Peer, scope: string) {
  const listeners = new Set<() => void>();
  async function poll(filters: z.infer<typeof watch>[], signal: AbortSignal) {
    for (;;) {
      signal.throwIfAborted();
      const matches = firstMatches(store, filters);
      if (matches.length) return matches;
      const { promise, resolve } = Promise.withResolvers<void>();
      const notify = () => resolve();
      listeners.add(notify);
      signal.addEventListener("abort", notify, { once: true });
      await promise;
      listeners.delete(notify);
      signal.removeEventListener("abort", notify);
    }
  }
  function receive(from: Peer, body: unknown, signal: AbortSignal) {
    return body && typeof body === "object" && "events" in body
      ? serveEvents(store, self, scope, from, body, signal, listeners)
      : historyResponse(from, body, signal);
  }
  async function* historyResponse(from: Peer, body: unknown, signal: AbortSignal) {
    if (self.owner !== from.owner) throw new Error("Only your own machines can read runs.");
    const query = request.safeParse(body).data;
    if (!query) throw new Error("Invalid run query.");
    let result;
    if ("watch" in query) result = await poll(query.watch, signal);
    else {
      const t = store.record(`${self.id}/${query.agent}`);
      if (!t || t.id === "workspace") throw new Error("Unknown agent on that machine.");
      result = { id: t.id, cursor: store.coordination.runCursor(t.id), completions: store.runCompletions(t.id) };
    }
    const text = JSON.stringify(result);
    if (text.length > maxSize) throw new Error("Run history too large.");
    for (let i = 0; i < text.length; i += 262144) yield text.slice(i, i + 262144);
  }
  return {
    receive,
    changed() {
      for (const notify of listeners) notify();
    },
  };
}

async function query(net: Network, host: string, body: unknown, signal: AbortSignal): Promise<unknown> {
  const peer = net.peers().find((p) => p.id === host);
  if (!peer) throw new Error(`Network peer ${host} is offline.`);
  if (peer.owner !== net.self.owner) throw new Error("Only your own machines can read runs.");
  let text = "";
  for await (const chunk of net.request(host, { kind: "runs", body }, signal)) {
    text += chunk;
    if (text.length > maxSize) throw new Error("Run history too large.");
  }
  return JSON.parse(text);
}

export async function remoteRuns(net: Network, host: string, agent: string, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(15000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const data = history.parse(await query(net, host, { agent }, stop));
  const address = `${host}/${data.id}`;
  const completions = data.completions.map((row) => ({ ...row, agent: address }));
  return { address, cursor: data.cursor, completions };
}

export async function watchRuns(net: Network, host: string, filters: RunFilter[], signal: AbortSignal) {
  const watch = filters.map((f) => ({ ...f, agent: f.agent.slice(host.length + 1) }));
  const matches = response.parse(await query(net, host, { watch }, signal));
  return matches.map(({ index, record }) => {
    const filter = watch[index];
    if (
      !filter ||
      record.trajectoryId !== filter.agent ||
      record.runId !== record.id ||
      (filter.after && BigInt(record.id) <= BigInt(filter.after)) ||
      (filter.runId && filter.runId !== record.id) ||
      (filter.outcome && filter.outcome !== record.outcome)
    )
      throw new Error("Mismatched completion.");
    return {
      key: JSON.stringify(filters[index]),
      record: { ...record, agent: `${host}/${record.trajectoryId}` } as RunCompletion,
    };
  });
}
