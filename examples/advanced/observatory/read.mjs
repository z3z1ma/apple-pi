// A cursor cuts across models, readings and commentary, even across calls.
import { classify } from "./rules.mjs";
const page = 8;
function counter(n, name) {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${name} needs a non-negative integer.`);
  return n;
}
async function snapshot(pi, { task, stream, at }) {
  const filter = stream ? { key: `observatory/stream/${stream}` } : { prefix: "observatory/stream" };
  const result = await pi.state({
    scope: `task:${task}`,
    ...filter,
    snapshot: true,
    ...(at === undefined ? {} : { at: counter(at, "at") }),
  });
  if (stream && !result.states.length) throw new Error(`No model for ${stream} at cursor ${result.cursor}.`);
  return result;
}
function excerpt(note) {
  return note?.length > 180 ? `${Array.from(note).slice(0, 175).join("")}…` : note;
}
function brief([ref, at, raw]) {
  const { note, stream: _stream, id: _id, ...detail } = JSON.parse(raw);
  return { ref, at, ...detail, ...(note ? { note: excerpt(note) } : {}) };
}
function nextStep(latest, changed, disputes) {
  if (!latest) return "sample";
  if (changed) return "sample under amended model";
  if (latest.status === "unknown") return "set expectations";
  if (latest.status !== "within") return "investigate exception";
  return disputes ? "review dissent" : "watch";
}
function handoff(model, counts, records) {
  const { stream, title, unit, min, max, note } = model.value;
  const [, samples, investigations, disputes, headId, sampleId, changeId, investigationId, disputeId] = counts;
  const latest = records.get(sampleId);
  const head = records.get(headId);
  const changed = latest && latest.model !== model.ref;
  return {
    stream,
    title,
    unit,
    min,
    max,
    ref: model.ref,
    revision: model.revision,
    ...(note ? { note: excerpt(note) } : {}),
    samples,
    latest: latest ?? null,
    ...(changed ? { underCurrentModel: classify(latest.reading, model.value) } : {}),
    ...(changeId !== sampleId ? { lastChange: records.get(changeId) } : {}),
    investigations,
    disputes,
    ...(investigationId ? { lastInvestigation: records.get(investigationId) } : {}),
    ...(disputeId !== null && disputeId !== investigationId ? { lastDispute: records.get(disputeId) } : {}),
    ...(head ? { expected: [model.ref, head.ref] } : {}),
    next: nextStep(latest, changed, disputes),
  };
}

// Return the most recent evidence of each kind, not all the raw telemetry.
// Last dissent survives later observations and non-disputing commentary.
export async function read(pi, input) {
  const { task, stream, offset = 0 } = input;
  counter(offset, "offset");
  const { states, cursor } = await snapshot(pi, input);
  if (!states.length)
    return { task, cursor, streams: [], next: 'Define a stream: {action:"stream",stream:"p95",unit:"ms",max:100}' };
  const { rows } = await pi.introspect({
    query: `WITH events AS (
    SELECT id, json_extract(value,'$.stream') AS name,
      key GLOB 'observatory/sample/*' AS sample, key GLOB 'observatory/head/*' AS head,
      key GLOB 'observatory/investigation/*' AS investigation,
      json_extract(value,'$.dispute') AS dispute, json_extract(value,'$.transition') AS transition
    FROM state_events WHERE scope=? AND id<=? AND key GLOB 'observatory/*' AND value IS NOT NULL
    ) SELECT name, sum(sample), sum(investigation), count(*) FILTER (WHERE investigation AND dispute),
      max(id) FILTER (WHERE head), max(id) FILTER (WHERE sample),
      max(id) FILTER (WHERE sample AND transition<>'steady'),
      max(id) FILTER (WHERE investigation), max(id) FILTER (WHERE investigation AND dispute)
    FROM events WHERE (? IS NULL OR name=?) GROUP BY name ORDER BY max(id) DESC`,
    params: [`task:${task}`, cursor, stream ?? null, stream ?? null],
  });
  const models = new Map(states.map((model) => [model.value.stream, model]));
  const selected = rows.filter(([name]) => models.has(name)).slice(offset, offset + page);
  const ids = [...new Set(selected.flatMap((row) => row.slice(4)).filter(Boolean))];
  const records = new Map();
  if (ids.length) {
    const result = await pi.introspect({
      query: `SELECT id,ref,created_at,value FROM state_events WHERE id IN (SELECT value FROM json_each(?))`,
      params: [JSON.stringify(ids)],
    });
    for (const [id, ...row] of result.rows) records.set(id, brief(row));
  }
  const streams = selected.map((row) => handoff(models.get(row[0]), row, records));
  return {
    task,
    cursor,
    total: states.length,
    streams,
    ...(offset + page < states.length ? { more: { task, at: cursor, offset: offset + page } } : {}),
  };
}

const publicKeys = `(key GLOB 'observatory/sample/*' OR key GLOB 'observatory/investigation/*' OR key GLOB 'observatory/stream/*')`;
export async function history(pi, { task, stream, before }) {
  const { cursor } = await snapshot(pi, { task, stream });
  const { rows } = await pi.introspect({
    query: `SELECT id,ref,created_at,changed_by,value,
      (SELECT json_group_array(input ORDER BY rowid) FROM work_citations WHERE source=e.ref) AS refs
    FROM state_events e
    WHERE e.scope=? AND id<? AND value IS NOT NULL AND ${publicKeys}
      AND (? IS NULL OR json_extract(value,'$.stream')=?) ORDER BY id DESC LIMIT ?`,
    params: [
      `task:${task}`,
      before === undefined ? cursor + 1 : counter(before, "before"),
      stream ?? null,
      stream ?? null,
      page + 1,
    ],
  });
  const events = rows.slice(0, page).map(([revision, ref, at, by, value, refs]) => ({
    revision,
    ref,
    at,
    by,
    value: JSON.parse(value),
    refs: JSON.parse(refs),
  }));
  return {
    task,
    events,
    ...(rows.length > page ? { more: { task, action: "history", stream, before: events.at(-1).revision } } : {}),
  };
}

// A counterfactual, not a relabelling. Use the same JS comparison as the writer.
export async function replay(pi, input, bounds) {
  const { task, stream } = input;
  const {
    cursor,
    states: [model],
  } = await snapshot(pi, input);
  const counts = { low: 0, within: 0, high: 0, unknown: 0 };
  const examples = [];
  let samples = 0,
    changed = 0,
    before = cursor + 1;
  for (;;) {
    const { rows } = await pi.introspect({
      query: `SELECT id,ref,value FROM state_events e
      WHERE e.scope=? AND key GLOB ? AND id<? AND value IS NOT NULL ORDER BY id DESC LIMIT 512`,
      params: [`task:${task}`, `observatory/sample/${stream}/*`, before],
    });
    for (const [id, ref, raw] of rows) {
      const { reading, status } = JSON.parse(raw);
      const trial = classify(reading, bounds);
      counts[trial]++;
      samples++;
      before = id;
      if (trial === status) continue;
      changed++;
      if (examples.length < page) examples.push({ ref, reading, status, trial });
    }
    if (rows.length < 512) break;
  }
  return {
    task,
    stream,
    cursor,
    model: model.ref,
    unit: model.value.unit,
    trial: bounds,
    samples,
    counts,
    changed,
    examples,
  };
}

const conditions = {
  change: `${publicKeys} AND (key NOT GLOB 'observatory/sample/*' OR json_extract(value,'$.transition')<>'steady')`,
  exception: `key GLOB 'observatory/sample/*' AND json_extract(value,'$.status') IN ('high','low')`,
  recovery: `key GLOB 'observatory/sample/*' AND json_extract(value,'$.transition')='recovery'`,
  dispute: `key GLOB 'observatory/investigation/*' AND json_extract(value,'$.dispute')=1`,
  sample: `key GLOB 'observatory/sample/*'`,
};
export async function wait(pi, { task, stream, after, when = "change" }) {
  if (typeof when !== "string" || !Object.hasOwn(conditions, when))
    throw new Error(`Choose when: ${Object.keys(conditions).join(", ")}.`);
  // Allow waiting even before a stream exists. Validate supplied cursors on this host.
  const { cursor } = await pi.state({
    scope: `task:${task}`,
    key: "observatory",
    snapshot: true,
    ...(after === undefined ? {} : { at: counter(after, "after") }),
  });
  const query = {
    sql: `SELECT id AS revision,ref,json_extract(value,'$.status') AS status,
    json_extract(value,'$.transition') AS transition FROM state_events e
    WHERE e.scope=? AND id>? AND value IS NOT NULL AND ${conditions[when]}
    AND (? IS NULL OR json_extract(value,'$.stream')=?) ORDER BY id LIMIT 1`,
    params: [`task:${task}`, cursor, stream ?? null, stream ?? null],
  };
  return { task, after: cursor, select: { events: [{ query }] } };
}
