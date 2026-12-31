// Each source is a single bounded read, including the timestamp. The extra
// record distinguishes a full page from a window into a longer history.
const limit = 100;
const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now') stamp";
const tasks = `WITH latest AS MATERIALIZED (
  SELECT id FROM tasks ORDER BY id DESC LIMIT ${limit + 1}
)`;
const budgets = `WITH latest AS MATERIALIZED (
  SELECT task_id FROM task_budgets WHERE usd IS NOT NULL OR responses IS NOT NULL
    OR max_active_commands IS NOT NULL OR max_concurrent_runs IS NOT NULL
  ORDER BY task_id DESC LIMIT ${limit + 1}
)`;

export const sources = [
  {
    id: "agents",
    label: "Agent usage",
    summary: "Responses, cost & tokens",
    description: `Up to ${limit} agents by lifetime responses, including retired agents. Own usage only. Known USD excludes unpriced responses.`,
    fields: [
      "Agent",
      "Responses",
      "Known USD",
      "Unpriced",
      "Input",
      "Output",
      "Cache read",
      "Cache write",
      "Retired",
      "Record",
    ],
    query: `SELECT ${stamp}, 'agent:'||u.trajectory_id ref, u.name, u.responses, u.cost,
 (SELECT count(*) FROM entry_usage e WHERE e.trajectory_id=u.trajectory_id AND e.cost IS NULL) unpriced,
 u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_write_tokens, t.retired_at
 FROM usage u JOIN trajectories t ON t.id=u.trajectory_id WHERE u.trajectory_id!='workspace'
 ORDER BY u.responses DESC,u.trajectory_id LIMIT ${limit + 1}`,
    values: (r) => [
      r.name,
      r.responses,
      r.cost,
      r.unpriced,
      r.input_tokens,
      r.output_tokens,
      r.cache_read_tokens,
      r.cache_write_tokens,
      r.retired_at,
      r.ref,
    ],
  },
  {
    id: "hours",
    label: "Hourly activity",
    summary: "Responses over 12 hours",
    description:
      "Recorded responses by UTC hour. Last hour in progress. Zero means none recorded. Known USD excludes unpriced responses.",
    fields: ["Hour UTC", "Responses", "Agents", "Known USD", "Unpriced", "Input", "Output", "Period", "Hour start UTC"],
    // A correlated tuple per hour uses the time index without sorting
    // every matching response into a temporary GROUP BY tree.
    query: `WITH RECURSIVE hours(i,start) AS (
      SELECT 11,strftime('%Y-%m-%dT%H:00:00.000Z','now','-11 hours')
      UNION ALL SELECT i-1,strftime('%Y-%m-%dT%H:00:00.000Z',start,'+1 hour') FROM hours WHERE i>0
    )
    SELECT ${stamp}, h.start,substr(h.start,12,5) name,
      CASE WHEN i=0 THEN 'So far' ELSE 'Full hour' END period,
      j.value->>0 responses,j.value->>1 agents,j.value->>2 cost,j.value->>3 unpriced,
      j.value->>4 input_tokens,j.value->>5 output_tokens
    FROM hours h CROSS JOIN json_each((
      SELECT json_array(json_array(count(e.seq),count(DISTINCT e.trajectory_id),
        coalesce(sum(u.cost),0),count(e.seq)-count(u.cost),coalesce(sum(u.input_tokens),0),coalesce(sum(u.output_tokens),0)))
      FROM entry_times e LEFT JOIN entry_usage u USING(trajectory_id,seq)
      WHERE e.role='assistant' AND e.at>=h.start AND e.at<strftime('%Y-%m-%dT%H:00:00.000Z',h.start,'+1 hour')
        AND e.at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    )) j ORDER BY h.start`,
    values: (r) => [
      r.name,
      r.responses,
      r.agents,
      r.cost,
      r.unpriced,
      r.input_tokens,
      r.output_tokens,
      r.period,
      r.start,
    ],
  },
  {
    id: "tasks",
    label: "Task spend",
    summary: "Direct cost, runs & status",
    description: `Up to ${limit} newest task IDs. Direct usage only, not descendants. Known USD excludes unpriced responses.`,
    fields: [
      "Task",
      "Known USD",
      "Unpriced",
      "Responses",
      "Runs",
      "Active runs",
      "Commands",
      "Status",
      "Title",
      "Record",
    ],
    query: `${tasks} SELECT ${stamp}, 'task:'||t.id ref, '#'||t.id name, u.usd, u.unknown_cost,
 u.responses, u.runs, u.active_runs, u.commands, t.status, substr(t.title,1,4097) title
 FROM latest l CROSS JOIN tasks t ON t.id=l.id CROSS JOIN task_usage u ON u.task_id=l.id AND u.scope='direct'
 ORDER BY l.id DESC`,
    values: (r) => [
      r.name,
      r.usd,
      r.unknown_cost,
      r.responses,
      r.runs,
      r.active_runs,
      r.commands,
      r.status,
      r.title,
      r.ref,
    ],
  },
  {
    id: "budgets",
    label: "Task budgets",
    summary: "Subtree spend vs. targets",
    description: `Up to ${limit} newest task IDs with targets or caps. Subtrees can overlap; don’t sum. Spend excludes unpriced responses. Blank = unset; USD and response targets are advisory.`,
    fields: [
      "Task",
      "Known USD",
      "Target USD",
      "Unpriced",
      "Responses",
      "Target replies",
      "Active runs",
      "Run cap",
      "Active cmds",
      "Cmd cap",
      "Title",
      "Record",
    ],
    query: `${budgets} SELECT ${stamp}, 'task:'||b.task_id ref, '#'||b.task_id name,
 b.spent,b.usd,b.unknown,b.completed,b.responses,b.active_runs,b.max_concurrent_runs,
 b.active_commands,b.max_active_commands,substr(b.title,1,4097) title
 FROM latest l CROSS JOIN task_budget_readings b ON b.task_id=l.task_id ORDER BY l.task_id DESC`,
    values: (r) => [
      r.name,
      r.spent,
      r.usd,
      r.unknown,
      r.completed,
      r.responses,
      r.active_runs,
      r.max_concurrent_runs,
      r.active_commands,
      r.max_active_commands,
      r.title,
      r.ref,
    ],
  },
  {
    id: "runs",
    label: "Run durations",
    summary: "Elapsed seconds & outcomes",
    description: `Up to ${limit} highest run IDs with completion records. Elapsed time includes waits. Times in UTC.`,
    fields: ["Run", "Seconds", "Agent", "Outcome", "Started", "Ended", "Record"],
    query: `SELECT ${stamp}, 'run:'||run_id ref, '#'||run_id name,
 round((julianday(ended_at)-julianday(started_at))*86400,3) seconds,
 name agent,outcome,started_at,ended_at FROM run_results ORDER BY run_id DESC LIMIT ${limit + 1}`,
    values: (r) => [r.name, r.seconds, r.agent, r.outcome, r.started_at, r.ended_at, r.ref],
  },
];

