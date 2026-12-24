import { Type } from "typebox";
import { defineOperation, validate, type Caller, type Operation } from "./operations.ts";
import { parameters } from "./parameters.ts";
import { modelSelectParameters, normalizeModelSelect } from "./select.ts";
import { prepareModelSelect } from "./core/select.ts";

const strict = { additionalProperties: false };
const actions = ["join", "leave", "rename", "draft", "ready", "block", "close", "results"] as const;
const status = { draft: "draft", ready: "ready", block: "blocked", close: "closed" };

// A fixed vocabulary, not a mirror of the HTTP registry. Route to the original
// operations as the model caller (not a script), with their own validation.
export function modelOperations(operations: Operation[]) {
  const registry = new Map(operations.map((operation) => [operation.name, operation]));
  function get(name: string) {
    const operation = registry.get(name);
    if (!operation) throw new Error(`Missing host operation: ${name}`);
    return operation;
  }
  function dispatch(name: string, caller: Caller, input: Record<string, unknown>, signal?: AbortSignal) {
    const operation = get(name);
    // Some operations tolerate extra fields over HTTP. Never silently discard
    // part of a mixed model request, especially a guard or a cancellation.
    for (const key of Object.keys(input)) {
      if (!Object.hasOwn(operation.parameters.properties, key)) throw new Error(`${name} does not accept ${key}.`);
    }
    return operation.run(caller, validate(operation, input), signal);
  }
  const join = get("task_join").parameters.properties;
  const { reason, refs, completion, result } = parameters.task_status.properties;
  const task = defineOperation({
    name: "task",
    description:
      "Join and focus atomically (pickup requires ready and empty; when is SQL that must return a row, with ? params), leave, rename with title, or set status. Block needs reason. Close with completion and optional result; releases participants and assignments and cancels pending decisions, not execution. Any other status reopens. Results reads closure history and cursor.",
    parameters: Type.Object(
      {
        id: Type.Integer(),
        action: Type.Enum([...actions]),
        pickup: join.pickup!,
        when: join.when!,
        params: join.params!,
        title: Type.Optional(parameters.task_rename.properties.title),
        reason,
        refs,
        completion,
        result,
      },
      strict,
    ),
    run(caller, { id, action, ...fields }, signal) {
      if ("params" in fields && !("when" in fields)) throw new Error("params requires when.");
      if (action === "join" || action === "leave" || action === "rename" || action === "results")
        return dispatch(`task_${action}`, caller, { task: id, ...fields }, signal);
      if (action === "close" && !fields.completion)
        throw new Error("Close requires completion: success, failure or cancelled.");
      return dispatch("task_status", caller, { task: id, status: status[action], ...fields }, signal);
    },
  });
  const update = get("decision_update").parameters.properties;
  const record = defineOperation({
    name: "record",
    description:
      "Durable, attributed, wakes nobody. Observe with body, optional subject and refs; link references with from, relation, to and optional note; or update an answered decision:N with decision, kind, body and evidence refs (successor iff revisited). Refs include task:N, entry:agent/id, message:N, file:/absolute/path@sha256:hex and URLs.",
    parameters: Type.Object(
      {
        ...Type.Partial(parameters.observe).properties,
        ...Type.Partial(parameters.link).properties,
        decision: Type.Optional(update.decision!),
        kind: Type.Optional(update.kind!),
        successor: update.successor!,
      },
      strict,
    ),
    run(caller, input, signal) {
      const name = "decision" in input ? "decision_update" : "from" in input ? "link" : "observe";
      return dispatch(name, caller, input, signal);
    },
  });
  const question = get("elicit");
  const id = Type.Optional(get("elicitation_get").parameters.properties.id!);
  const elicit = defineOperation({
    name: "elicit",
    description:
      "Ask a human with title (free text), plus options for a choice, or path to decision.json. Shared unless to=person:<id>. Revise with revise:ID, revision and reason. Alternatively notice (one-way, optional to/task/refs), get:ID for history and answer, or cancel:ID for your pending question (revision defaults to 1).",
    parameters: Type.Object({ ...question.parameters.properties, get: id, cancel: id }, strict),
    run(caller, input, signal) {
      const { get: read, cancel, ...rest } = input;
      if (read !== undefined && cancel !== undefined) throw new Error("Use get or cancel, not both.");
      if (read !== undefined) return dispatch("elicitation_get", caller, { id: read, ...rest }, signal);
      if (cancel !== undefined) return dispatch("elicitation_cancel", caller, { id: cancel, ...rest }, signal);
      return question.run(caller, rest, signal);
    },
  });
  const select = get("select");
  const wait = defineOperation({
    name: "select",
    description:
      "End run; wait durably. One key per event; nest {any:[...]} or {all:[...]}. Root timeout_ms races the group; nested timers are events. Message includes pending quiet mail; human mail interrupts. delivery.id is your receipt. Run after filters dispatch IDs, not replies; use message.answers for requests. State after watches revisions; elicitation after includes new contributions. task_budget threshold is a subtree fraction (default 1). Call alone.",
    parameters: modelSelectParameters,
    prepareArguments: prepareModelSelect,
    run: (caller, input, signal) => select.run(caller, normalizeModelSelect(input), signal),
  });
  const fork = {
    ...get("fork"),
    description:
      "Start a concurrent agent with history and stack inherited from `from` through committed entry ID `entry`, then deliver message.",
    parameters: Type.Object(
      { ...Type.Omit(parameters.fork, ["sideThread"]).properties, name: Type.String(), entry: Type.String() },
      strict,
    ),
  };
  return [
    get("peers"),
    get("transcript"),
    get("spawn"),
    fork,
    get("send"),
    get("introspect"),
    wait,
    get("state"),
    get("lock"),
    get("task_create"),
    task,
    get("task_control"),
    elicit,
    record,
    get("checkpoint"),
    get("yield"),
    get("exit"),
  ];
}
