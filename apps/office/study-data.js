// A catalogue is not evidence. Resolve every opening from an immutable host
// record, including items carried in the bag or rediscovered from a quote.
// One named text field per manuscript keeps offsets meaningful: no generated
// headers, mutable task titles, decision answers, arbitrary JSON or file reads.
const state = "state_events WHERE scope='workspace' AND key=?1";
const result = `CASE WHEN json_type(c.result)='text' THEN 'result'
  WHEN json_type(c.result,'$.summary')='text' THEN 'result.summary' END`;
const resultBody = `CASE WHEN json_type(c.result)='text' THEN c.result->>'$' ELSE c.result->>'$.summary' END`;
const authored = `json_type(c.metadata,'$.message')='text' AND trim(c.metadata->>'$.message') NOT IN ('','Finished.')`;
const sources = [
  {
    kind: "ideas",
    pattern: /^state:workspace\/(ideas\/[a-z0-9][a-z0-9-]{0,79})@([1-9]\d*)$/,
    history: state,
    select: `SELECT ref,created_at stamp,changed_by agent,value->>'$.title' title,
      'markdown' field,value->>'$.markdown' body FROM ${state}
      AND octet_length(value)<=524288 AND value->>'$.format'='idea/2'
      AND json_type(value,'$.markdown')='text' AND json_type(value,'$.title')='text'`,
  },
  {
    kind: "direction",
    pattern: /^state:workspace\/(direction\/(?:proposal|inquiry|live)\/[a-z0-9][a-z0-9-]{0,63})@([1-9]\d*)$/,
    history: state,
    select: `SELECT ref,created_at stamp,changed_by agent,value->>'$.body.title' title,
      'body.statement' field,value->>'$.body.statement' body FROM ${state}
      AND EXISTS (SELECT 1 FROM direction_editions WHERE revision=state_events.id)
      AND octet_length(value)<=524288 AND json_type(value,'$.body.statement')='text'`,
  },
  {
    kind: "decisions",
    pattern: /^decision:([1-9]\d*)@([1-9]\d*)$/,
    history: "decision_revisions WHERE decision_id=?1",
    ordinal: "revision",
    select: `SELECT 'decision:'||decision_id||'@'||revision ref,created_at stamp,
      CASE WHEN author->>'$.kind'='agent' THEN author->>'$.id' END agent,spec->>'$.title' title,
      CASE WHEN nullif(spec->>'$.description','') IS NULL THEN 'title' ELSE 'description' END field,
      coalesce(nullif(spec->>'$.description',''),spec->>'$.title') body
      FROM decision_revisions WHERE decision_id=?1 AND octet_length(spec)<=524288
      AND EXISTS (SELECT 1 FROM elicitations WHERE id=?1 AND target_person IS NULL)`,
  },
  {
    kind: "board",
    pattern: /^task:([1-9]\d*)@([1-9]\d*)$/,
    history: "task_status WHERE task_id=?1 AND status='closed'",
    select: `SELECT 'task:'||task_id||'@'||id ref,created_at stamp,changed_by agent,
      'Task #'||task_id||' · '||c.outcome title,${result} field,
      ${resultBody} body
      FROM task_status CROSS JOIN task_completion_details c ON c.status_id=id
      WHERE task_id=?1 AND status='closed' AND octet_length(c.result)<=524288`,
  },
  {
    kind: "work",
    pattern: /^run:([1-9]\d*)$/,
    select: `SELECT 'run:'||r.id ref,r.ended_at stamp,r.trajectory_id agent,'Run #'||r.id title,
      CASE WHEN ${authored} THEN 'metadata.message' ELSE ${result} END field,
      CASE WHEN ${authored} THEN c.metadata->>'$.message' ELSE ${resultBody} END body
      FROM coordination_runs r CROSS JOIN run_completions c ON c.run_id=r.id
      WHERE r.id=?1 AND r.ended_at IS NOT NULL AND octet_length(c.metadata)<=524288
      AND (octet_length(c.result)<=524288 OR (${authored}))
      AND NOT EXISTS (SELECT 1 FROM supervisors WHERE trajectory_id=r.trajectory_id)`,
  },
  {
    kind: "observations",
    pattern: /^observation:([1-9]\d*)$/,
    select: `SELECT 'observation:'||id ref,created_at stamp,author_id agent,subject title,'body' field,body
      FROM observations WHERE id=?1`,
  },
];