function literal(value) {
  if (value === null) return "";
  if (Number.isFinite(value)) return String(value);
  if (typeof value !== "string" || value.length > 4096) throw new Error("Unsupported cell");
  // Preserve leading apostrophes, whitespace, number-like names, booleans
  // and possible formula markers as literal text, never executable input.
  return /^(?:[\s'=+@.\d-]|(?:true|false)\s*$)/i.test(value) ? `'${value}` : value;
}

export function plain(raw) {
  return raw.startsWith("'") ? raw.slice(1) : raw;
}

export async function snapshot(spec) {
  const results = await window.applePi.sql(spec.query);
  const page = results.slice(0, limit);
  const { id, label, description } = spec;
  const refs = [null, ...page.map((r) => r.ref ?? null)];

  const rows = [spec.fields.slice(), ...page.map((r) => spec.values(r).map(literal))];
  // The final field identifies a record or UTC hour in the immutable reading.
  if (new Set(rows.slice(1).map((row) => row.at(-1))).size !== page.length) throw new Error("Duplicate key");
  const asOf = page[0]?.stamp ?? new Date().toISOString();
  const target = id === "budgets" && page.slice(0, 10).some((r) => r.usd !== null);
  const range = { r0: 0, c0: 0, r1: Math.min(id === "hours" ? 12 : 10, page.length), c1: target ? 2 : 1 };
  return { id, label, description, asOf, refs, rows, range, more: results.length > limit };
}

// Compare *readings*, not row numbers and never the working grid. Losing a
// position in a capped leaderboard is not evidence the record was deleted.
function byKey(source) {
  return new Map(source.rows.slice(1).map((row) => [row.at(-1), row]));
}
export function compare(base, fresh) {
  const earlier = byKey(base);
  const added = [],
    changed = [];
  for (const [ref, row] of byKey(fresh)) {
    const old = earlier.get(ref);
    if (!old) added.push(row);
    else if (row.some((v, i) => v !== old[i])) changed.push({ old, row });
    earlier.delete(ref);
  }
  return { changed, added, left: [...earlier.values()] };
}
