// Ordinary task state. Only the model and a tiny sample pointer move.
import { randomUUID } from "node:crypto";
import { classify, boundsValid } from "./rules.mjs";
import { read, replay, wait, history } from "./read.mjs";

function slug(value, field) {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value))
    throw new Error(`${field} needs 1–64 lowercase letters, digits or hyphens, starting with a letter or digit.`);
  return value;
}
function text(value, field, size, optional = false) {
  if (
    typeof value !== "string" ||
    (!optional && !value.trim()) ||
    value.length > size ||
    !value.isWellFormed() ||
    value.includes("\0")
  )
    throw new Error(`${field} needs valid text up to ${size} characters.`);
  return value.trim();
}
function range({ min = null, max = null }) {
  if (!boundsValid({ min, max })) throw new Error("Expected finite bounds or null, with min ≤ max.");
  return { min, max };
}
function fields(input, allowed) {
  const extra = Object.keys(input).filter((key) => !["action", "task", ...allowed.split(" ")].includes(key));
  if (extra.length) throw new Error(`Unexpected field(s): ${extra.join(", ")}.`);
}
function annotations({ refs = [], expected = [] }) {
  if (![refs, expected].every((list) => Array.isArray(list) && list.every((ref) => typeof ref === "string")))
    throw new Error("refs and expected must be arrays of references.");
  return { refs, expected };
}
function receipt(task, { revision, ref, value, refs, created_at: at }) {
  return { task, revision, ref, value, refs, at };
}
function conflict(pins) {
  throw new Error(`Not written; failed expectations: ${pins.join(", ")}. Inspect before retrying.`);
}
async function save(pi, task, write) {
  const result = await pi.state({ scope: `task:${task}`, ...write });
  if (!result.applied) conflict(result.conflicts);
  return receipt(task, result.current);
}

function modelValue(input, previous) {
  const { stream, title = stream, unit, note = "" } = { ...previous, ...input };
  const value = {
    stream,
    title: text(title, "title", 140),
    unit: text(unit, "unit", 40),
    ...range({ ...previous, ...input }),
    note: text(note, "note", 2000, true),
  };
  if (previous && previous.unit !== value.unit) throw new Error("Use a new stream for a different unit.");
  return value;
}

function checkRevision(expected) {
  if (expected !== null && !(Number.isSafeInteger(expected) && expected > 0))
    throw new Error("Use the model revision as expected, or null for a new stream.");
}

async function streamModel(pi, input) {
  const { task, stream, expected = null } = input;
  checkRevision(expected);
  const key = `observatory/stream/${stream}`;
  const scope = `task:${task}`;
  const { current } = await pi.state({ scope, key });
  if ((current?.revision ?? null) !== expected) conflict([`state:${scope}/${key}@${expected ?? "absent"}`]);
  const value = modelValue(input, current?.value);
  const { refs } = annotations({ refs: input.refs === undefined ? current?.refs : input.refs });
  return save(pi, task, { key, value, expected, refs });
}

function transition(previous, { min, max, status }) {
  if (!previous) return "first";
  if (previous.min !== min || previous.max !== max) return "model";
  if (previous.status === status) return "steady";
  return status === "within" ? "recovery" : "crossing";
}

async function sample(pi, input) {
  const { task, stream, reading, id = randomUUID(), note = "" } = input;
  if (!Number.isFinite(reading)) throw new Error("reading needs a finite number.");
  const key = `observatory/sample/${stream}/${slug(id, "id")}`;
  const { refs, expected } = annotations(input);
  const { current: model } = await pi.state({ scope: `task:${task}`, key: `observatory/stream/${stream}` });
  if (!model || model.value?.stream !== stream) throw new Error(`Define stream ${stream} first.`);
  const bounds = range(model.value);
  const status = classify(reading, bounds);
  const point = { stream, id, reading, note: text(note, "note", 2000, true), model: model.ref, ...bounds, status };
  return append(pi, { task, key, model, point, refs, expected });
}

