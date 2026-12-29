import { addressedDelivery } from "./message-routing.ts";
import type { ToolResults, SelectGroup, SelectMatch, MatchedLeaf } from "./core/tool-results.d.ts";
import { requirePerson } from "./person-mail.ts";
import type { RunCompletion } from "./diagnostics.ts";
import type { DatabaseSync } from "node:sqlite";
import { hostPattern, standaloneRoutes } from "./peer-address.ts";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { claimRequestSchema, normalizeClaimRequest, type ClaimRequest } from "./core/claim-request.ts";
import { claimBlockers } from "./claims.ts";
import { findTaskCompletion } from "./task-completions.ts";
import type { Delivery, Store } from "./store.ts";
import {
  isRecordLeaf,
  taskResultLeaf,
  originFilter,
  type RemoteEvent,
  matchRecordLeaf,
  recordLeaves,
  recordSelectStore,
  validateRecordLeaf,
} from "./select-records.ts";
import { selectQueries } from "./select-queries.ts";
import { matchesTaskExecution } from "./task-execution.ts";

type SelectReason = ToolResults["select"]["reason"];

const strict = { additionalProperties: false };
const terminalState = Type.Enum(["exited", "cancelled", "timed_out", "failed", "interrupted"], { type: "string" });
const commandResult = Type.Object({
  id: Type.Integer(),
  state: terminalState,
  exit_code: Type.Union([Type.Integer(), Type.Null()]),
});
const finishOutcome = Type.Union([Type.Literal("success"), Type.Literal("failure"), Type.Literal("cancelled")]);
export const completionOutcome = Type.Enum(
  [...finishOutcome.anyOf.map((item) => item.const), "suspended", "interrupted"],
  {
    type: "string",
  },
);
const timeoutMs = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const receiptId = Type.String({
  pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
});
const leaves = [
  Type.Object(
    {
      message: Type.Object(
        {
          from: Type.Optional(Type.String()),
          task: Type.Optional(Type.Integer()),
          answers: Type.Optional(
            Type.Union([
              Type.Integer(),
              Type.String({
                pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
                description: "Network request UUID",
              }),
            ]),
          ),
        },
        strict,
      ),
    },
    strict,
  ),
  Type.Object(
    {
      command_exit: Type.Union([
        Type.Integer(),
        Type.Object(
          {
            id: commandResult.properties.id,
            state: Type.Optional(commandResult.properties.state),
            success: Type.Optional(Type.Boolean()),
            exit_code: Type.Optional(commandResult.properties.exit_code),
          },
          strict,
        ),
      ]),
    },
    strict,
  ),
  Type.Object(
    {
      delivery: Type.Object(
        {
          id: Type.Union([Type.Integer({ minimum: 1 }), receiptId]),
          status: Type.Optional(
            Type.Enum(["queued", "accepted", "refused", "expired", "cancelled"], { type: "string" }),
          ),
        },
        strict,
      ),
    },
    strict,
  ),
  Type.Object({ command_event: Type.Integer() }, strict),
  ...recordLeaves,
  Type.Object(
    {
      query: Type.Object(
        {
          sql: Type.String({ minLength: 1, maxLength: 16384 }),
          params: Type.Optional(Type.Array(Type.Union([Type.String(), Type.Number(), Type.Null()]), { maxItems: 256 })),
        },
        strict,
      ),
    },
    strict,
  ),
  Type.Object(
    {
      task_status: Type.Object(
        {
          task: Type.Integer(),
          status: Type.Enum(["draft", "ready", "blocked", "closed"], { type: "string" }),
        },
        strict,
      ),
    },
    strict,
  ),
  taskResultLeaf,
  Type.Object(
    {
      task_budget: Type.Object(
        {
          task: Type.Integer(),
          dimension: Type.Enum(["usd", "responses"], { type: "string" }),
          threshold: Type.Optional(Type.Number({ minimum: 0 })),
        },
        strict,
      ),
    },
    strict,
  ),
  Type.Object(
    {
      task_control: Type.Object(
        {
          task: Type.Integer(),
          state: Type.Enum(["idle", "running", "paused", "cancelled"], { type: "string" }),
        },
        strict,
      ),
    },
    strict,
  ),
  Type.Object({ lock_release: Type.String() }, strict),
  Type.Object({ lock_available: claimRequestSchema }, strict),
  Type.Object({ agent_idle: Type.String() }, strict),
  Type.Object(
    {
      run_completion: Type.Object(
        {
          agent: Type.String(),
          outcome: Type.Optional(completionOutcome),
          runId: Type.Optional(Type.String({ pattern: "^[1-9][0-9]*$" })),
          after: Type.Optional(Type.String({ pattern: "^(0|[1-9][0-9]*)$" })),
        },
        strict,
      ),
    },
    strict,
  ),
  Type.Object({ timeout_ms: timeoutMs }, strict),
] as const;
const peerLeaf = Type.Object(
  { peer: Type.Object({ host: Type.String({ pattern: hostPattern }), online: Type.Boolean() }, strict) },
  strict,
);
type Leaf = Static<(typeof leaves)[number]> | Static<typeof peerLeaf>;
export type RunFilter = Extract<Leaf, { run_completion: unknown }>["run_completion"];
interface SelectNetwork {
  self: string;
  scope: string;
  online: (host: string) => boolean | undefined;
  event: (event: RemoteEvent) => MatchedLeaf | undefined;
  completion: (filter: RunFilter) => RunCompletion | undefined;
}
type Event = (Leaf & { networkScope?: string }) | { any: Event[] } | { all: Event[] };
// Some provider adapters strip JSON Schema $defs, so use portable shallow group schemas and validate each
// nested event recursively before persisting. The same leaf schemas apply at every depth.
const MAX_DEPTH = 32;
const MAX_EVENTS = 1024;
const eventBounds = { minItems: 1, maxItems: MAX_EVENTS };
const groupItems = Type.Array(Type.Unknown(), {
  ...eventBounds,
  description: "Select events, recursively using the same event grammar.",
});
const groups = [Type.Object({ any: groupItems }, strict), Type.Object({ all: groupItems }, strict)] as const;
const eventSchema = Type.Union([...leaves, peerLeaf, ...groups]);
// Each event variant requires exactly one distinct key. Advertise those keys once;
// normalizeEvent still checks the original union at every depth. Keep a singleton
// union so pre-validation coercion won't drop null keys or case-fold nested enums.
const modelEvent = Type.Unsafe<Static<typeof eventSchema>>({
  type: "object",
  properties: Object.fromEntries(eventSchema.anyOf.flatMap(({ properties }) => Object.entries(properties))),
  ...strict,
  minProperties: 1,
  maxProperties: 1,
});
export const selectParameters = Type.Object(
  {
    events: Type.Optional(Type.Array(Type.Union([modelEvent]), eventBounds)),
    mode: Type.Optional(Type.Enum(["any", "all"], { type: "string", description: "Defaults to any." })),
    timeout_ms: Type.Optional(timeoutMs),
  },
  strict,
);

