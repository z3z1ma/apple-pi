import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { Type, type Static } from "typebox";
import type { Delivery, Store } from "./store.ts";

const waitEvent = Type.Union([
  Type.Object({
    message: Type.Object({
      from: Type.Optional(Type.String()),
      task: Type.Optional(Type.Integer()),
      answers: Type.Optional(Type.Integer()),
    }),
  }),
  Type.Object({ command_exit: Type.Integer() }),
  Type.Object({ command_event: Type.Integer() }),
  Type.Object({
    task_state: Type.Object({
      task: Type.Integer(),
      key: Type.String(),
      value: Type.Optional(Type.Unknown()),
      absent: Type.Optional(Type.Boolean()),
    }),
  }),
  Type.Object({
    task_status: Type.Object({
      task: Type.Integer(),
      status: Type.Union([Type.Literal("draft"), Type.Literal("ready"), Type.Literal("closed")]),
    }),
  }),
  Type.Object({ claim_release: Type.String() }),
  Type.Object({ agent_idle: Type.String() }),
]);
export const selectParameters = Type.Object({
  any: Type.Optional(Type.Array(waitEvent, { minItems: 1 })),
  all: Type.Optional(Type.Array(waitEvent, { minItems: 1 })),
  timeout_ms: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
});
export const yieldParameters = Type.Object({ message: Type.Optional(Type.String()) });
export const finishParameters = Type.Object({
  ...yieldParameters.properties,
  to: Type.Optional(Type.Array(Type.String())),
  refs: Type.Optional(Type.Array(Type.String())),
  status: Type.Optional(Type.String()),
});

type Event = Static<typeof waitEvent>;
type SelectInput = Static<typeof selectParameters>;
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
    armSelect(id: string, mode: Wait["mode"], events: Event[], deadline: number | null) {
      db.prepare(
        `INSERT INTO select_waits VALUES (?, ?, ?, ?, ?) ON CONFLICT(trajectory_id) DO UPDATE SET mode=excluded.mode, events=excluded.events, deadline_ms=excluded.deadline_ms, armed_at=excluded.armed_at`,
      ).run(id, mode, JSON.stringify(events), deadline, new Date().toISOString());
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
    selectTaskValue: (task: number, key: string) =>
      db.prepare("SELECT value FROM task_state WHERE task_id=? AND key=?").get(task, key),
    terminalCreditors: (id: string) =>
      db
        .prepare("SELECT creditor_id FROM debts WHERE debtor_id=? ORDER BY creditor_id")
        .all(id)
        .map((r) => String(r.creditor_id)),
    selectClaimHeld: (resource: string) =>
      Boolean(db.prepare("SELECT 1 FROM active_claims WHERE resource=?").get(resource)),
    selectMessageSource: (id: number) => db.prepare("SELECT sender_id FROM messages WHERE id=?").get(id)?.sender_id,
  };
}

function validateSelectReferences(store: Store, event: Event) {
  const command =
    "command_exit" in event ? event.command_exit : "command_event" in event ? event.command_event : undefined;
  if (command !== undefined && !store.selectCommand(command)) throw new Error(`No command ${command}.`);
  if ("task_status" in event) store.task(event.task_status.task);
  if ("task_state" in event) {
    store.task(event.task_state.task);
    if (event.task_state.absent && Object.hasOwn(event.task_state, "value"))
      throw new Error("Use absent or value, not both.");
  }
}

// Resolve names to immutable IDs before persisting the predicate, so a retired name cannot be captured by a new agent.
function normalizeEvent(store: Store, event: Event): Event {
  if (Object.keys(event).length !== 1) throw new Error("Each select event must name exactly one event type.");
  if ("message" in event && event.message.from && event.message.from !== "human")
    return { message: { ...event.message, from: store.requireTrajectory(event.message.from).id } };
  if ("agent_idle" in event) return { agent_idle: store.requireTrajectory(event.agent_idle).id };
  validateSelectReferences(store, event);
  return event;
}

function selectDeadline(timeout: number | undefined, now: number) {
  if (timeout === undefined) return null;
  const deadline = now + timeout;
  if (!Number.isSafeInteger(deadline)) throw new Error("Timeout is too large.");
  return deadline;
}

