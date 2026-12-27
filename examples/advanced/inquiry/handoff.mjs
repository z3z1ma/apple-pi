import { inquiryAdvances, parents } from "./read.mjs";

// Never infer a vote from a reading, or a reading from a measurement.
const clip = (s, n = 180) => (s.length > n ? `${s.slice(0, n).toWellFormed()}…` : s);
const pin = ({ value, ref }) => ({ id: value.id, ref });
const newest = (a, b) => b.revision - a.revision;

async function authors(pi, events) {
  const ids = [...new Set(events.map((s) => s.changed_by).filter(Boolean))];
  const { rows } = await pi.introspect({
    query: `SELECT id,name FROM trajectories WHERE id IN (SELECT value FROM json_each(?))`,
    params: [JSON.stringify(ids)],
  });
  const names = new Map(rows);
  const duplicates = Map.groupBy(rows, ([, name]) => name);
  return ({ changed_by: id }) => {
    if (!id) return "workspace";
    const name = names.get(id);
    return duplicates.get(name)?.length > 1 ? `${name}/${id}` : (name ?? id);
  };
}

// Resolve direct state inputs at the same cut as the ledger, including removals.
async function advances(pi, events, cursor) {
  const { rows } = await pi.introspect({
    query: inquiryAdvances,
    params: [cursor, JSON.stringify(events.map((e) => e.ref))],
  });
  return rows.map(([event, cited, current, at]) => ({ event, cited, current, at }));
}

function waitFor({ scope, prefix, cursor, events }) {
  const wait = [{ state: { scope, prefix, after: cursor } }];
  const internal = new Set(events.map((e) => e.ref));
  if (events.some((e) => e.refs.some((ref) => ref.startsWith("state:") && !internal.has(ref)))) {
    wait.push({
      query: {
        sql: `SELECT i.input,e.id FROM state_current s JOIN work_citations i ON i.source=s.ref
          JOIN state_events p ON p.ref=i.input JOIN state_events e ON e.scope=p.scope AND e.key=p.key
          WHERE s.scope=? AND s.key GLOB ? AND e.id>? LIMIT 1`,
        params: [scope, `${prefix}/*`, cursor],
      },
    });
  }
  return { events: wait };
}

async function changes(pi, { scope, prefix, cursor }, since) {
  const { rows } = await pi.introspect({
    query: `SELECT ref,id,value IS NULL,substr(value->>'$.text',1,181) FROM state_events
      WHERE scope=? AND key GLOB ? AND id>? AND id<=? ORDER BY id LIMIT 17`,
    params: [scope, `${prefix}/*`, since, cursor],
  });
  return {
    since,
    changes: rows
      .slice(0, 16)
      .map(([ref, , removed, text]) => (removed ? { ref, removed: true } : { ref, text: clip(text ?? "") })),
    ...(rows.length > 16 && { continueSince: rows[15][1] }),
  };
}

// Only stances have replacement semantics. Keep conflicting readings, even
// from the same author. A difference of position is not a confidence score.
function compare(events) {
  const readings = new Map(),
    latest = new Map(),
    previous = new Map();
  for (const event of events) {
    const v = event.value;
    if (v.action === "interpret") {
      const pair = `${v.observation}/${v.explanation}`;
      if (!readings.has(pair)) readings.set(pair, []);
      readings.get(pair).push(event);
    }
    if (v.action === "stance") {
      const key = `${event.changed_by}/${v.explanation}`;
      if (latest.has(key)) previous.set(event.ref, latest.get(key));
      latest.set(key, event);
    }
  }
  const stances = [...latest.values()].sort(newest);
  const dissent = [];
  function contrast(group, pair) {
    const views = new Map(group.map((s) => [s.value.effect ?? s.value.position, s]));
    if (views.size > 1) dissent.push({ ...pair, views });
  }
  for (const group of readings.values()) {
    const { observation, explanation } = group[0].value;
    contrast(group, { observation, explanation });
  }
  for (const [explanation, group] of Map.groupBy(stances, (e) => e.value.explanation)) {
    contrast(group, { explanation });
  }
  return { readings, stances, previous, dissent };
}

function opportunities({ explanations, observations, experiments, readings, dissent, changed, results }) {
  const next = [];
  if (changed.length) next.push({ why: "Cited state moved; compare before reusing", ...changed[0] });
  if (dissent.length)
    next.push({
      why: "What would distinguish these readings?",
      refs: [...dissent[0].views.values()].map((s) => s.ref),
    });
  if (!explanations.length) next.push({ action: "explain", why: "No explanations yet" });
  for (const observation of observations) {
    const missing = explanations.find((e) => !readings.has(`${observation.value.id}/${e.value.id}`));
    if (missing) {
      next.push({
        action: "interpret",
        observation: observation.value.id,
        explanation: missing.value.id,
        why: "Unexamined pairing",
      });
      break;
    }
  }
  const pending = experiments.find((e) => !results.has(e.value.id));
  if (pending) next.push({ action: "observe", experiment: pending.value.id, why: "No linked result yet" });
  if (explanations.length > 1 && !experiments.some((e) => new Set(Object.values(e.value.predictions)).size > 1))
    next.push({ action: "experiment", why: "No experiment states contrasting predictions" });
  return next;
}