function address(ref) {
  if (typeof ref !== "string" || ref.length > 160) return;
  for (const source of sources) {
    const match = source.pattern.exec(ref);
    if (!match) continue;
    const params = match.slice(1);
    if (params.some((part) => /^\d+$/.test(part) && !Number.isSafeInteger(Number(part)))) return;
    return { source, params };
  }
}

export const isSourceRef = (ref) => !!address(ref);

// Seek both sides of the selected edition by key. State revision IDs are
// global, so subtracting one or looking at today's head would be incorrect.
function constraint({ history, ordinal = "id" }, adjacent) {
  if (!history) return "";
  if (!adjacent) return ` AND ${ordinal}=?2`;
  return ` AND ${ordinal} IN (
    SELECT * FROM (SELECT ${ordinal} FROM ${history} AND ${ordinal}<=?2 ORDER BY ${ordinal} DESC LIMIT 24)
    UNION ALL SELECT * FROM (SELECT ${ordinal} FROM ${history} AND ${ordinal}>?2 ORDER BY ${ordinal} LIMIT 12)
  )`;
}

const clip = (s, n) => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, "");
function card(source, row, limit, exact) {
  const { ref, agent, stamp, field } = row;
  const body = clip(row.body, limit),
    excerpt = row.body.length > limit,
    versioned = !!source.history;
  const subtitle = [
    versioned && `Edition ${ref.split("@").at(-1)}`,
    field,
    stamp && new Date(stamp).toLocaleString(),
    excerpt && "Excerpt",
  ]
    .filter(Boolean)
    .join(" · ");
  const title = row.title || body.trim().split("\n", 1)[0] || ref;
  return {
    kind: source.kind,
    ref,
    field,
    title: clip(title, 250),
    subtitle,
    body,
    agents: agent ? [agent] : [],
    versioned,
    excerpt,
    sourceRead: exact,
  };
}

function matchesEdition(row, ref, adjacent) {
  if (row.ref === ref) return true;
  if (!adjacent || !isSourceRef(row.ref)) return false;
  return row.ref.split("@", 1)[0] === ref.split("@", 1)[0];
}

async function fetchCards(ref, adjacent) {
  const pinned = address(ref);
  if (!pinned) throw Error("Use an exact idea, direction, question, task completion, observation or run reference.");
  const { source, params } = pinned;
  if (adjacent && !source.history) return [];
  if (!window.applePi?.sql) throw Error("Open in Apple Pi to read the original.");
  const limit = adjacent ? 400 : 64000;
  const query = `SELECT ref,stamp,agent,field,substr(title,1,250) title,substr(body,1,${limit + 1}) body
    FROM (${source.select}${constraint(source, adjacent)}) WHERE field IS NOT NULL AND typeof(body)='text'
    AND instr(body,char(0))=0`;
  const rows = await window.applePi.sql(query, params);
  const cards = rows
    .filter((row) => matchesEdition(row, ref, adjacent) && (row.body.length > limit || row.body.trim()))
    .map((row) => card(source, row, limit, !adjacent));
  if (!cards.some((item) => item.ref === ref)) throw Error("No readable text at that exact reference.");
  return cards;
}

async function resolve(ref) {
  const [paper] = await fetchCards(ref, false);
  return paper;
}
async function versions(ref) {
  const cards = await fetchCards(ref, true);
  const revision = (c) => Number(c.ref.split("@").at(-1));
  return cards.sort((a, b) => revision(b) - revision(a)).slice(0, 24);
}

export function createSources(api) {
  function list() {
    const catalogue = new Map();
    for (const item of [...api.getBag(), ...api.shelf()]) {
      if (!item || item.local || catalogue.has(item.ref)) continue;
      const pinned = address(item.ref);
      if (!pinned) continue;
      catalogue.set(item.ref, {
        ...item,
        body: typeof item.body === "string" ? item.body : "",
        kind: pinned.source.kind,
        versioned: !!pinned.source.history,
        excerpt: true,
        sourceRead: false,
      });
    }
    return [...catalogue.values()];
  }
  return { list, resolve, versions };
}