export const yieldParameters = Type.Object({ message: Type.Optional(Type.String()) });
export const finishParameters = Type.Object({
  ...yieldParameters.properties,
  to: Type.Optional(Type.Array(Type.String())),
  refs: Type.Optional(Type.Array(Type.String())),
  status: Type.Optional(Type.String()),
  outcome: Type.Optional(finishOutcome),
  result: Type.Optional(Type.Unknown()),
});

type SelectInput = { events?: unknown[]; mode?: "any" | "all"; timeout_ms?: number };
export interface Wait {
  trajectory_id: string;
  mode: "any" | "all";
  events: string;
  deadline_ms: number | null;
  armed_at: string;
  // In memory only. Never share a pre-arm witness, including across re-arms.
  afterRead?: number;
}

export const selectSchema = `
CREATE TABLE IF NOT EXISTS select_waits (
  trajectory_id TEXT PRIMARY KEY REFERENCES trajectories(id),
  mode TEXT NOT NULL CHECK (mode IN ('any','all')),
  events TEXT NOT NULL,
  deadline_ms INTEGER,
  armed_at TEXT NOT NULL
);
`;

// Project local targets, not predicates (which may contain arbitrary task data). An
// agent mentioned in an any/all tree is a dependency, not necessarily a blocker.
function waitTarget(event: Leaf, names: Map<string, string>, commands: Map<number, string>) {
  if ("agent_idle" in event) return names.get(event.agent_idle);
  if ("run_completion" in event) return names.get(event.run_completion.agent);
  if ("message" in event) return names.get(event.message.from ?? "");
  if ("command_event" in event) return commands.get(event.command_event);
  if ("command_exit" in event)
    return commands.get(typeof event.command_exit === "number" ? event.command_exit : event.command_exit.id);
  return undefined;
}