function focus(events, changed, by, take) {
  const { readings, stances, previous, dissent } = compare(events);
  const groups = Map.groupBy(events.toReversed(), (s) => s.value.action);
  const observations = groups.get("observe") ?? [],
    explanations = groups.get("explain") ?? [],
    experiments = groups.get("experiment") ?? [];
  const results = Map.groupBy(observations, (s) => s.value.experiment);
  const brief = (s) => ({ ...pin(s), by: by(s), text: clip(s.value.text) });
  const pins = new Map(events.map((s) => [s.value.id, s.ref]));
  const sources = (s) => {
    const structural = parents(s.value).map((id) => pins.get(id));
    return s.refs.filter((ref) => !structural.includes(ref));
  };
  return {
    question: events[0].value.question,
    ref: events[0].ref,
    text: clip(events[0].value.text, 350),
    next: opportunities({ explanations, observations, experiments, readings, dissent, changed, results }),
    dissent: take("dissent", dissent).map(({ views, ...pair }) => ({
      ...pair,
      contrasts: [...views].map(([view, s]) => ({
        view,
        by: by(s),
        ref: s.ref,
      })),
    })),
    explanations: take("explanations", explanations).map((s) => ({
      ...brief(s),
      ...(s.value.falsifier && { falsifier: clip(s.value.falsifier) }),
    })),
    experiments: take("experiments", experiments).map((s) => ({
      ...brief(s),
      predictions: Object.fromEntries(
        take("predictions", Object.entries(s.value.predictions), 4).map(([id, text]) => [id, clip(text, 96)]),
      ),
      results: take("results", results.get(s.value.id) ?? [], 5).map((o) => o.value.id),
    })),
    observations: take("observations", observations).map((s) => ({
      ...brief(s),
      experiment: s.value.experiment,
      sources: take("sources", sources(s), 3),
    })),
    interpretations: take("interpretations", groups.get("interpret") ?? []).map((s) => ({
      ...brief(s),
      observation: s.value.observation,
      explanation: s.value.explanation,
      effect: s.value.effect,
    })),
    stances: take("stances", stances).map((s) => {
      const prior = previous.get(s.ref);
      return {
        ...brief(s),
        explanation: s.value.explanation,
        position: s.value.position,
        basis: take("basis", s.value.basis, 5),
        ...(prior && { previous: { position: prior.value.position, ref: prior.ref } }),
      };
    }),
  };
}

export async function handoff(pi, snapshot, since) {
  const { task, question, cursor, events, detached } = snapshot;
  const omitted = {};
  function take(key, list, limit = 6) {
    if (list.length > limit) omitted[key] = (omitted[key] ?? 0) + list.length - limit;
    return list.slice(0, limit);
  }
  const changed = await advances(pi, events, cursor);
  const groups = [...Map.groupBy(events, (s) => s.value.question).values()].sort((a, b) => newest(a.at(-1), b.at(-1)));
  const result = { task, cursor, select: waitFor(snapshot) };
  if (since !== undefined) Object.assign(result, await changes(pi, snapshot, since));
  if (changed.length) result.advancedInputs = take("advancedInputs", changed);
  if (detached.length)
    result.detached = take("detached", detached).map(({ state, reason }) => ({ ref: state.ref, reason }));
  if (groups.length === 1) Object.assign(result, focus(events, changed, await authors(pi, events), take));
  else if (!groups.length) {
    result.question = question;
    result.next = detached.length
      ? "Inspect detached records and their original pins."
      : "Start with ask: supply question (ID) and text.";
  } else {
    result.questions = take("questions", groups, 12).map((group) => ({
      question: group[0].value.question,
      ref: group[0].ref,
      text: clip(group[0].value.text),
      events: group.length,
      last: group.at(-1).ref,
      differences: compare(group).dissent.length,
    }));
    result.next = "Pass question for the evidence and competing readings.";
  }
  if (Object.keys(omitted).length)
    Object.assign(result, {
      omitted,
      more: "Use since:0 and continueSince to page event refs, or inspect by question and id.",
    });
  return result;
}

export async function inspect(pi, snapshot, id) {
  const { task, question, cursor, events, detached } = snapshot;
  const key = `inquiry/${question}/${id}`;
  const invalid = detached.find(({ state }) => state.key === key);
  const event = invalid?.state ?? events.find((s) => s.key === key);
  if (!event) throw new Error(`No event at ${key}.`);
  const replies = events.filter((s) => s.refs.includes(event.ref)).reverse();
  const by = await authors(pi, [event, ...replies]);
  return {
    task,
    question,
    cursor,
    event,
    by: by(event),
    detached: invalid?.reason,
    advancedInputs: await advances(pi, [event], cursor),
    replies: replies
      .slice(0, 20)
      .map((s) => ({ ...pin(s), by: by(s), action: s.value.action, text: clip(s.value.text) })),
    ...(replies.length > 20 && { moreReplies: replies.length - 20 }),
  };
}