export function armSelect(store: Store, id: string, input: SelectInput, now = Date.now()) {
  if ((input.any && input.all) || (!input.any && !input.all && input.timeout_ms === undefined))
    throw new Error("Use exactly one of any/all, or timeout_ms alone.");
  const events = (input.any ?? input.all ?? []).map((event) => normalizeEvent(store, event));
  store.armSelect(id, input.all ? "all" : "any", events, selectDeadline(input.timeout_ms, now));
}

function matchMessage(store: Store, event: Extract<Event, { message: unknown }>, messages: Delivery[]) {
  const { from, task, answers } = event.message;
  const m = messages.find(
    (m) =>
      m.kind === "message" &&
      (from === undefined || (from === "human" ? m.sender === null : store.selectMessageSource(m.id) === from)) &&
      (task === undefined || m.task_id === task) &&
      (answers === undefined || m.answers === answers),
  );
  return m ? { message: m.id } : undefined;
}

function matchTaskState(store: Store, event: Extract<Event, { task_state: unknown }>) {
  const { task, key, value, absent } = event.task_state;
  const row = store.selectTaskValue(task, key);
  if (absent) return row ? undefined : { task_state: { task, key, absent: true } };
  if (!row) return undefined;
  const actual: unknown = JSON.parse(String(row.value));
  if (Object.hasOwn(event.task_state, "value") && !isDeepStrictEqual(actual, value)) return undefined;
  return { task_state: { task, key, value: actual } };
}

function matchCommandExit(store: Store, id: number) {
  const command = store.selectCommand(id);
  return command && command.state !== "queued" && command.state !== "running" ? { command_exit: command } : undefined;
}

type MailOrCommand = Extract<Event, { message: unknown } | { command_exit: unknown } | { command_event: unknown }>;

function matchMailOrCommand(store: Store, event: MailOrCommand, messages: Delivery[]) {
  if ("message" in event) return matchMessage(store, event, messages);
  if ("command_exit" in event) return matchCommandExit(store, event.command_exit);
  const m = messages.find((m) => m.kind === "watcher" && m.command_id === event.command_event);
  return m ? { command_event: m.id } : undefined;
}

function matchSharedState(store: Store, event: Exclude<Event, MailOrCommand>) {
  if ("task_state" in event) return matchTaskState(store, event);
  if ("task_status" in event)
    return store.task(event.task_status.task).status === event.task_status.status ? event : undefined;
  if ("claim_release" in event) return !store.selectClaimHeld(event.claim_release) ? event : undefined;
  const agent = store.trajectoryById(event.agent_idle);
  return agent?.state === "idle" ? { agent_idle: agent.name } : undefined;
}

function matchEvent(store: Store, event: Event, messages: Delivery[]): unknown {
  return "message" in event || "command_exit" in event || "command_event" in event
    ? matchMailOrCommand(store, event, messages)
    : matchSharedState(store, event);
}

// Predicates are level-triggered against durable state. Message leaves match only undelivered messages, including quiet
// ones. The owner consumes all pending messages at the first inference after the wait resolves, as in legacy turns.
function selectReason(store: Store, wait: Wait, now = Date.now()) {
  const messages = store.pendingDeliveries(wait.trajectory_id);
  const human = messages.find((m) => m.kind === "message" && m.sender === null);
  if (human) return { human_interrupt: human.id };
  const matches = (JSON.parse(wait.events) as Event[]).map((event, index) => {
    const match = matchEvent(store, event, messages);
    return match === undefined ? undefined : { index, event: match };
  });
  if (matches.length && (wait.mode === "all" ? matches.every(Boolean) : matches.some(Boolean)))
    return { [wait.mode]: matches.filter(Boolean) };
  if (wait.deadline_ms !== null && now >= wait.deadline_ms) return { timeout: true };
  return undefined;
}

export function resolveSelect(store: Store, id: string): boolean {
  return store.transaction(() => {
    const wait = store.selectWait(id);
    if (!wait) return false;
    const reason = selectReason(store, wait);
    if (reason === undefined) return false;
    store.cancelSelect(id);
    store.addFact(id, `Select resumed: ${JSON.stringify(reason)}`, { wake: true });
    return true;
  });
}