function selectSummaries(db: DatabaseSync, waits: Wait[], names: Map<string, string>, commands: Map<number, string>) {
  // Command owners and live lock blockers can change without touching the waiting row.
  const dynamic = new Set<string>();
  let locks = false;
  const summaries = new Map(
    waits.map((wait) => {
      const events = JSON.parse(wait.events) as Event[];
      const agents = new Set<string>();
      function collect(event: Event) {
        if ("any" in event) return event.any.forEach(collect);
        if ("all" in event) return event.all.forEach(collect);
        if ("lock_release" in event || "lock_available" in event) {
          locks = true;
          dynamic.add(wait.trajectory_id);
        } else if ("command_exit" in event || "command_event" in event) dynamic.add(wait.trajectory_id);
        const target = waitTarget(event, names, commands);
        if (target && target !== names.get(wait.trajectory_id)) agents.add(target);
      }
      events.forEach(collect);
      return [
        wait.trajectory_id,
        {
          mode: wait.mode,
          conditions: events.length,
          deadline_ms: wait.deadline_ms,
          armed_at: wait.armed_at,
          agents: Array.from(agents),
        },
      ] as const;
    }),
  );
  if (locks) {
    for (const row of db
      .prepare("SELECT DISTINCT trajectory_id,owner_id FROM claim_wait_blockers WHERE owner_id != trajectory_id")
      .all()) {
      const agents = summaries.get(String(row.trajectory_id))?.agents;
      const owner = names.get(String(row.owner_id));
      if (owner && agents && !agents.includes(owner)) agents.push(owner);
    }
  }
  return { summaries, dynamic };
}

type SelectDelivery = Pick<
  Delivery,
  "id" | "kind" | "command_id" | "task_id" | "answers" | "network_sender" | "network_answers" | "chat_owner"
> & {
  sender_id: string | null;
};

export function selectStore(db: DatabaseSync) {
  // Rechecked for each wait on every state change. Match stable sender IDs in one pass;
  // leave bodies, attachments and display names for the actual delivery boundary.
  const mail = db.prepare(`SELECT m.id,m.kind,m.command_id,m.task_id,m.answers,m.sender_id,
    i.sender AS network_sender,i.answers AS network_answers,chat.owner AS chat_owner
    FROM deliveries d JOIN messages m ON m.id=d.message_id LEFT JOIN network_attribution i ON i.message_id=m.id
    LEFT JOIN network_chat chat ON d.wake AND chat.message_id=m.id
    WHERE d.trajectory_id=? AND d.entry_id IS NULL AND ${addressedDelivery} ORDER BY m.id`);
  const waking = `SELECT message_id FROM deliveries WHERE trajectory_id=? AND entry_id IS NULL AND wake`;
  const hasWake = db.prepare(waking);
  const wakeIds = db.prepare(`${waking} ORDER BY message_id`);
  const selectWaits = () => db.prepare("SELECT * FROM select_waits ORDER BY armed_at").all() as unknown as Wait[];
  const queries = selectQueries(db);
  const armed = new Map<string, number>();
  return {
    selectQueries: queries,
    scriptSelects: new Map<Wait, (now: number) => number>(),
    selectLocalReceipt: (actor: string, id: number) =>
      !!db.prepare("SELECT 1 FROM messages WHERE id=? AND sender_id=? AND kind='message'").get(id, actor),
    selectNetwork: {} as { current?: SelectNetwork },
    armSelect(wait: Wait) {
      db.prepare(
        `INSERT INTO select_waits VALUES (?, ?, ?, ?, ?) ON CONFLICT(trajectory_id) DO UPDATE SET mode=excluded.mode, events=excluded.events, deadline_ms=excluded.deadline_ms, armed_at=excluded.armed_at`,
      ).run(wait.trajectory_id, wait.mode, wait.events, wait.deadline_ms, wait.armed_at);
      armed.set(wait.trajectory_id, queries.generation());
    },
    cancelSelect(id: string) {
      db.prepare("DELETE FROM select_waits WHERE trajectory_id=?").run(id);
      armed.delete(id);
    },
    selectWait(id: string) {
      const wait = db.prepare("SELECT * FROM select_waits WHERE trajectory_id=?").get(id) as Wait | undefined;
      if (wait) {
        // On restart or a rolled-back cancellation require a fresh snapshot.
        if (!armed.has(id)) armed.set(id, queries.generation());
        wait.afterRead = armed.get(id)!;
      }
      return wait;
    },
    pendingSelectResumes: () =>
      db
        .prepare(
          "SELECT DISTINCT d.trajectory_id FROM deliveries d JOIN messages m ON m.id=d.message_id WHERE d.entry_id IS NULL AND m.kind='note' AND m.body LIKE 'Select resumed:%'",
        )
        .all()
        .map((r) => String(r.trajectory_id)),
    selectWaits,
    selectSummaries: (waits: Wait[], names: Map<string, string>, commands: Map<number, string>) =>
      selectSummaries(db, waits, names, commands),
    selectCommand: (id: number) => db.prepare("SELECT id,state,exit_code FROM commands WHERE id=?").get(id),
    ...recordSelectStore(db),
    terminalCreditors: (id: string) =>
      db
        .prepare("SELECT creditor_id FROM debts WHERE debtor_id=? ORDER BY creditor_id")
        .all(id)
        .map((r) => String(r.creditor_id)),
    selectClaimBlockers: (request: ClaimRequest, actor: string, now: number) =>
      claimBlockers(db, request, actor, new Date(now).toISOString()),
    selectClaimHeld: (resource: string) =>
      Boolean(db.prepare("SELECT 1 FROM active_claims WHERE resource=?").get(resource)),
    selectDeliveries: (id: string) => mail.all(id) as unknown as SelectDelivery[],
    hasPendingWake: (id: string) => !!hasWake.get(id),
    pendingWakeIds: (id: string) => wakeIds.all(id).map((row) => Number(row.message_id)),
  };
}

