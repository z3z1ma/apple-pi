import { queryWith } from "./checks.mjs";
import { undertaking, undertakingKinds } from "./read.mjs";
import { publish, transition } from "./write.mjs";

const fields = {
  read: ["kind", "limit", "offset"],
  inspect: ["ref"],
  publish: ["id", "kind", "title", "body", "refs", "pins", "target", "expected"],
  claim: ["ref"],
  finish: ["ref", "refs", "reason"],
  release: ["ref", "reason"],
  recover: ["ref", "reason"],
};

function compact(item) {
  const { kind, title, ref, author, phase, target, authorState, status, answer, reason } = item;
  const out = { kind: kind ?? "decision", ref, title, author, phase, target, status, reason };
  if (phase === "claimed") out.authorState = authorState;
  if (status === "answered") {
    if (JSON.stringify(answer).length <= 300) out.answer = answer;
    else out.answerOmitted = "Inspect this revision for the complete answer.";
  }
  // Don't present historical citations as the evidence we're tracking.
  const inputs = item.refs.filter((input) => !item.pins?.includes(input) && input !== target);
  const history = item.pins?.filter((pin) => pin !== item.previous);
  for (const [key, values] of Object.entries({
    refs: inputs,
    pins: history,
    outputs: item.outputs,
    dissent: item.dissent,
    changed: item.changed,
    pending: item.pending,
    successors: item.successors,
  })) {
    if (!values?.length) continue;
    out[key] = values.slice(0, 3);
    if (values.length > 3) out[key + "Omitted"] = values.length - 3;
  }
  return out;
}

const kinds = [...undertakingKinds, "decision"];

function checkPage(kind, limit, offset) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0)
    throw new Error("Use limit 1–100 and a nonnegative offset.");
  if (kind !== undefined && !kinds.includes(kind)) throw new Error(`Filter by ${kinds.join(", ")}.`);
}

function read({ task, heads, decisions, warnings }, { kind, limit = 16, offset = 0 }) {
  checkPage(kind, limit, offset);
  const all = [...heads, ...decisions];
  const changed = all.filter((item) => item.changed.length);
  const contested = all.filter((item) => item.dissent.length);
  const interrupted = heads.filter(
    (item) => item.phase === "claimed" && ["held", "retired"].includes(item.authorState),
  );
  const opportunities = heads.filter((item) => item.phase === "open" && !item.changed.length);
  const pending = decisions.filter((item) => item.status === "pending");
  // Reserve a first look at each line of work; a busy stream of test results
  // shouldn't crowd out the intent, a dissenter or a stranded assignment.
  const groups = [
    heads.filter((item) => item.kind === "intent"),
    pending,
    interrupted,
    changed,
    contested,
    opportunities,
    ...kinds.map((k) => (k === "decision" ? decisions : heads.filter((item) => item.kind === k))),
  ];
  const ordered = [...new Set([...groups.map((g) => g[0]), ...groups.flat()])].filter(
    (item) => item && (!kind || kind === (item.kind ?? "decision")),
  );
  const records = ordered.slice(offset, offset + limit).map(compact);
  const result = {
    task,
    attention: {
      changed: changed.length,
      contested: contested.length,
      interrupted: interrupted.length,
      openOnCurrentInputs: opportunities.length,
      pendingDecisions: pending.length,
    },
    total: ordered.length,
    records,
  };
  if (offset + limit < ordered.length) result.next = { task: task.id, kind, limit, offset: offset + limit };
  if (warnings.length) result.warnings = warnings.slice(0, 8);
  if (warnings.length > 8) result.warningsOmitted = warnings.length - 8;
  if (!heads.length && !kind)
    result.start = { task: task.id, action: "publish", kind: "intent", id: "aim", title: task.title };
  return result;
}

async function inspect(sql, task, ref) {
  if (typeof ref !== "string" || !ref) throw new Error("Inspect an exact undertaking or current task decision ref.");
  const decision = ref.startsWith("decision:");
  const { heads, selected, decisions } = await undertaking(sql, task, decision ? undefined : ref);
  const record = decision ? decisions.find((item) => item.ref === ref) : selected;
  if (!record) throw new Error(`No such undertaking record or current question on task ${task}: ${ref}.`);
  const current = decision ? ref : (heads.find((item) => item.id === record.id)?.ref ?? null);
  // Explicit direct consumers only. A third-party link isn't a citation by its subject.
  const consumers = await sql(
    `SELECT c.source AS ref,(SELECT current FROM state_revisions WHERE ref=c.source) AS current FROM work_citations c WHERE c.input=? ORDER BY c.source`,
    [ref],
  );
  return { record, current, consumers };
}

function request(input) {
  const { task, action = "read" } = input;
  if (!Number.isSafeInteger(task) || task < 1) throw new Error("Supply a positive task ID.");
  if (typeof action !== "string" || !Object.hasOwn(fields, action))
    throw new Error(`Choose ${Object.keys(fields).join(", ")}.`);
  for (const key of Object.keys(input))
    if (!["action", "task", ...fields[action]].includes(key)) throw new Error(`Unexpected ${key} for ${action}.`);
  return { task, action };
}

export async function main(pi, input) {
  const { task, action } = request(input);
  const sql = queryWith(pi);
  if (action === "read") return read(await undertaking(sql, task), input);
  if (action === "inspect") return inspect(sql, task, input.ref);
  if (action === "publish") return publish(pi, sql, input);
  return transition(pi, sql, input);
}
