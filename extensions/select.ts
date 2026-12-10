import { isDeepStrictEqual } from "node:util";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import type { Group } from "./peers.ts";
import { budgetReached, matchesTaskExecution } from "./task-execution.ts";
import { taskCompletionFilter, type TaskCompletion } from "../src/core/task-outcome.ts";
import { matchCompletion, RUN_OUTCOME, type Completion } from "./completions.ts";
import {
  claimBlockers,
  claimResources,
  listClaims,
  CLAIM_REQUEST,
  readTask,
  readTaskState,
  listTaskStateEvents,
  stateKeyMatches,
  matchTaskCompletion,
} from "./tasks.ts";

const OBJECT = { additionalProperties: false } as const;
const TIMEOUT = Type.Integer({ minimum: 0, maximum: 2147483647 });
const LEAF = Type.Union([
  Type.Object({ message: Type.Object({ from: Type.Optional(Type.String()) }, OBJECT) }, OBJECT),
  Type.Object({ agent_idle: Type.String() }, OBJECT),
  Type.Object(
    {
      state: Type.Object(
        {
          task: Type.Integer({ minimum: 1 }),
          key: Type.Optional(Type.String()),
          prefix: Type.Optional(Type.String()),
          after: Type.Optional(Type.Integer({ minimum: 0 })),
          value: Type.Optional(Type.Unknown()),
          absent: Type.Optional(Type.Boolean()),
        },
        OBJECT,
      ),
    },
    OBJECT,
  ),
  Type.Object(
    {
      task_status: Type.Object(
        {
          task: Type.Integer({ minimum: 1 }),
          status: Type.Union([
            Type.Literal("draft"),
            Type.Literal("ready"),
            Type.Literal("blocked"),
            Type.Literal("closed"),
          ]),
        },
        OBJECT,
      ),
    },
    OBJECT,
  ),
  Type.Object(
    {
      task_result: taskCompletionFilter,
    },
    OBJECT,
  ),
  Type.Object(
    {
      task_budget: Type.Object(
        {
          task: Type.Integer({ minimum: 1 }),
          dimension: Type.Union([Type.Literal("usd"), Type.Literal("responses")]),
          threshold: Type.Optional(Type.Number({ minimum: 0 })),
        },
        OBJECT,
      ),
    },
    OBJECT,
  ),
  Type.Object(
    {
      task_control: Type.Object(
        {
          task: Type.Integer({ minimum: 1 }),
          state: Type.Union([
            Type.Literal("idle"),
            Type.Literal("running"),
            Type.Literal("paused"),
            Type.Literal("cancelled"),
          ]),
        },
        OBJECT,
      ),
    },
    OBJECT,
  ),
  Type.Object({ lock_release: Type.String() }, OBJECT),
  Type.Object({ lock_available: CLAIM_REQUEST }, OBJECT),
  Type.Object({ timeout_ms: TIMEOUT }, OBJECT),
  Type.Object(
    {
      run_completion: Type.Object(
        {
          agent: Type.String(),
          outcome: Type.Optional(RUN_OUTCOME),
          runId: Type.Optional(Type.String({ pattern: "^[1-9][0-9]*$" })),
          after: Type.Optional(Type.String({ pattern: "^(0|[1-9][0-9]*)$" })),
        },
        OBJECT,
      ),
    },
    OBJECT,
  ),
]);
type Leaf = Static<typeof LEAF>;
type WaitEvent = Leaf | { any: WaitEvent[] } | { all: WaitEvent[] };
interface Parameters {
  any?: WaitEvent[];
  all?: WaitEvent[];
  timeout_ms?: number;
}
// Some native Pi providers cannot lower recursive JSON Schema references. Advertise the
// first layer of the grammar and enforce every descendant in validateEvents before arming.
const NESTED = Type.Array(Type.Unknown(), { minItems: 1, maxItems: 1024 });
const EVENT_SCHEMA = Type.Union([LEAF, Type.Object({ any: NESTED }, OBJECT), Type.Object({ all: NESTED }, OBJECT)]);
const CHILDREN = Type.Array(EVENT_SCHEMA, { minItems: 1, maxItems: 1024 });
export const SELECT_PARAMETERS = Type.Unsafe<Parameters>(
  Type.Object(
    {
      any: Type.Optional(CHILDREN),
      all: Type.Optional(CHILDREN),
      timeout_ms: Type.Optional(TIMEOUT),
    },
    OBJECT,
  ),
);
const legacyKeys: Readonly<Record<string, string>> = {
  agent_completion: "run_completion",
  task_completion: "task_result",
  task_state: "state",
  task_execution: "task_control",
  claim_release: "lock_release",
  claim_available: "lock_available",
};