function validateSelectCommand(store: Store, event: Leaf) {
  const command =
    "command_exit" in event ? event.command_exit : "command_event" in event ? event.command_event : undefined;
  const id = typeof command === "object" ? command.id : command;
  if (id !== undefined && !store.selectCommand(id)) throw new Error(`No command ${id}.`);
}

function validateSelectTask(store: Store, event: Leaf) {
  if ("task_status" in event) store.task(event.task_status.task);
  if ("task_budget" in event) {
    store.task(event.task_budget.task);
    if (event.task_budget.threshold !== undefined && !Number.isFinite(event.task_budget.threshold))
      throw new Error("Budget threshold must be finite.");
  }
  if ("task_control" in event) store.task(event.task_control.task);
  if ("task_result" in event) store.task(event.task_result.task);
}

function validateSelectReferences(store: Store, event: Leaf) {
  if ("lock_available" in event) {
    const request = normalizeClaimRequest(event.lock_available);
    if (request.task !== null) store.task(request.task);
  }
  validateSelectCommand(store, event);
  validateSelectTask(store, event);
  if (isRecordLeaf(event) && !("artifact_revision" in event)) validateRecordLeaf(store, event);
}

function remote(store: Store, agent: string) {
  return (
    !!store.selectNetwork.current && agent.includes("/") && !agent.startsWith(`${store.selectNetwork.current.self}/`)
  );
}

function scoped(store: Store, event: Leaf) {
  const network = store.selectNetwork.current;
  if (!network) throw new Error("Network select requires a configured peer.");
  return { ...event, networkScope: network.scope };
}

function normalizeCompletion(store: Store, event: Extract<Leaf, { run_completion: unknown }>): Leaf {
  const { agent, runId, after } = event.run_completion;
  if (runId !== undefined && after !== undefined) throw new Error("Use runId or after, not both.");
  if (remote(store, agent)) return scoped(store, event);
  return { run_completion: { ...event.run_completion, agent: store.requireTrajectory(agent, "history").id } };
}

function normalizeMessage(store: Store, event: Extract<Leaf, { message: unknown }>): Leaf {
  const { from } = event.message;
  if (!from || from === "human") return event;
  if (!store.selectNetwork.current && /^[\w-]+\/[\da-f-]{36}$/i.test(from) && !from.startsWith("local/")) return event;
  if (remote(store, from)) return scoped(store, event);
  if (from.startsWith("person:")) {
    requirePerson(store.people, from);
    return event;
  }
  return { message: { ...event.message, from: store.requireTrajectory(from).id } };
}

