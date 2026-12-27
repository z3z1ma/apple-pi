import { undertakingInputs, undertakingKinds } from "./read.mjs";

function text(raw, name, max) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > max || raw.includes("\0") || !raw.isWellFormed())
    throw new Error(`${name} needs nonblank text up to ${max} characters.`);
  return raw.trim();
}

function citations(raw = []) {
  if (!Array.isArray(raw)) throw new Error("Supply an array of references.");
  return [...new Set(raw.map((item) => text(item, "Reference", 2048)))];
}

const question = /^decision:[1-9]\d*@[1-9]\d*$/;

function dependencies(value, refs) {
  const { pins = [], target, phase } = value;
  const all = [...refs, ...pins, ...(target ? [target] : [])];
  if (new Set(all).size !== all.length)
    throw new Error("List each input only once: refs (track), pins (history) or target (dissent).");
  if (all.length > 128 || (phase === "open" && !value.previous && all.length > 126))
    throw new Error("Too many citations. Leave room for an opportunity’s claim and result.");
  return all;
}

function checkCitations(graph, all) {
  for (const ref of all) {
    if (/^(decision|elicitation):/i.test(ref) && (!question.test(ref) || !graph.get(ref).existsRevision))
      throw new Error(`Cite an existing question revision as decision:N@R, not ${ref}.`);
    if (/^state:/i.test(ref) && !graph.get(ref).revision)
      throw new Error(`Cite an existing state:scope/key@N, not ${ref}.`);
  }
}

// Guard exactly the graph reachable from the supplied revisions, never a
// second evaluation of "latest". The host validates state citations too.
async function guards(sql, refs, all, task, key) {
  if (!all.length) return [];
  const { graph, trace } = await undertakingInputs(sql, all);
  checkCitations(graph, all);
  const { changed, expected } = trace(refs);
  if (changed.length) {
    const { ref, now } = changed[0];
    throw new Error(
      `Recheck ${ref}; now ${now ?? "removed, cancelled or missing"}. Review the new evidence or explicitly pin history.`,
    );
  }
  if (expected.some((ref) => graph.get(ref).scope === `task:${task}` && graph.get(ref).key === key))
    throw new Error(
      `This would immediately invalidate ${key}. Cite the prior version through pins, not a tracked dependency.`,
    );
  if (expected.length > 128) throw new Error("Over 128 guarded inputs. Narrow the evidence; no guards were dropped.");
  return expected;
}

async function save(pi, sql, task, key, prior, value, refs, returning = false) {
  const inputs = dependencies(value, refs);
  // Returning an assignment makes no assertion about its inputs. It must
  // still be possible when one of them has been removed.
  const expected = returning ? [] : await guards(sql, refs, inputs, task, key);
  const { applied, conflicts, records } = await pi.state({
    scope: `task:${task}`,
    ...(expected.length ? { expected } : {}),
    transaction: [{ key, value, expected: prior, refs: inputs }],
  });
  if (!applied) throw new Error(`Recheck ${conflicts.join(", ")} before retrying.`);
  const { current } = records[0];
  return { ref: current.ref, phase: value.phase, changed_by: current.changed_by, refs: current.refs };
}

async function exact(pi, task, ref) {
  const { current } = await pi.state({ ref: text(ref, "ref", 2048) });
  if (current.scope !== `task:${task}` || !current.key.startsWith("undertaking/"))
    throw new Error(`Expected a record on task ${task}.`);
  return current;
}

function ownRecord(actor) {
  return Boolean(actor) && actor === process.env.APPLE_PI_TRAJECTORY;
}

async function replacement(pi, task, key, kind, expected) {
  if (expected === undefined) return null;
  const before = await exact(pi, task, expected);
  if (before.key !== key || before.value?.kind !== kind) throw new Error("Keep id and kind when replacing a record.");
  if (kind === "opportunity" && !["open", "finished"].includes(before.value.phase))
    throw new Error("Release a claim before revising the request.");
  if (kind === "dissent" && !ownRecord(before.changed_by))
    throw new Error("Publish your own response; only the author should revise their dissent.");
  return before.revision;
}

function publication({ kind, title, body, pins, target }) {
  const value = { kind, title: text(title, "title", 300) };
  if (body !== undefined) value.body = text(body, "body", 12000);
  if (kind === "dissent") {
    value.target = text(target, "target", 2048);
    if (!value.target.startsWith("state:") && !question.test(value.target))
      throw new Error("Target an exact state or decision revision.");
  } else if (target !== undefined) throw new Error("Only dissent takes a target.");
  if (kind === "opportunity") value.phase = "open";
  const history = citations(pins);
  if (history.length) value.pins = history;
  if (value.phase && Buffer.byteLength(JSON.stringify(value)) > 12288)
    throw new Error("Keep opportunity details under 12 KiB to leave room for handoffs.");
  return value;
}

export async function publish(pi, sql, input) {
  const { task, id, kind, refs, expected } = input;
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id))
    throw new Error(
      "Choose a stable id of 1–80 lowercase letters, digits and hyphens, starting with a letter or digit.",
    );
  if (!undertakingKinds.includes(kind)) throw new Error(`Choose kind: ${undertakingKinds.join(", ")}.`);
  const key = `undertaking/${id}`;
  const prior = await replacement(pi, task, key, kind, expected);
  return save(pi, sql, task, key, prior, publication(input), citations(refs));
}

async function checkClaim(sql, action, { changed_by, value }) {
  const from = action === "claim" ? "open" : "claimed";
  if (value?.kind !== "opportunity" || value.phase !== from) throw new Error(`Expected an ${from} opportunity.`);
  if (action === "recover") {
    const [unavailable] = await sql("SELECT id FROM trajectories WHERE id=? AND (held OR retired_at IS NOT NULL)", [
      changed_by,
    ]);
    if (!unavailable)
      throw new Error("Recover only a held or retired claimant. Idle is not abandonment; contact them first.");
  } else if (from === "claimed" && !ownRecord(changed_by))
    throw new Error("Only the claimant should finish or release. For held or retired claimants use recover.");
}

function handoff(record, phase, reason, refs) {
  const { value } = record;
  const pins = (value.pins ?? []).filter((input) => input !== value.previous);
  const tracked = record.refs.filter((input) => input !== value.previous && !pins.includes(input));
  const next = {
    kind: value.kind,
    title: value.title,
    body: value.body,
    phase,
    previous: record.ref,
    pins: [...pins, record.ref],
  };
  if (phase === "open" || reason !== undefined) next.reason = text(reason, "reason", 500);
  if (phase === "finished") {
    const outputs = citations(refs);
    if (!outputs.length || outputs.some((input) => record.refs.includes(input)))
      throw new Error("Finish with new result refs, not the original request inputs.");
    next.outputs = outputs;
    tracked.push(...outputs);
  }
  return { next, tracked };
}

export async function transition(pi, sql, { task, action, ref, reason, refs }) {
  const record = await exact(pi, task, ref);
  await checkClaim(sql, action, record);
  const phase = action === "claim" ? "claimed" : action === "finish" ? "finished" : "open";
  const { next, tracked } = handoff(record, phase, reason, refs);
  return save(pi, sql, task, record.key, record.revision, next, tracked, phase === "open");
}