function normalizeEventKeys(event: Record<string, unknown>): Record<string, unknown> {
  const result = { ...event };
  for (const [old, canonical] of Object.entries(legacyKeys)) {
    if (Object.hasOwn(event, old) && !Object.hasOwn(event, canonical)) {
      result[canonical] = result[old];
      delete result[old];
    }
  }
  return result;
}

/** Normalize only event objects, leaving filter values and malformed events unchanged. */
export function prepareSelectArguments(args: unknown): Parameters {
  let count = 0;
  function visit(value: unknown, depth: number): unknown {
    if (++count > 1025 || depth > 33) throw Error("Select exceeds 1024 event nodes or 32 levels.");
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const event = value as Record<string, unknown>;
    const result = normalizeEventKeys(event);
    for (const group of ["any", "all"]) {
      if (Array.isArray(event[group])) result[group] = event[group].map((child) => visit(child, depth + 1));
    }
    return result;
  }
  return visit(args, 1) as Parameters;
}
function validateLeaf(event: Leaf) {
  if ("lock_available" in event) claimResources(event.lock_available);
  if ("run_completion" in event && event.run_completion.after !== undefined && event.run_completion.runId !== undefined)
    throw Error("Specify runId or after, not both.");
  if ("task_result" in event && event.task_result.after !== undefined && event.task_result.completionId !== undefined)
    throw Error("Specify completionId or after, not both.");
}
function validateEvents(events: WaitEvent[]) {
  let count = 0;
  function visit(event: WaitEvent, depth: number) {
    if (++count > 1024 || depth > 32) throw Error("Select exceeds 1024 event nodes or 32 levels.");
    if (!Value.Check(EVENT_SCHEMA, event))
      throw Error("Invalid select event: expected one supported leaf or nonempty any/all group.");
    if ("any" in event || "all" in event) {
      for (const child of "all" in event ? event.all : event.any) visit(child, depth + 1);
    } else validateLeaf(event);
  }
  for (const event of events) visit(event, 1);
}
type Member = Group["members"] extends Map<string, infer T> ? T : never;
type Envelope = Member["mailbox"][number];
type Evidence =
  | { state: { task: number; key: string; revision: number; value?: unknown; absent?: true } }
  | Leaf
  | { task_result: TaskCompletion }
  | { run_completion: Completion }
  | { any: IndexedEvidence[] }
  | { all: IndexedEvidence[] };
interface IndexedEvidence {
  index: number;
  event: Evidence;
}
type Match = { event: Evidence; mail?: Envelope[] };

// Level-triggered, synchronous change notifications on the live SDK peer group. No polling,
// host process, timer (except the optional timeout), or independent worker.
const waiters = new WeakMap<Group, Set<() => void>>();
export function notifyWaiters(group: Group): void {
  for (const waiter of waiters.get(group) ?? []) waiter();
}
const key = (name: string) => name.replace(/^@/, "").toLowerCase();