type DeliveryFilter = Extract<Leaf, { delivery: unknown }>["delivery"];
function disposition(store: Store, actor: string, id: DeliveryFilter["id"]) {
  if (typeof id === "number") return store.selectLocalReceipt(actor, id) ? "accepted" : undefined;
  const scope = store.selectNetwork.current?.scope;
  const receipt = scope ? store.network.delivery.receipt(scope, id) : undefined;
  return receipt?.actor === actor ? receipt.status : undefined;
}
function localHost(host: string) {
  if (standaloneRoutes().host(host) !== "local") throw new Error("Network select requires a configured peer.");
}
function canonicalRecord(store: Store, event: Leaf) {
  if ("observation" in event && event.observation.subject)
    event.observation.subject = store.canonicalReference(event.observation.subject);
  if ("link" in event) {
    if (event.link.from) event.link.from = store.canonicalReference(event.link.from);
    if (event.link.to) event.link.to = store.canonicalReference(event.link.to);
  }
  if ("task_result" in event && event.task_result.after !== undefined && event.task_result.completionId !== undefined)
    throw new Error("Use completionId or after, not both.");
  if ("artifact_revision" in event) validateRecordLeaf(store, event);
}
function normalizeOrigin(store: Store, event: Leaf) {
  canonicalRecord(store, event);
  if ("peer" in event) {
    if (store.selectNetwork.current) return scoped(store, event);
    localHost(event.peer.host);
    return { peer: { ...event.peer, host: "local" }, networkScope: "standalone" };
  }
  const filter = originFilter(event);
  if (filter?.host) {
    if (store.selectNetwork.current) return scoped(store, event);
    localHost(filter.host);
  }
  validateSelectReferences(store, event);
  return event;
}
function normalizeReceipt(store: Store, actor: string, event: Extract<Leaf, { delivery: unknown }>) {
  if (!disposition(store, actor, event.delivery.id)) throw new Error("No such delivery.");
  return typeof event.delivery.id === "number" ? event : scoped(store, event);
}
// Pin names before persisting, so a retired name cannot be captured by a new agent.
function normalizeLeaf(store: Store, event: Leaf, now: number, actor: string): Leaf {
  if ("delivery" in event) return normalizeReceipt(store, actor, event);
  if ("timeout_ms" in event) selectDeadline(event.timeout_ms, now);
  if ("run_completion" in event) return normalizeCompletion(store, event);
  if ("message" in event) return normalizeMessage(store, event);
  if ("agent_idle" in event)
    return remote(store, event.agent_idle)
      ? scoped(store, event)
      : { agent_idle: store.requireTrajectory(event.agent_idle).id };
  return normalizeOrigin(store, event);
}

interface NormalizeContext {
  store: Store;
  now: number;
  count: number;
  queries: number;
  actor: string;
  visit?: (leaf: Leaf) => void;
}

function normalizeGroup(context: NormalizeContext, children: unknown[], depth: number): Event[] {
  if (!children.length) throw new Error("Select groups must not be empty.");
  return children.map((child) => normalizeEvent(context, child, depth));
}

function normalizeEvent(context: NormalizeContext, event: unknown, depth: number): Event {
  if (depth > MAX_DEPTH || ++context.count > MAX_EVENTS)
    throw new Error(`Select allows at most ${MAX_DEPTH} levels and ${MAX_EVENTS} event nodes.`);
  if (!Value.Check(eventSchema, event))
    throw new Error("Invalid select event: expected exactly one supported event type and its fields.");
  if ("any" in event) return { any: normalizeGroup(context, event.any, depth + 1) };
  if ("all" in event) return { all: normalizeGroup(context, event.all, depth + 1) };
  if ("query" in event) {
    if (++context.queries > 8) throw new Error("Select allows at most 8 queries.");
    if (Buffer.byteLength(JSON.stringify(event.query)) > 16384) throw new Error("Query exceeds 16384 bytes.");
  }
  if (context.visit) {
    context.visit(event);
    return event;
  }
  return normalizeLeaf(context.store, event, context.now, context.actor);
}

// Address lookups may need a network round trip. Validate and bound the whole
// tree before starting I/O; normal arm-time checks still run after it settles.
export function visitSelect(store: Store, input: SelectInput, visit: (leaf: Leaf) => void) {
  const group = input.events;
  if (!group) return input;
  const events = normalizeGroup(
    { store, now: Date.now(), count: 0, queries: 0, actor: "", visit },
    structuredClone(group),
    1,
  );
  return { ...input, events };
}

function watchedEvent(event: Event): RemoteEvent | undefined {
  if ("agent_idle" in event) return { agent_idle: event.agent_idle };
  if ("task_result" in event) return { task_result: event.task_result };
  if ("observation" in event) return { observation: event.observation };
  if ("link" in event) return { link: event.link };
  if ("artifact_revision" in event) return { artifact_revision: event.artifact_revision };
  return undefined;
}
export function activeRemoteFilters(store: Store, scope: string) {
  const events: RemoteEvent[] = [];
  const filters: RunFilter[] = [];
  function collect(event: Event) {
    if ("any" in event) event.any.forEach(collect);
    else if ("all" in event) event.all.forEach(collect);
    else if (event.networkScope === scope) {
      if ("run_completion" in event) filters.push(event.run_completion);
      const watched = watchedEvent(event);
      if (watched) events.push(watched);
    }
  }
  for (const wait of [...store.selectWaits(), ...store.scriptSelects.keys()])
    (JSON.parse(wait.events) as Event[]).forEach(collect);
  return { filters, events };
}

