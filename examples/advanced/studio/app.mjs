import { randomBytes } from "node:crypto";
import { population, studioFields, studioId, studioList, studioTargets } from "./read.mjs";

const unique = (items) => [...new Set(items)];
const parents = (entry) => Object.keys(entry.parents ?? {});
const pin = ({ id, ref }) => ({ id, ref });
const byline = ({ id, ref, changed_by }) => ({ id, ref, by: changed_by });
const excerpt = (s, n = 180) => (s.length <= n ? s : `${s.slice(0, n).toWellFormed()}…`);

function candidate(entries, id) {
  const hit = entries.find((e) => e.id === id && e.action === "candidate");
  if (!hit) throw new Error(`No usable candidate '${id}'. Read the studio for ids and skipped entries.`);
  return hit;
}

async function snapshot(pi, task, at) {
  const { states, cursor } = await pi.state({ scope: `task:${task}`, prefix: "studio", snapshot: true, at });
  return { cursor, ...population(states) };
}

async function publish(pi, { task, refs = [], expected = [], ...value }) {
  if (value.id === undefined && value.action !== "candidate") value.id = randomBytes(8).toString("hex");
  const targets = studioTargets(value);
  const checkRef = (ref) => {
    if (typeof ref !== "string" || !ref.trim()) throw new Error("Use nonempty reference strings.");
  };
  studioList(refs, "refs", 0, 128, checkRef);
  studioList(expected, "expected", 0, 128, checkRef);
  let pins = [];
  if (targets.length) {
    const { entries } = await snapshot(pi, task);
    pins = targets.map((id) => candidate(entries, id).ref);
  }
  // One insert, checked against the same candidates we read; no mutable
  // population slot for independent variations to overwrite or contend on.
  const { applied, records, conflicts } = await pi.state({
    scope: `task:${task}`,
    expected: pins.length || expected.length ? unique([...pins, ...expected]) : undefined,
    transaction: [{ key: `studio/${value.id}`, value, expected: null, refs: unique([...pins, ...refs]) }],
  });
  const { current } = records[0];
  if (!applied) {
    if (current) throw new Error(`Id '${value.id}' is taken: ${current.ref}. Inspect it or choose a new id.`);
    throw new Error(`Not published. Recheck: ${conflicts.join(", ")}.`);
  }
  return { task, action: value.action, id: value.id, ref: current.ref, by: current.changed_by, refs: current.refs };
}

// Walk state citations once, even through a diamond. Use the same cut as the
// population, not whatever happens to be current when this second call runs.
async function changes(pi, rows, cursor) {
  if (!rows.length) return [];
  const { rows: moved } = await pi.introspect({
    query: `WITH RECURSIVE seen(ref) AS (
      SELECT value FROM json_each(?) UNION
      SELECT input FROM seen JOIN work_citations ON source=ref WHERE input GLOB 'state:*'
    )
    SELECT source.ref, i.input, h.ref, h.value IS NULL
    FROM seen CROSS JOIN work_citations i ON i.source=seen.ref JOIN state_events source ON source.ref=i.source
    JOIN state_events input ON input.ref=i.input
    JOIN state_events h ON h.id=(SELECT max(id) FROM state_events
      WHERE scope=input.scope AND key=input.key AND id<=?)
    WHERE h.id<>input.id ORDER BY source.id DESC, i.input`,
    params: [JSON.stringify(rows.map((e) => e.ref)), cursor],
  });
  return moved.map(([citedBy, input, head, deleted]) => ({
    citedBy,
    input,
    ...(deleted ? { current: null, removedAt: head } : { current: head }),
  }));
}

function preview(e) {
  const base = byline(e);
  switch (e.action) {
    case "candidate":
      return { ...base, title: e.title, idea: excerpt(e.idea), parents: parents(e) };
    case "brief":
      return { ...base, title: e.title, idea: excerpt(e.idea, 350), lenses: e.lenses };
    case "critique":
      return { ...base, candidate: e.candidate, lens: e.lens, stance: e.stance, note: excerpt(e.note) };
    case "selection":
      return { ...base, purpose: e.purpose, candidates: e.candidates, note: excerpt(e.note) };
  }
}