async function previousPoint(pi, task, stream, head) {
  if (!head) return null;
  const key = `observatory/sample/${stream}/${slug(head.value.id, "head id")}`;
  const { current } = await pi.state({ scope: `task:${task}`, key });
  if (!current) throw new Error(`Missing observation for ${head.ref}. Inspect task state.`);
  return current;
}

function retryTip(result, expected, guard) {
  if (expected.includes(guard) || result.conflicts.some((pin) => pin !== guard)) conflict(result.conflicts);
  return result.records[1].current;
}

async function append(pi, { task, key, model, point, refs, expected }) {
  const { stream, id } = point;
  const scope = `task:${task}`;
  const headKey = `observatory/head/${stream}`;
  let { current: head } = await pi.state({ scope, key: headKey });
  // Serialize only against this stream's tip. Retry tip contention, never a
  // model change, external guard failure, ambiguous transport error or ID reuse.
  for (let attempt = 0; attempt < 16; attempt++) {
    const prior = await previousPoint(pi, task, stream, head);
    const value = { ...point, previous: prior?.ref ?? null, transition: transition(prior?.value, point) };
    const result = await pi.state({
      scope,
      expected: [model.ref, ...expected],
      transaction: [
        { key, value, expected: null, refs: [model.ref, ...refs] },
        { key: headKey, value: { stream, id }, expected: head?.revision ?? null },
      ],
    });
    if (result.applied) {
      const [sample, tip] = result.records;
      return { ...receipt(task, sample.current), head: tip.current.ref };
    }
    head = retryTip(result, expected, head?.ref ?? `state:${scope}/${headKey}@absent`);
  }
  throw new Error(`Concurrent readings on ${stream}; not written. Retry with id ${id}.`);
}

async function investigate(pi, input) {
  const { task, sample, id = randomUUID(), note, dispute = false } = input;
  if (typeof dispute !== "boolean") throw new Error("dispute needs a boolean.");
  const { refs, expected } = annotations(input);
  if (typeof sample !== "string" || !sample.startsWith(`state:task:${task}/observatory/sample/`))
    throw new Error("Cite an exact sample ref from this task.");
  const { current } = await pi.state({ ref: sample });
  const stream = slug(current.value.stream, "stream");
  if (current.key !== `observatory/sample/${stream}/${current.value.id}` || !Number.isFinite(current.value.reading))
    throw new Error("Invalid sample.");
  const key = `observatory/investigation/${stream}/${slug(id, "id")}`;
  const value = { stream, id, sample, note: text(note, "note", 3000), dispute };
  return save(pi, task, {
    key,
    value,
    expected: [`state:task:${task}/${key}@absent`, ...expected],
    refs: [sample, ...refs],
  });
}

function trial(pi, input) {
  if (input.min === undefined && input.max === undefined)
    throw new Error("Supply trial min or max (null for no bound).");
  return replay(pi, input, range(input));
}

const actions = {
  read: [read, "stream offset at"],
  stream: [streamModel, "stream title unit min max note expected refs"],
  sample: [sample, "stream reading note refs id expected"],
  investigate: [investigate, "sample note dispute refs id expected"],
  history: [history, "stream before"],
  wait: [wait, "stream after when"],
  replay: [trial, "stream min max at"],
};

export async function main(pi, input) {
  const { task, action = "read", stream } = input;
  if (!Number.isSafeInteger(task) || task <= 0) throw new Error("Choose a positive task ID.");
  if (typeof action !== "string" || !Object.hasOwn(actions, action))
    throw new Error(`Choose an action: ${Object.keys(actions).join(", ")}.`);
  if (stream !== undefined || ["sample", "stream", "replay"].includes(action)) slug(stream, "stream");
  const [run, allowed] = actions[action];
  fields(input, allowed);
  return run(pi, input);
}
