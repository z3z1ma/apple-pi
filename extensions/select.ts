import { isDeepStrictEqual } from "node:util";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import type { Group } from "./peers.ts";
import { matchCompletion, RUN_OUTCOME, type Completion } from "./completions.ts";
import { inspectClaim, readTask, readTaskState } from "./tasks.ts";

const OBJECT = { additionalProperties: false } as const;
const TIMEOUT = Type.Integer({ minimum: 0, maximum: 2147483647 });
const LEAF = Type.Union([
  Type.Object({ message: Type.Object({ from: Type.Optional(Type.String()) }, OBJECT) }, OBJECT),
  Type.Object({ agent_idle: Type.String() }, OBJECT),
  Type.Object(
    {
      task_state: Type.Object(
        {
          task: Type.Integer({ minimum: 1 }),
          key: Type.String(),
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
          status: Type.Union([Type.Literal("draft"), Type.Literal("ready"), Type.Literal("closed")]),
        },
        OBJECT,
      ),
    },
    OBJECT,
  ),
  Type.Object({ claim_release: Type.String() }, OBJECT),
  Type.Object({ timeout_ms: TIMEOUT }, OBJECT),
  Type.Object(
    {
      agent_completion: Type.Object(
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
function validateLeaf(event: Leaf) {
  if (
    "agent_completion" in event &&
    event.agent_completion.after !== undefined &&
    event.agent_completion.runId !== undefined
  )
    throw Error("Specify runId or after, not both.");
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
type Evidence = Leaf | { agent_completion: Completion } | { any: IndexedEvidence[] } | { all: IndexedEvidence[] };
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
  const mail = member.mailbox.find((e) => e.delivery === "queued" && (!from || key(e.from) === key(from)));
  return mail ? { event, mail: [mail] } : undefined;
}
function peerIdle(group: Group, name: string) {
  const peer = group.members.get(key(name));
  if (!peer) throw Error(`Unknown agent ${name}.`);
  return !peer.stopped && !peer.stopping && peer.idle();
}
function stateMatches(group: Group, event: Extract<WaitEvent, { task_state: unknown }>) {
  const { task, key, value, absent } = event.task_state;
  if (absent && "value" in event.task_state) throw Error("task_state cannot use both value and absent.");
  const state = readTaskState(group, task, key);
  return absent
    ? state === null
    : state !== null && (!("value" in event.task_state) || isDeepStrictEqual(state.value, value));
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
  if ("agent_completion" in event) {
    const completion = matchCompletion(group, event.agent_completion);
    return completion ? { event: { agent_completion: completion } } : undefined;
  }
  if ("message" in event) return matchingMail(member, event);
  return matchState(group, event);
}
function matchState(
  group: Group,
  event: Exclude<Leaf, { timeout_ms: number } | { agent_completion: unknown } | { message: unknown }>,
): Match | undefined {
  if ("agent_idle" in event) return peerIdle(group, event.agent_idle) ? { event } : undefined;
  if ("task_state" in event) return stateMatches(group, event) ? { event } : undefined;
  if ("task_status" in event)
    return readTask(group, event.task_status.task).status === event.task_status.status ? { event } : undefined;
  return inspectClaim(group, event.claim_release) === null ? { event } : undefined;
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
