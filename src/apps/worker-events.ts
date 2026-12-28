import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { taskCompletionFilter } from "../core/task-outcome.ts";
import { completionOutcome } from "../select.ts";
import { recordLeaves, matchRecordLeaf, validateRecordLeaf } from "../select-records.ts";
import type { Store } from "../store.ts";

// Workers own the cursor. Only local, append-only select leaves can be replayed
// this way. Level predicates (idle, query, ...) would remain true indefinitely.
const strict = { additionalProperties: false };
const state = recordLeaves[0].properties.state;
const schema = Type.Union([
  Type.Object(
    {
      state: Type.Object(
        { ...Type.Omit(state, ["after"]).properties, scope: Type.Union([state.properties.scope, Type.Literal("app")]) },
        strict,
      ),
    },
    strict,
  ),
  Type.Object({ observation: Type.Omit(recordLeaves[1].properties.observation, ["host", "after"], strict) }, strict),
  Type.Object({ link: Type.Omit(recordLeaves[2].properties.link, ["host", "after"], strict) }, strict),
  Type.Object({ task_result: Type.Partial(Type.Pick(taskCompletionFilter, ["task", "outcome"]), strict) }, strict),
  Type.Object(
    {
      run_completion: Type.Object(
        { agent: Type.Optional(Type.String({ minLength: 1 })), outcome: Type.Optional(completionOutcome) },
        strict,
      ),
    },
    strict,
  ),
]);
export type Subscription = Static<typeof schema>;
export function parseWorkerEvent(value: unknown): Subscription {
  if (!Value.Check(schema, value))
    throw new Error(
      "Expected one local state, observation, link, task_result or run_completion filter; workers manage their own cursor.",
    );
  return value;
}

function recordAfter(
  event: Exclude<Subscription, { task_result: unknown } | { run_completion: unknown }>,
  after: number,
) {
  if ("state" in event) return { state: { ...event.state, after } };
  if ("observation" in event) return { observation: { ...event.observation, after } };
  return { link: { ...event.link, after } };
}

export function subscribe(store: Store, appId: string, input: unknown) {
  const on = parseWorkerEvent(input);
  if ("run_completion" in on) {
    const { agent } = on.run_completion;
    if (agent) return { run_completion: { ...on.run_completion, agent: store.requireTrajectory(agent, "history").id } };
  } else if ("task_result" in on) {
    if (on.task_result.task !== undefined) store.task(on.task_result.task);
  } else {
    if ("state" in on && on.state.scope === "app") return subscribeApp(store, on.state, appId);
    validateRecordLeaf(store, recordAfter(on, 0));
  }
  return on;
}
function subscribeApp(store: Store, filter: Extract<Subscription, { state: unknown }>["state"], appId: string) {
  const event = { state: { ...filter, scope: `app:${appId}` } };
  validateRecordLeaf(store, recordAfter(event, 0));
  return event;
}

function first(store: Store, on: Subscription, after: number) {
  if ("run_completion" in on) {
    const hit = store.workerEvents.run(after, on.run_completion);
    if (!hit) return;
    const run_completion = store.runCompletions(String(hit.trajectory_id), 1, { runId: String(hit.run_id) })[0]!;
    return { cursor: Number(hit.id), data: { run_completion } };
  }
  if ("task_result" in on) {
    const hit = store.workerEvents.task(after, on.task_result);
    if (!hit) return;
    const task_result = store.taskCompletions(Number(hit.task_id)).find((record) => record.id === String(hit.id))!;
    return { cursor: Number(hit.id), data: { task_result } };
  }
  const data = matchRecordLeaf(store, recordAfter(on, after));
  if (!data) return;
  if ("state" in data) return { cursor: data.state.revision!, data };
  if ("observation" in data) return { cursor: data.observation.id, data };
  if ("link" in data) return { cursor: data.link.id, data };
  throw new Error("Unexpected worker event");
}

export function nextEvent(store: Store, on: Subscription, after: number) {
  const cursor = store.workerEvents.cursor(on);
  if (cursor <= after) return;
  // Take the high water mark *before* reading. On a miss skip the nonmatching
  // range, never a concurrent append. On a hit consume through that hit only.
  return first(store, on, after) ?? { cursor, data: undefined };
}