function selectDeadline(timeout: number | undefined, now: number) {
  if (timeout === undefined) return null;
  const deadline = now + timeout;
  if (!Number.isSafeInteger(deadline)) throw new Error("Timeout is too large.");
  return deadline;
}

// A pass is not a matching event. Retire waits that can no longer succeed, including their
// fallback deadline, but never weaken an all-group or drop an independent alternative.
function impossibleAfterDismissal(store: Store, mode: Wait["mode"], events: Event[]): boolean {
  function impossible(event: Event): boolean {
    if ("any" in event) return impossibleAfterDismissal(store, "any", event.any);
    if ("all" in event) return impossibleAfterDismissal(store, "all", event.all);
    if ("elicitation" in event) return !!store.selectDecision(event.elicitation.id).dismissed;
    if ("consultation" in event) return !!store.consultations.get(event.consultation.id).dismissed;
    return false;
  }
  return events.length > 0 && (mode === "all" ? events.some(impossible) : events.every(impossible));
}

export function clearDismissedWaits(store: Store) {
  for (const wait of store.selectWaits()) {
    if (impossibleAfterDismissal(store, wait.mode, JSON.parse(wait.events))) store.cancelSelect(wait.trajectory_id);
  }
}

function buildSelect(store: Store, id: string, input: SelectInput, now: number) {
  const group = input.events;
  if (!group && (input.mode || input.timeout_ms === undefined))
    throw new Error("Use events with optional mode, or timeout_ms alone.");
  const context = { store, now, count: 0, queries: 0, actor: id };
  const events = group ? normalizeGroup(context, structuredClone(group), 1) : [];
  const mode = input.mode ?? "any";
  const deadline = selectDeadline(input.timeout_ms, now);
  return {
    trajectory_id: id,
    mode,
    events: JSON.stringify(events),
    queries: context.queries,
    afterRead: store.selectQueries.generation(),
    deadline_ms: deadline,
    armed_at: new Date(now).toISOString(),
  };
}
function dismissed(store: Store, wait: Wait) {
  return impossibleAfterDismissal(store, wait.mode, JSON.parse(wait.events));
}
export function armSelect(store: Store, id: string, input: SelectInput, now = Date.now()) {
  const wait = buildSelect(store, id, input, now);
  // The human can dismiss while the agent is still writing its select call.
  if (dismissed(store, wait)) return false;
  store.armSelect(wait);
  return true;
}

// HTTP waits share matching, timers and network subscriptions, never the durable
// slot or handoff of a model. A disconnect releases just this subscription.
export async function scriptSelect(
  store: Store,
  id: string,
  input: SelectInput,
  changed: () => void,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const wait = buildSelect(store, id, input, Date.now());
  const { promise, resolve, reject } = Promise.withResolvers<SelectReason>();
  const abort = () => reject(signal.reason);
  const evaluate = (now: number) =>
    dismissed(store, wait) ? { dismissed: true as const } : selectReason(store, wait, now);
  function check(now: number) {
    try {
      const reason = wait.queries ? store.transaction(() => evaluate(now)) : evaluate(now);
      if (reason === undefined) return nextSelectDeadline(wait, now);
      resolve(reason);
    } catch (error) {
      reject(error);
    }
    return Infinity;
  }
  store.scriptSelects.set(wait, check);
  signal.addEventListener("abort", abort, { once: true });
  try {
    check(Date.now());
    changed();
    const reason = await promise;
    return { text: JSON.stringify(reason), reason };
  } finally {
    store.scriptSelects.delete(wait);
    signal.removeEventListener("abort", abort);
    changed();
  }
}

function matchesSender(m: SelectDelivery, from: string | undefined) {
  if (m.network_sender) return from === undefined || from === m.network_sender;
  return (
    m.kind === "message" && (from === undefined || (from === "human" ? m.sender_id === null : m.sender_id === from))
  );
}

function matchMessage(event: Extract<Event, { message: unknown }>, messages: SelectDelivery[]) {
  const { from, task, answers } = event.message;
  const m = messages.find(
    (m) =>
      matchesSender(m, from) &&
      (task === undefined || m.task_id === task) &&
      (answers === undefined || (typeof answers === "string" ? m.network_answers : m.answers) === answers),
  );
  return m ? { message: m.id } : undefined;
}

