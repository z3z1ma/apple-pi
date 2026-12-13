import { requirePerson } from "./person-mail.ts";
import type { RunCompletion } from "./diagnostics.ts";
import type { DatabaseSync } from "node:sqlite";
import { hostPattern } from "./peer-address.ts";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { claimRequestSchema, normalizeClaimRequest, type ClaimRequest } from "./core/claim-request.ts";
import { claimBlockers } from "./claims.ts";
import { taskCompletionFilter, type TaskCompletionFilter } from "./core/task-outcome.ts";
import { findTaskCompletion } from "./task-completions.ts";
import type { Delivery, Store } from "./store.ts";
import {
  isRecordLeaf,
  matchRecordLeaf,
  recordLeaves,
  recordSelectStore,
  validateRecordLeaf,
} from "./select-records.ts";
import { matchesTaskExecution } from "./task-execution.ts";

const strict = { additionalProperties: false };
const terminalState = Type.Enum(["exited", "cancelled", "timed_out", "failed", "interrupted"], { type: "string" });
const finishOutcome = Type.Union([Type.Literal("success"), Type.Literal("failure"), Type.Literal("cancelled")]);
const completionOutcome = Type.Enum([...finishOutcome.anyOf.map((item) => item.const), "suspended", "interrupted"], {
  type: "string",
});
const timeoutMs = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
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
            id: Type.Integer(),
            state: Type.Optional(terminalState),
            success: Type.Optional(Type.Boolean()),
            exit_code: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
          },
          strict,
        ),
      ]),
    },
    strict,
  ),
  Type.Object({ command_event: Type.Integer() }, strict),
  ...recordLeaves,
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
  Type.Object({ task_result: taskCompletionFilter }, strict),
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
  completion: (filter: RunFilter) => RunCompletion | undefined;
}
type Event = (Leaf & { networkScope?: string }) | { any: Event[] } | { all: Event[] };
// Some provider adapters strip JSON Schema $defs, so use portable shallow group schemas and validate each
// nested event recursively before persisting. The same leaf schemas apply at every depth.
const MAX_DEPTH = 32;
const MAX_EVENTS = 1024;
const groupItems = Type.Array(Type.Unknown(), {
  minItems: 1,
  maxItems: MAX_EVENTS,
  description: "Select events, recursively using the same event grammar.",
});
const groups = [Type.Object({ any: groupItems }, strict), Type.Object({ all: groupItems }, strict)] as const;
const eventSchema = Type.Union([...leaves, peerLeaf, ...groups]);
function parameters(schema: typeof eventSchema | ReturnType<typeof standaloneEvents>) {
  const events = Type.Array(schema, { minItems: 1, maxItems: MAX_EVENTS });
  return Type.Object(
    { any: Type.Optional(events), all: Type.Optional(events), timeout_ms: Type.Optional(timeoutMs) },
    strict,
  );
}
function standaloneEvents() {
  return Type.Union([...leaves, ...groups]);
}
export const selectParameters = parameters(standaloneEvents());
export const networkSelectParameters = parameters(eventSchema);
export const yieldParameters = Type.Object({ message: Type.Optional(Type.String()) });
export const finishParameters = Type.Object({
  ...yieldParameters.properties,
  to: Type.Optional(Type.Array(Type.String())),
  refs: Type.Optional(Type.Array(Type.String())),
  status: Type.Optional(Type.String()),
  outcome: Type.Optional(finishOutcome),
  result: Type.Optional(Type.Unknown()),
});

// Waits from earlier versions retain their exact predicate spelling. New waits normalize aliases
// before arming; matching old durable waits converts only at evaluation, not on disk.
const predicateAliases: Readonly<Record<string, string>> = {
  agent_completion: "run_completion",
  task_completion: "task_result",
  task_execution: "task_control",
  task_state: "state",
  claim_release: "lock_release",
  claim_available: "lock_available",
};

function aliasKey(event: unknown): string | undefined {
  if (event === null || typeof event !== "object" || Array.isArray(event)) return undefined;
  const keys = Object.keys(event);
  return keys.length === 1 && Object.hasOwn(predicateAliases, keys[0]!) ? keys[0] : undefined;
}
function canonicalPredicate(event: unknown): unknown {
  const key = aliasKey(event);
  return key === undefined ? event : { [predicateAliases[key]!]: (event as Record<string, unknown>)[key] };
}

// Provider schemas are shallow. Prepare top-level leaves before model/API validation; nested
// aliases are normalized during recursive validation (under its existing depth and node limits).
export function prepareSelectArguments(input: unknown): unknown {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return input;
  const params = input as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [
      key,
      key === "any" || key === "all"
        ? Array.isArray(value)
          ? value.map(canonicalPredicate)
          : canonicalPredicate(value)
        : value,
    ]),
  );
}

