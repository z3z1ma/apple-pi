import { isDeepStrictEqual } from "node:util";
import { Type, type Static } from "typebox";
import type { Group } from "./peers.ts";
import { inspectClaim, readTask, readTaskState } from "./tasks.ts";

const OBJECT = { additionalProperties: false } as const;
const EVENT = Type.Union([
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
]);
export const SELECT_PARAMETERS = Type.Object(
  {
    any: Type.Optional(Type.Array(EVENT, { minItems: 1 })),
    all: Type.Optional(Type.Array(EVENT, { minItems: 1 })),
    timeout_ms: Type.Optional(Type.Integer({ minimum: 0, maximum: 2147483647 })),
  },
  OBJECT,
);
type WaitEvent = Static<typeof EVENT>;
type Parameters = Static<typeof SELECT_PARAMETERS>;
type Member = Group["members"] extends Map<string, infer T> ? T : never;
type Envelope = Member["mailbox"][number];
type Match = { event: WaitEvent; mail?: Envelope };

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
  return mail ? { event, mail } : undefined;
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
function matches(group: Group, member: Member, event: WaitEvent): Match | undefined {
  if ("message" in event) return matchingMail(member, event);
  if ("agent_idle" in event) return peerIdle(group, event.agent_idle) ? { event } : undefined;
  if ("task_state" in event) return stateMatches(group, event) ? { event } : undefined;
  if ("task_status" in event)
    return readTask(group, event.task_status.task).status === event.task_status.status ? { event } : undefined;
  return inspectClaim(group, event.claim_release) === null ? { event } : undefined;
}
function selectedEvents(group: Group, member: Member, events: WaitEvent[], all: boolean) {
  const matched = events.map((event) => matches(group, member, event)).filter((m): m is Match => m !== undefined);
  if (!matched.length || (all && matched.length !== events.length)) return;
  return all ? matched : matched.slice(0, 1);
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
  return new Promise<{ reason: string; matched?: WaitEvent[]; messages?: Omit<Envelope, "delivery">[] }>(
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
      function check() {
        if (sealed) return;
        if (unavailable(group, member, signal)) return abort();
        try {
          const selected = selectedEvents(group, member, events, params.all !== undefined);
          if (!selected) return;
          const mail = new Set(selected.flatMap((m) => (m.mail ? [m.mail] : [])));
          // A successful select itself records the message body and ID in the native tool result.
          // Remove just those entries; do not deliver them a second time as custom messages.
          member.mailbox = member.mailbox.filter((e) => !mail.has(e));
          cleanup();
          resolve({
            reason: "events",
            matched: selected.map((m) => m.event),
            messages: [...mail].map(exposeMail),
          });
          if (mail.size) group.changed();
        } catch (error) {
          if (cleanup()) reject(error);
        }
      }
      // Install before probing, so a state transition cannot slip between check and subscription.
      listeners.add(check);
      signal?.addEventListener("abort", abort, { once: true });
      check();
      if (!sealed && params.timeout_ms !== undefined)
        timer = setTimeout(() => {
          if (cleanup()) resolve({ reason: "timeout" });
        }, params.timeout_ms);
    },
  );
}