function terminalCommand(store: Store, id: number) {
  const command = store.selectCommand(id);
  return Value.Check(commandResult, command) ? command : undefined;
}

function matchCommandExit(store: Store, filter: Extract<Leaf, { command_exit: unknown }>["command_exit"]) {
  const { id, state, exit_code, success } = typeof filter === "number" ? { id: filter } : filter;
  const command = terminalCommand(store, id);
  if (!command) return undefined;
  if (state !== undefined && command.state !== state) return undefined;
  if (exit_code !== undefined && command.exit_code !== exit_code) return undefined;
  if (success !== undefined && success !== (command.state === "exited" && command.exit_code === 0)) return undefined;
  return { command_exit: command };
}

function matchCompletion(store: Store, event: Extract<Leaf, { run_completion: unknown }>) {
  const filter = event.run_completion;
  const record = filter.agent.includes("/")
    ? store.selectNetwork.current?.completion(filter)
    : store.runCompletions(filter.agent, 1, filter)[0];
  return record ? { run_completion: record } : undefined;
}

type MailOrCommand = Extract<Leaf, { message: unknown } | { command_exit: unknown } | { command_event: unknown }>;

function matchMailOrCommand(store: Store, event: MailOrCommand, messages: SelectDelivery[]) {
  if ("message" in event) return matchMessage(event, messages);
  if ("command_exit" in event) return matchCommandExit(store, event.command_exit);
  const m = messages.find((m) => m.kind === "watcher" && m.command_id === event.command_event);
  return m ? { command_event: m.id } : undefined;
}

type SharedLeaf = Exclude<Leaf, { query: unknown } | MailOrCommand | { timeout_ms: number } | { delivery: unknown }>;
type AgentOrClaim = Extract<
  SharedLeaf,
  { agent_idle: unknown } | { run_completion: unknown } | { lock_release: unknown } | { lock_available: unknown }
>;

function isAgentOrClaim(event: SharedLeaf): event is AgentOrClaim {
  return "agent_idle" in event || "run_completion" in event || "lock_release" in event || "lock_available" in event;
}

function matchAgentOrClaim(store: Store, actor: string, now: number, event: AgentOrClaim) {
  if ("lock_available" in event)
    return store.selectClaimBlockers(normalizeClaimRequest(event.lock_available), actor, now).length === 0
      ? event
      : undefined;
  if ("lock_release" in event) return !store.selectClaimHeld(event.lock_release) ? event : undefined;
  if ("run_completion" in event) return matchCompletion(store, event);
  const agent = store.trajectoryById(event.agent_idle);
  return agent?.state === "idle" ? { agent_idle: agent.name } : undefined;
}

function matchTaskOrRecord(store: Store, event: Exclude<SharedLeaf, AgentOrClaim | { peer: unknown }>) {
  if ("task_budget" in event) {
    const { task, dimension, threshold } = event.task_budget;
    return store.accounting.budgetReached(task, dimension, threshold) ? event : undefined;
  }
  if ("task_control" in event)
    return matchesTaskExecution(store, event.task_control.task, event.task_control.state) ? event : undefined;
  if (isRecordLeaf(event)) return matchRecordLeaf(store, event);
  if ("task_result" in event) {
    const record = findTaskCompletion(store.taskCompletions(event.task_result.task), event.task_result);
    return record ? { task_result: record } : undefined;
  }
  return store.task(event.task_status.task).status === event.task_status.status ? event : undefined;
}

function matchSharedState(store: Store, actor: string, now: number, event: SharedLeaf) {
  if ("peer" in event)
    return store.selectNetwork.current?.online(event.peer.host) === event.peer.online
      ? { peer: event.peer }
      : undefined;
  return isAgentOrClaim(event) ? matchAgentOrClaim(store, actor, now, event) : matchTaskOrRecord(store, event);
}

interface MatchContext {
  afterRead: number | undefined;
  keep: (() => void)[];
  path: number[];
  error?: Extract<SelectReason, { query_error: unknown }>;
  store: Store;
  messages: SelectDelivery[];
  elapsed: number;
  actor: string;
  now: number;
}

function standaloneReason(event: Event) {
  return "peer" in event && event.peer.online ? { peer: event.peer } : undefined;
}
function matchEvent(context: MatchContext, event: Event): SelectMatch["event"] | undefined {
  if ("networkScope" in event) {
    const net = context.store.selectNetwork.current;
    if (!net && event.networkScope === "standalone") return standaloneReason(event);
    if (!net || event.networkScope !== net.scope) return undefined;
    const watched = watchedEvent(event);
    if (watched) return net.event(watched);
  }
  return matchLocalEvent(context, event);
}