type SelectInput = { any?: unknown[]; all?: unknown[]; timeout_ms?: number };
interface Wait {
  trajectory_id: string;
  mode: "any" | "all";
  events: string;
  deadline_ms: number | null;
  armed_at: string;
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

export function selectStore(db: DatabaseSync) {
  return {
    selectNetwork: {} as { current?: SelectNetwork },
    armSelect(id: string, mode: Wait["mode"], events: Event[], deadline: number | null, now: number) {
      db.prepare(
        `INSERT INTO select_waits VALUES (?, ?, ?, ?, ?) ON CONFLICT(trajectory_id) DO UPDATE SET mode=excluded.mode, events=excluded.events, deadline_ms=excluded.deadline_ms, armed_at=excluded.armed_at`,
      ).run(id, mode, JSON.stringify(events), deadline, new Date(now).toISOString());
    },
    cancelSelect: (id: string) => db.prepare("DELETE FROM select_waits WHERE trajectory_id=?").run(id),
    selectWait: (id: string) =>
      db.prepare("SELECT * FROM select_waits WHERE trajectory_id=?").get(id) as Wait | undefined,
    pendingSelectResumes: () =>
      db
        .prepare(
          "SELECT DISTINCT d.trajectory_id FROM deliveries d JOIN messages m ON m.id=d.message_id WHERE d.entry_id IS NULL AND m.kind='note' AND m.body LIKE 'Select resumed:%'",
        )
        .all()
        .map((r) => String(r.trajectory_id)),
    selectWaits: () => db.prepare("SELECT * FROM select_waits ORDER BY armed_at").all() as unknown as Wait[],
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
    selectMessageSource: (id: number) =>
      db
        .prepare(
          "SELECT coalesce(sender_id,'person:' || person_id) AS source FROM messages LEFT JOIN message_people ON message_id=id WHERE id=?",
        )
        .get(id)?.source,
  };
}

function validateTaskCompletion(store: Store, { task, after, completionId }: TaskCompletionFilter) {
  store.task(task);
  if (after !== undefined && completionId !== undefined) throw new Error("Use completionId or after, not both.");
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
  if ("task_result" in event) validateTaskCompletion(store, event.task_result);
}

function validateSelectReferences(store: Store, event: Leaf) {
  if ("lock_available" in event) {
    const request = normalizeClaimRequest(event.lock_available);
    if (request.task !== null) store.task(request.task);
  }
  validateSelectCommand(store, event);
  validateSelectTask(store, event);
  if (isRecordLeaf(event)) validateRecordLeaf(store, event);
}

function remote(store: Store, agent: string) {
  return agent.includes("/") && !agent.startsWith(`${store.selectNetwork.current?.self}/`);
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
  return { run_completion: { ...event.run_completion, agent: store.requireTrajectory(agent).id } };
}

function normalizeMessage(store: Store, event: Extract<Leaf, { message: unknown }>): Leaf {
  const { from } = event.message;
  if (!from || from === "human") return event;
  if (remote(store, from) && /^[\w-]+\/[\w-]+$/.test(from))
    return store.selectNetwork.current ? scoped(store, event) : event;
  if (from.startsWith("person:")) {
    requirePerson(store.people, from);
    return event;
  }
  return { message: { ...event.message, from: store.requireTrajectory(from).id } };
}

// Resolve names to immutable IDs before persisting the predicate, so a retired name cannot be captured by a new agent.
function normalizeLeaf(store: Store, event: Leaf, now: number): Leaf {
  if ("timeout_ms" in event) selectDeadline(event.timeout_ms, now);
  if ("run_completion" in event) return normalizeCompletion(store, event);
  if ("message" in event) return normalizeMessage(store, event);
  if ("agent_idle" in event) return { agent_idle: store.requireTrajectory(event.agent_idle).id };
  if ("peer" in event) return scoped(store, event);
  validateSelectReferences(store, event);
  return event;
}

interface NormalizeContext {
  store: Store;
  now: number;
  count: number;
  visit?: (leaf: Leaf) => void;
}

function normalizeGroup(context: NormalizeContext, children: unknown[], depth: number): Event[] {
  if (!children.length) throw new Error("Select groups must not be empty.");
  return children.map((child) => normalizeEvent(context, child, depth));
}

function normalizeEvent(context: NormalizeContext, event: unknown, depth: number): Event {
  if (depth > MAX_DEPTH || ++context.count > MAX_EVENTS)
    throw new Error(`Select allows at most ${MAX_DEPTH} levels and ${MAX_EVENTS} event nodes.`);
  event = canonicalPredicate(event);
  if (!Value.Check(eventSchema, event))
    throw new Error("Invalid select event: expected exactly one supported event type and its fields.");
  if ("any" in event) return { any: normalizeGroup(context, event.any, depth + 1) };
  if ("all" in event) return { all: normalizeGroup(context, event.all, depth + 1) };
  if (context.visit) {
    context.visit(event);
    return event;
  }
  return normalizeLeaf(context.store, event, context.now);
}

// Address lookups may need a network round trip. Validate and bound the whole
// tree before starting I/O; normal arm-time checks still run after it settles.
export function visitSelect(store: Store, input: SelectInput, visit: (leaf: Leaf) => void) {
  const group = input.any ?? input.all;
  if (!group) return input;
  const events = normalizeGroup({ store, now: Date.now(), count: 0, visit }, structuredClone(group), 1);
  return input.any ? { ...input, any: events } : { ...input, all: events };
}

export function activeRunFilters(store: Store, scope: string) {
  const filters: RunFilter[] = [];
  function collect(event: Event) {
    if ("any" in event) event.any.forEach(collect);
    else if ("all" in event) event.all.forEach(collect);
    else if ("run_completion" in event && event.networkScope === scope) filters.push(event.run_completion);
  }
  for (const wait of store.selectWaits()) (JSON.parse(wait.events) as Event[]).forEach(collect);
  return filters;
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
    if ("human_answer" in event) return store.requestDismissed(event.human_answer.request);
    if ("message" in event && typeof event.message.answers === "number")
      return store.requestDismissed(event.message.answers);
    if ("elicitation" in event) return !!store.elicitations.get(event.elicitation.id).dismissed;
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

export function armSelect(store: Store, id: string, input: SelectInput, now = Date.now()) {
  const group = input.any ?? input.all;
  if ((input.any && input.all) || (!group && input.timeout_ms === undefined))
    throw new Error("Use exactly one of any/all, or timeout_ms alone.");
  const events = group ? normalizeGroup({ store, now, count: 0 }, group, 1) : [];
  const mode = input.all ? "all" : "any";
  const deadline = selectDeadline(input.timeout_ms, now);
  // The human can dismiss while the agent is still writing its select call.
  if (impossibleAfterDismissal(store, mode, events)) return false;
  store.armSelect(id, mode, events, deadline, now);
  return true;
}

function matchesSender(store: Store, m: Delivery, from: string | undefined) {
  if (m.network_sender) return from === undefined || from === m.network_sender;
  return (
    m.kind === "message" &&
    (from === undefined || (from === "human" ? m.sender === null : store.selectMessageSource(m.id) === from))
  );
}

function matchMessage(store: Store, event: Extract<Event, { message: unknown }>, messages: Delivery[]) {
  const { from, task, answers } = event.message;
  const m = messages.find(
    (m) =>
      matchesSender(store, m, from) &&
      (task === undefined || m.task_id === task) &&
      (answers === undefined || (typeof answers === "string" ? m.network_answers : m.answers) === answers),
  );
  return m ? { message: m.id } : undefined;
}

function terminalCommand(store: Store, id: number) {
  const command = store.selectCommand(id);
  return command && command.state !== "queued" && command.state !== "running" ? command : undefined;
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

function matchMailOrCommand(store: Store, event: MailOrCommand, messages: Delivery[]) {
  if ("message" in event) return matchMessage(store, event, messages);
  if ("command_exit" in event) return matchCommandExit(store, event.command_exit);
  const m = messages.find((m) => m.kind === "watcher" && m.command_id === event.command_event);
  return m ? { command_event: m.id } : undefined;
}

type SharedLeaf = Exclude<Leaf, MailOrCommand | { timeout_ms: number }>;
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
  store: Store;
  messages: Delivery[];
  elapsed: number;
  actor: string;
  now: number;
}

function matchEvent(context: MatchContext, event: Event): unknown {
  if ("networkScope" in event && event.networkScope !== context.store.selectNetwork.current?.scope) return undefined;
  const key = aliasKey(event);
  if (key === undefined) return matchCanonicalEvent(context, event);
  const matched = matchCanonicalEvent(context, canonicalPredicate(event) as Event);
  return matched === undefined ? undefined : { [key]: (matched as Record<string, unknown>)[predicateAliases[key]!] };
}

function matchCanonicalEvent(context: MatchContext, event: Event): unknown {
  const { store, messages, elapsed } = context;
  if ("any" in event) return matchGroup(context, "any", event.any);
  if ("all" in event) return matchGroup(context, "all", event.all);
  if ("timeout_ms" in event) return elapsed >= event.timeout_ms ? event : undefined;
  return "message" in event || "command_exit" in event || "command_event" in event
    ? matchMailOrCommand(store, event, messages)
    : matchSharedState(store, context.actor, context.now, event);
}

function matchGroup(context: MatchContext, mode: Wait["mode"], events: Event[]): unknown {
  const matches = events.map((event, index) => {
    const match = matchEvent(context, event);
    return match === undefined ? undefined : { index, event: match };
  });
  if (matches.length && (mode === "all" ? matches.every(Boolean) : matches.some(Boolean)))
    return { [mode]: matches.filter(Boolean) };
  return undefined;
}

// Predicates are level-triggered against durable state. Message leaves match only undelivered messages, including quiet
// ones. The owner consumes all pending messages at the first inference after the wait resolves, as in legacy turns.
function selectReason(store: Store, wait: Wait, now = Date.now()) {
  const messages = store.pendingDeliveries(wait.trajectory_id);
  const human = messages.find(
    (m) => (m.kind === "message" && m.sender === null) || m.network_sender?.startsWith("person:"),
  );
  if (human) return { human_interrupt: human.id };
  const context = { store, messages, elapsed: now - Date.parse(wait.armed_at), actor: wait.trajectory_id, now };
  const match = matchGroup(context, wait.mode, JSON.parse(wait.events) as Event[]);
  if (match !== undefined) return match;
  if (wait.deadline_ms !== null && now >= wait.deadline_ms) return { timeout: true };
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