function crossedParents(candidates) {
  const crosses = new Map();
  for (const c of candidates) {
    const ids = parents(c);
    for (const id of ids) {
      if (!crosses.has(id)) crosses.set(id, new Set());
      for (const other of ids) crosses.get(id).add(other);
    }
  }
  return crosses;
}

function latestByCandidate(voices, stance) {
  const result = new Map();
  for (const r of voices) if (r.stance === stance && !result.has(r.candidate)) result.set(r.candidate, r.ref);
  return result;
}

// Two readings of the same lens can suggest a tension within one candidate
// or an experiment across candidates. Neither is a verdict or a score.
function contrasts(reviews, candidates) {
  const tension = [],
    borrow = [];
  const byLens = Map.groupBy(reviews, (r) => r.lens);
  const crosses = crossedParents(candidates);
  for (const [lens, voices] of byLens) {
    const strengths = latestByCandidate(voices, "strength");
    const donors = [...strengths.keys()];
    for (const [id, ref] of latestByCandidate(voices, "risk")) {
      if (strengths.has(id)) tension.push({ candidate: id, lens, risk: ref, strength: strengths.get(id) });
      const donor = donors.find((other) => other !== id && !crosses.get(id)?.has(other));
      if (donor) borrow.push({ lens, candidate: id, risk: ref, from: donor, strength: strengths.get(donor) });
    }
  }
  return { tension: tension.slice(0, 4), borrow: borrow.slice(0, 4) };
}

function reviewGaps(candidate, critique, brief) {
  const reviewed = Map.groupBy(critique, (e) => e.candidate);
  const gaps = [];
  for (const { id } of candidate) {
    const notes = reviewed.get(id) ?? [];
    const missing = brief[0]?.lenses?.filter((lens) => !notes.some((r) => r.lens === lens));
    if (!notes.length || missing?.length) gaps.push({ candidate: id, unreviewed: !notes.length, missing });
  }
  return gaps.slice(0, 4);
}

function overview(entries) {
  const { brief = [], candidate = [], critique = [], selection = [] } = Object.groupBy(entries, (e) => e.action);
  return {
    totals: {
      briefs: brief.length,
      candidates: candidate.length,
      critiques: critique.length,
      selections: selection.length,
    },
    briefs: brief.slice(0, 2).map(preview),
    candidates: candidate.slice(0, 8).map(preview),
    critiques: critique.slice(0, 5).map(preview),
    selections: selection.slice(0, 3).map(preview),
    ...contrasts(critique, candidate),
    gaps: reviewGaps(candidate, critique, brief),
    next:
      candidate.length === 0
        ? "Publish a candidate with action, id, title and idea. A brief is optional."
        : "Read by id for full evidence, compare with ids, or read with after:0 for all entries in pages.",
  };
}

// A newest-first scan encounters each child before its parents. A reverse
// scan traces all variations, including recombinations with outside work.
function lineage(candidates, ids, ancestors) {
  const seen = new Set(ids);
  const result = [];
  for (const e of ancestors ? candidates : candidates.toReversed()) {
    if (ancestors ? !seen.has(e.id) : !parents(e).some((id) => seen.has(id))) continue;
    if (!ids.includes(e.id)) result.push({ ...pin(e), title: e.title, parents: e.parents });
    if (ancestors) for (const id of parents(e)) seen.add(id);
    else seen.add(e.id);
  }
  return result;
}

