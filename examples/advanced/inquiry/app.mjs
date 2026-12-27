import { randomUUID } from "node:crypto";
import { inquiryId, inquiryInputs, ledger } from "./read.mjs";
import { handoff, inspect } from "./handoff.mjs";

function list(refs, field) {
  if (!Array.isArray(refs) || !refs.every((r) => typeof r === "string" && r.trim()))
    throw new Error(`${field} must be a list of references.`);
  return refs.map((r) => r.trim());
}

async function append(pi, { task, scope, events }, { refs = [], expected = [], ...value }) {
  const { action, question } = value;
  if (value.id === undefined) value.id = action === "ask" ? question : randomUUID().slice(-12);
  const sources = list(refs, "refs");
  const byId = new Map(events.map((event) => [event.value.id, event]));
  const inputs = inquiryInputs(value, sources, (id) => byId.get(id));
  // A citation records what the writer could see, including its last stance.
  // Concurrent statements both survive. Only changed_by and commit order
  // determine attribution and the latest position, never this environment hint.
  if (action === "stance") {
    const prior = events.findLast(
      (e) =>
        e.changed_by === process.env.APPLE_PI_TRAJECTORY &&
        e.value.action === "stance" &&
        e.value.explanation === value.explanation,
    );
    if (prior) inputs.push(prior.ref);
  }
  const key = `inquiry/${question}/${value.id}`;
  const pins = [...new Set([...inputs, ...list(expected, "expected")])];
  const result = await pi.state({
    scope,
    transaction: [{ key, expected: null, value, refs: [...new Set([...inputs, ...sources])] }],
    expected: pins.length ? pins : undefined,
  });
  const [{ current }] = result.records;
  if (!result.applied) {
    const hint = current
      ? `ID already used: ${current.ref}. Inspect it before retrying.`
      : "Compare revisions before retrying.";
    throw new Error(`Not written. ${hint} Failed guards: ${result.conflicts.join(", ")}.`);
  }
  return { task, question, action, id: value.id, ref: current.ref, refs: current.refs };
}

function read(pi, snapshot, action, args) {
  const { cursor } = snapshot;
  const allowed = action === "read" ? ["since"] : ["id"];
  for (const key of Object.keys(args))
    if (!allowed.includes(key)) throw new Error(`Unexpected ${action} field: ${key}.`);
  if (action === "inspect") return inspect(pi, snapshot, inquiryId(args.id, "id"));
  if (args.since !== undefined && (!Number.isSafeInteger(args.since) || args.since < 0 || args.since > cursor))
    throw new Error(`since must be a state cursor from 0 through ${cursor}.`);
  return handoff(pi, snapshot, args.since);
}

export async function main(pi, input) {
  const { task, action = "read", question, ...args } = input;
  if (!Number.isSafeInteger(task) || task < 1) throw new Error("Supply a positive task number.");
  if (action !== "read" || question !== undefined) inquiryId(question, "question");
  const prefix = question ? `inquiry/${question}` : "inquiry";
  const scope = `task:${task}`;
  const { cursor, states } = await pi.state({ scope, prefix, snapshot: true });
  const snapshot = { task, scope, question, prefix, cursor, ...ledger(states) };
  if (action === "read" || action === "inspect") return read(pi, snapshot, action, args);
  return append(pi, snapshot, { action, question, ...args });
}