function matchingMail(member: Member, event: Extract<WaitEvent, { message: unknown }>) {
  const from = event.message.from;
  const mail = member.mailbox.find((e) => e.delivery === "queued" && !e.notice && (!from || key(e.from) === key(from)));
  return mail ? { event, mail: [mail] } : undefined;
}
function peerIdle(group: Group, name: string) {
  const peer = group.members.get(key(name));
  if (!peer) throw Error(`Unknown agent ${name}.`);
  return !peer.stopped && !peer.stopping && peer.idle();
}
type StateFilter = Extract<WaitEvent, { state: unknown }>["state"];
function validateStateFilter(filter: StateFilter): void {
  const { key, prefix, after, absent } = filter;
  if (absent && Object.hasOwn(filter, "value")) throw Error("state cannot use both value and absent.");
  if (key !== undefined && prefix !== undefined) throw Error("Use key or prefix, not both.");
  if ([key, prefix].some((s) => s !== undefined && (!s.trim() || s.length > 200)))
    throw Error("State key or prefix needs 1–200 characters.");
  if (after === undefined && key === undefined)
    throw Error("A level state wait needs a key; use after for prefix or whole-task changes.");
}
function stateValueMatches(filter: StateFilter, value: unknown, removed: boolean): boolean {
  const hasValue = Object.hasOwn(filter, "value");
  return removed
    ? !hasValue && filter.absent !== false
    : !filter.absent && (!hasValue || isDeepStrictEqual(value, filter.value));
}
function historicalStateMatch(group: Group, filter: StateFilter, after: number): Match | undefined {
  if (!Number.isSafeInteger(after) || after < 0) throw Error("Invalid state cursor.");
  const match = listTaskStateEvents(group, filter.task).find(
    (entry) =>
      entry.revision > after &&
      stateKeyMatches(entry.key, filter) &&
      stateValueMatches(filter, entry.value, entry.removed),
  );
  if (!match) return;
  return {
    event: {
      state: {
        task: filter.task,
        key: match.key,
        revision: match.revision,
        ...(match.removed ? { absent: true as const } : { value: match.value }),
      },
    },
  };
}
function stateMatches(group: Group, event: Extract<WaitEvent, { state: unknown }>): Match | undefined {
  const filter = event.state;
  const { task, key, after, absent } = filter;
  validateStateFilter(filter);
  if (after !== undefined) return historicalStateMatch(group, filter, after);
  const state = readTaskState(group, task, key!);
  if (absent) return state === null ? { event: { state: { task, key: key!, absent: true } } } : undefined;
  if (!state || !stateValueMatches(filter, state.value, false)) return;
  return { event: { state: { task, key: state.key, revision: state.revision, value: state.value } } };
}
interface Evaluation {
  group: Group;
  member: Member;
  elapsed: number;
  next: number;
}
function matches(ctx: Evaluation, event: WaitEvent): Match | undefined {
  if ("all" in event || "any" in event) {
    const all = "all" in event;
    const selected = selectedEvents(ctx, "all" in event ? event.all : event.any, all);
    return selected
      ? { event: all ? { all: selected.evidence } : { any: selected.evidence }, mail: selected.mail }
      : undefined;
  }
  return matchLeaf(ctx, event);
}
function matchLeaf(ctx: Evaluation, event: Leaf): Match | undefined {
  const { group, member } = ctx;
  if ("timeout_ms" in event) {
    if (ctx.elapsed >= event.timeout_ms) return { event };
    ctx.next = Math.min(ctx.next, event.timeout_ms);
    return;
  }
  if ("run_completion" in event) {
    const completion = matchCompletion(group, event.run_completion);
    return completion ? { event: { run_completion: completion } } : undefined;
  }
  if ("message" in event) return matchingMail(member, event);
  if ("lock_available" in event || "lock_release" in event) return matchClaim(ctx, event);
  return matchState(group, event);
}
function matchState(
  group: Group,
  event: Exclude<
    Leaf,
    | { timeout_ms: number }
    | { run_completion: unknown }
    | { message: unknown }
    | { lock_available: unknown }
    | { lock_release: string }
  >,
): Match | undefined {
  if ("task_result" in event) {
    const completion = matchTaskCompletion(group, event.task_result);
    return completion ? { event: { task_result: completion } } : undefined;
  }
  if ("agent_idle" in event) return peerIdle(group, event.agent_idle) ? { event } : undefined;
  if ("state" in event) return stateMatches(group, event);
  if ("task_budget" in event || "task_control" in event) return matchExecution(group, event);
  if ("task_status" in event)
    return readTask(group, event.task_status.task).status === event.task_status.status ? { event } : undefined;
  return undefined;
}
function matchExecution(
  group: Group,
  event: Extract<Leaf, { task_budget: unknown } | { task_control: unknown }>,
): Match | undefined {
  if ("task_budget" in event)
    return budgetReached(group, event.task_budget.task, event.task_budget.dimension, event.task_budget.threshold)
      ? { event }
      : undefined;
  return matchesTaskExecution(group, event.task_control.task, event.task_control.state) ? { event } : undefined;
}
function matchClaim(
  ctx: Evaluation,
  event: Extract<Leaf, { lock_available: unknown } | { lock_release: string }>,
): Match | undefined {
  const blockers =
    "lock_available" in event
      ? claimBlockers(ctx.group, event.lock_available, ctx.member)
      : listClaims(ctx.group).filter((claim) => claim.resource === event.lock_release);
  if (!blockers.length) return { event };
  // A lease deadline is an independent wake source, even with no peer activity.
  for (const blocker of blockers) {
    if (blocker.expires_at)
      ctx.next = Math.min(ctx.next, ctx.elapsed + Math.max(0, Date.parse(blocker.expires_at) - Date.now()));
  }
  return undefined;
}
function selectedEvents(ctx: Evaluation, events: WaitEvent[], all: boolean) {
  const matched = events.flatMap((event, index) => {
    const match = matches(ctx, event);
    return match ? [{ index, match }] : [];
  });
  if (!matched.length || (all && matched.length !== events.length)) return;
  const selected = all ? matched : matched.slice(0, 1);
  return {
    evidence: selected.map(({ index, match }) => ({ index, event: match.event })),
    mail: selected.flatMap(({ match }) => match.mail ?? []),
  };
}
function unavailable(group: Group, member: Member, signal?: AbortSignal) {
  return group.closed || member.stopping || member.stopped || signal?.aborted;
}
function exposeMail(e: Envelope) {
  return { id: e.id, from: e.from, text: e.text, quiet: e.quiet, ...(e.refs ? { refs: e.refs } : {}) };
}
export function selectEvents(group: Group, member: Member, params: Parameters, signal?: AbortSignal) {
  params = prepareSelectArguments(params);
  if ((params.any && params.all) || (!params.any && !params.all && params.timeout_ms === undefined))
    throw Error("Specify any or all, or timeout_ms alone.");
  const events = params.any ?? params.all ?? [];
  validateEvents(events);
  const armedAt = performance.now();
  return new Promise<{ reason: string; matched?: IndexedEvidence[]; messages?: Omit<Envelope, "delivery">[] }>(
    (resolve, reject) => {
      const listeners = waiters.get(group) ?? new Set<() => void>();
      waiters.set(group, listeners);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let sealed = false;
      function cleanup() {
        if (sealed) return false;
        sealed = true;
        listeners.delete(check);
        signal?.removeEventListener("abort", abort);
        if (timer) clearTimeout(timer);
        return true;
      }
      function abort() {
        if (cleanup()) reject(Error("Wait aborted."));
      }
      function complete(selected: NonNullable<ReturnType<typeof selectedEvents>>) {
        const mail = new Set(selected.mail);
        // A successful select records selected messages in its tool result, not as a second delivery.
        member.mailbox = member.mailbox.filter((e) => !mail.has(e));
        cleanup();
        resolve({ reason: "events", matched: selected.evidence, messages: [...mail].map(exposeMail) });
        if (mail.size) group.changed();
      }
      function schedule(evaluation: Evaluation) {
        const { elapsed } = evaluation;
        if (params.timeout_ms !== undefined && elapsed >= params.timeout_ms) {
          if (cleanup()) resolve({ reason: "timeout" });
          return;
        }
        const next = Math.min(evaluation.next, params.timeout_ms ?? Infinity);
        if (next < Infinity) timer = setTimeout(check, Math.max(0, Math.ceil(next - elapsed)));
      }
      function check() {
        if (sealed) return;
        if (unavailable(group, member, signal)) return abort();
        try {
          if (timer) clearTimeout(timer);
          const evaluation = { group, member, elapsed: performance.now() - armedAt, next: Infinity };
          const selected = selectedEvents(evaluation, events, params.all !== undefined);
          if (selected) complete(selected);
          else schedule(evaluation);
        } catch (error) {
          if (cleanup()) reject(error);
        }
      }
      // Install before probing, so a state transition cannot slip between check and subscription.
      listeners.add(check);
      signal?.addEventListener("abort", abort, { once: true });
      check();
    },
  );
}
