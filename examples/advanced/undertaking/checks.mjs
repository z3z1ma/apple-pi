// Small composable pieces for scripts that need more than a handoff.
import { isDeepStrictEqual } from "node:util";
import { undertakingInputs } from "./read.mjs";

export function queryWith(pi) {
  return async (query, params) => {
    const { columns, rows } = await pi.introspect({ query, params });
    return rows.map((row) => Object.fromEntries(columns.map((name, i) => [name, row[i]])));
  };
}

function matches(value, match) {
  if (match === undefined) return true;
  if (!match || typeof match !== "object" || Array.isArray(match)) throw new Error("match needs an object.");
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.entries(match).every(([k, v]) => Object.hasOwn(value, k) && isDeepStrictEqual(value[k], v))
  );
}

async function readHead(pi, { task, key, use }) {
  if (!key) throw new Error("Specify task and key or an exact pin.");
  const { current } = await pi.state({ scope: `task:${task}`, key });
  if (!current) return { current, status: "missing" };
  const { trace } = await undertakingInputs(queryWith(pi), [current.ref]);
  const reading = { current, ...trace([current.ref]) };
  if (use !== undefined && current.ref !== use) {
    const { current: accepted } = await pi.state({ ref: use });
    if (accepted.scope !== `task:${task}` || accepted.key !== key)
      throw new Error("Accepted revision belongs to another source.");
    reading.changed.unshift({ ref: use, now: current.ref });
  }
  return reading;
}

async function readPin(pi, { task, key, use, match, pin }) {
  if ([task, key, use].some((x) => x !== undefined)) throw new Error("Use pin instead of task/key/use.");
  const { current } = await pi.state({ ref: pin });
  return { current, status: matches(current.value, match) ? "ready" : "mismatch", expected: [] };
}

// Read a head for review by default. Opt into accepting an exact revision
// (use), matching a value (match), or deliberately freezing history (pin).
export async function inspect(pi, rule) {
  const { use, match, pin } = rule;
  for (const field of Object.keys(rule))
    if (!["task", "key", "use", "match", "pin"].includes(field)) throw new Error(`Unknown input rule: ${field}.`);
  if (pin !== undefined) return readPin(pi, rule);
  const reading = await readHead(pi, rule);
  if (!reading.current) return reading;
  if (reading.changed.length) return { ...reading, status: "recheck" };
  if (!matches(reading.current.value, match)) return { ...reading, status: "mismatch" };
  return { ...reading, status: use === undefined && match === undefined ? "review" : "ready" };
}

// For host writes like pi.record and pi.task. Never refresh an input after
// the reasoning that depended on it: fail if it changed in the meantime.
export function guard(...readings) {
  const blocked = readings.find((r) => r.status !== "ready");
  if (blocked) throw new Error(`Input not ready: ${blocked.status}.`);
  const expected = [...new Set(readings.flatMap((r) => r.expected))];
  return {
    refs: [...new Set(readings.map((r) => r.current.ref))],
    ...(expected.length ? { expected } : {}),
  };
}

// One advisory response per host-attributed agent per exact state revision.
// A vote is evidence of agent opinion, never a human decision or a lease.
export async function vote(pi, task, proposal, position) {
  if (!["accept", "object"].includes(position)) throw new Error("Choose accept or object.");
  const actor = process.env.APPLE_PI_TRAJECTORY;
  if (!actor) throw new Error("Vote from an agent shell.");
  const { current } = await pi.state({ ref: proposal });
  const key = `undertaking-votes/${current.revision}/${actor}`;
  const { current: prior } = await pi.state({ scope: `task:${task}`, key });
  const result = await pi.state({
    scope: `task:${task}`,
    key,
    expected: prior?.revision ?? null,
    value: { position },
    refs: [proposal],
  });
  if (!result.applied) throw new Error("Vote raced; read the current ballot.");
  return result.current;
}

export function quorum(task, proposal, minimum) {
  if (!Number.isSafeInteger(minimum) || minimum < 1) throw new Error("Choose a positive quorum.");
  return {
    query: {
      sql: `SELECT count(DISTINCT s.changed_by) AS votes FROM state_current s
    JOIN work_citations i ON i.source=s.ref JOIN state_events p ON p.ref=i.input
    WHERE s.scope=? AND p.ref=?
    AND s.key='undertaking-votes/'||p.id||'/'||s.changed_by
    AND json_extract(s.value,'$.position')='accept' HAVING votes>=?`,
      params: [`task:${task}`, proposal, minimum],
    },
  };
}