function matchDelivery(store: Store, actor: string, { id, status }: DeliveryFilter) {
  const current = disposition(store, actor, id);
  if (!current || (status === undefined ? current === "queued" : current !== status)) return undefined;
  return { delivery: { id, status: current } };
}
function matchQuery(context: MatchContext, event: Extract<Leaf, { query: unknown }>) {
  const result = context.store.selectQueries.check(event.query, context.keep, context.afterRead);
  if (!result) return;
  if ("error" in result) {
    context.error ??= { query_error: { path: context.path.slice(), message: result.error } };
    return;
  }
  return { query: result };
}
function matchLocalEvent(context: MatchContext, event: Event): SelectMatch["event"] | undefined {
  const { store, messages, elapsed } = context;
  if ("any" in event) return matchGroup(context, "any", event.any);
  if ("all" in event) return matchGroup(context, "all", event.all);
  if ("query" in event) return matchQuery(context, event);
  if ("delivery" in event) return matchDelivery(store, context.actor, event.delivery);
  if ("timeout_ms" in event) return elapsed >= event.timeout_ms ? event : undefined;
  return "message" in event || "command_exit" in event || "command_event" in event
    ? matchMailOrCommand(store, event, messages)
    : matchSharedState(store, context.actor, context.now, event);
}

function matchGroup(context: MatchContext, mode: Wait["mode"], events: Event[]): SelectGroup | undefined {
  const matches: SelectMatch[] = [];
  for (const [index, event] of events.entries()) {
    context.path.push(index);
    const match = matchEvent(context, event);
    context.path.pop();
    if (match !== undefined) matches.push({ index, event: match });
  }
  if (!matches.length || (mode === "all" && matches.length !== events.length)) return undefined;
  return mode === "all" ? { all: matches } : { any: matches };
}

function standaloneQuery(wait: Wait, events: Event[]) {
  return wait.mode === "any" && events.length === 1 && "query" in events[0]! ? wait.afterRead : undefined;
}

// Predicates are level-triggered against durable state. Message leaves include quiet direct mail but
// not passive channel copies. The owner consumes all pending messages at the first inference after the wait resolves, as in legacy turns.
function selectReason(store: Store, wait: Wait, now = Date.now()): SelectReason | undefined {
  const messages = store.selectDeliveries(wait.trajectory_id);
  const human = messages.find(
    (m) => (m.kind === "message" && m.sender_id === null) || m.network_sender?.startsWith("person:"),
  );
  if (human) return { human_interrupt: human.id };
  const chat = messages.find((m) => m.chat_owner);
  if (chat) return { chat_interrupt: chat.id };
  const events = JSON.parse(wait.events) as Event[];
  const context: MatchContext = {
    afterRead: standaloneQuery(wait, events),
    path: [],
    keep: [],
    store,
    messages,
    elapsed: now - Date.parse(wait.armed_at),
    actor: wait.trajectory_id,
    now,
  };
  const match = matchGroup(context, wait.mode, events);
  if (context.error) return context.error;
  if (match !== undefined) return match;
  if (wait.deadline_ms !== null && now >= wait.deadline_ms) return { timeout: true };
  for (const subscribe of context.keep) subscribe();
  return undefined;
}

// The host schedules only the next not-yet-elapsed timer leaf (or root timeout). An elapsed leaf stays true until
// resolution; scheduling it again would spin when it belongs to an all group with still-false siblings.
export function nextSelectDeadline(wait: Wait, now = Date.now()) {
  const armed = Date.parse(wait.armed_at);
  function next(event: Event): number {
    if ("any" in event) return Math.min(...event.any.map(next));
    if ("all" in event) return Math.min(...event.all.map(next));
    if ("timeout_ms" in event && armed + event.timeout_ms > now) return armed + event.timeout_ms;
    return Infinity;
  }
  return Math.min(wait.deadline_ms ?? Infinity, ...(JSON.parse(wait.events) as Event[]).map(next));
}

export function resolveSelect(store: Store, id: string, now = Date.now()): boolean {
  return store.transaction(() => {
    const wait = store.selectWait(id);
    if (!wait) return false;
    const reason = selectReason(store, wait, now);
    if (reason === undefined) return false;
    store.cancelSelect(id);
    store.addFact(id, `Select resumed: ${JSON.stringify(reason)}`, { wake: true });
    return true;
  });
}