function details(entries, ids, comparing) {
  const {
    brief = [],
    candidate: population = [],
    critique = [],
    selection = [],
  } = Object.groupBy(entries, (e) => e.action);
  const selected = ids.map((id) => candidate(entries, id));
  const reviews = critique.filter((e) => ids.includes(e.candidate));
  const selections = selection.filter((e) => e.candidates.some((id) => ids.includes(id)));
  const base = { ancestors: lineage(population, ids, true), variations: lineage(population, ids, false), selections };
  if (!comparing) return { entry: selected[0], ...base, critiques: reviews };
  const dimensions = unique(selected.flatMap((e) => Object.keys(e.traits ?? {})));
  const voices = Map.groupBy(reviews, (r) => r.lens);
  const lenses = unique([...(brief[0]?.lenses ?? []), ...voices.keys()]);
  return {
    ...base,
    candidates: selected.map((e) => ({
      ...byline(e),
      title: e.title,
      idea: e.idea,
      parents: e.parents,
      sample: e.sample && excerpt(e.sample, 500),
    })),
    traits: dimensions.map((dimension) => ({
      dimension,
      values: Object.fromEntries(
        selected.map(({ id, traits }) => [id, traits && Object.hasOwn(traits, dimension) ? traits[dimension] : null]),
      ),
    })),
    latestBrief: brief[0] && preview(brief[0]),
    lenses: lenses.map((lens) => {
      const notes = voices.get(lens) ?? [];
      return { lens, voices: notes.map(preview), missing: ids.filter((id) => !notes.some((r) => r.candidate === id)) };
    }),
    ...contrasts(reviews, population),
    expected: selected.map((e) => e.ref),
  };
}

function since(entries, after, cursor) {
  if (!Number.isSafeInteger(after) || after < 0 || after > cursor)
    throw new Error("after must be a past state cursor or 0.");
  const events = entries.filter((e) => e.revision > after).reverse();
  const page = events.slice(0, 20);
  return {
    entries: page.map((e) => ({ action: e.action, ...preview(e) })),
    nextAfter: events.length > page.length ? page.at(-1).revision : cursor,
    more: events.length > page.length,
  };
}

function checkRead(input, comparing) {
  const { ids, id, after, at } = input;
  studioFields(input, ["task", "action", "at", ...(comparing ? ["ids"] : ["id", "after"])]);
  if (comparing) studioList(ids, "ids", 2, 8);
  if (id !== undefined) studioId(id);
  if (at !== undefined && (!Number.isSafeInteger(at) || at < 0)) throw new Error("Use a state cursor for at.");
  if (after !== undefined && id !== undefined) throw new Error("Read by id or after, not both.");
}

function readReport(entries, cursor, id, ids) {
  if (!ids && id === undefined) return { report: overview(entries), sources: entries };
  if (!ids) {
    const entry = entries.find((e) => e.id === id);
    if (!entry) throw new Error(`No usable studio entry '${id}' at ${cursor}. Read for ids and warnings.`);
    if (entry.action !== "candidate") return { report: { entry }, sources: [entry] };
  }
  const focus = ids ?? [id];
  const report = details(entries, focus, !!ids);
  const sources = [...entries.filter((e) => focus.includes(e.id) || focus.includes(e.candidate)), ...report.selections];
  return { report, sources };
}

export async function main(pi, input) {
  const { task, action = "read", at, id, ids, after } = input;
  if (!Number.isSafeInteger(task) || task <= 0) throw new Error("Choose a positive task number.");
  if (action !== "read" && action !== "compare") return publish(pi, input);
  const comparing = action === "compare";
  checkRead(input, comparing);
  const { cursor, entries, warnings } = await snapshot(pi, task, at);
  const meta = { task, cursor, warnings: warnings.slice(0, 8), moreWarnings: Math.max(0, warnings.length - 8) };
  if (after !== undefined) return { ...meta, ...since(entries, after, cursor) };
  const { report, sources } = readReport(entries, cursor, id, ids);
  const changed = await changes(pi, sources, cursor);
  return { ...meta, ...report, changedInputs: changed.slice(0, 20), moreChanges: Math.max(0, changed.length - 20) };
}
