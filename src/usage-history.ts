import type { DatabaseSync } from "node:sqlite";
import type { CoordinationHistory, UsageGroup, UsageHistory, UsageMeasure, UsagePeriod } from "./core/usage-history.ts";

const sampleLimit = 10_000;
const groupLimit = 100;
const hours = { "24h": 24, "7d": 168, "30d": 720 } as const;

type EventIdentity = {
  at: string;
  trajectory_id: string;
  name: string;
  retired_at: string | null;
  owner_known: number;
  task_id: number | null;
  title: string | null;
  model: string | null;
};
type ResponseRow = EventIdentity & {
  cost: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
};
type DispatchRow = EventIdentity & { context_tokens: number; error: string | null };

const empty = (): UsageMeasure => ({
  responses: 0,
  cost: 0,
  unknownCost: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  unknownTokens: 0,
  dispatches: 0,
  errors: 0,
  contextSum: 0,
  contextMax: null,
});

function agentLabel(event: EventIdentity) {
  return event.retired_at ? `${event.name} (retired · ${event.trajectory_id.slice(0, 8)})` : event.name;
}

function identity(group: UsageGroup, event: EventIdentity) {
  switch (group) {
    case "agent":
      return {
        key: event.trajectory_id,
        label: agentLabel(event),
      };
    case "task":
      if (!event.owner_known) return { key: "unknown", label: "Unknown task owner" };
      if (event.task_id === null) return { key: "none", label: "No task" };
      return { key: String(event.task_id), label: `#${event.task_id} ${event.title ?? ""}` };
    case "model":
      return { key: event.model ?? "", label: event.model ?? "Unknown model" };
    case "day":
      return { key: event.at.slice(0, 10), label: event.at.slice(0, 10) };
  }
}

type UsageBucket = UsageHistory["rows"][number];

function bucket(buckets: Map<string, UsageBucket>, group: UsageGroup, row: EventIdentity) {
  const id = identity(group, row);
  let found = buckets.get(id.key);
  if (!found) {
    found = { ...id, ...empty() };
    buckets.set(id.key, found);
  }
  return found;
}

function addResponse(measure: UsageMeasure, row: ResponseRow) {
  measure.responses++;
  measure.cost += row.cost ?? 0;
  if (row.cost === null) measure.unknownCost++;
  const { input_tokens, output_tokens, cache_read_tokens, cache_write_tokens } = row;
  if ([input_tokens, output_tokens, cache_read_tokens, cache_write_tokens].some((n) => n === null)) {
    measure.unknownTokens++;
  }
  measure.input += input_tokens ?? 0;
  measure.output += output_tokens ?? 0;
  measure.cacheRead += cache_read_tokens ?? 0;
  measure.cacheWrite += cache_write_tokens ?? 0;
}

function addDispatch(measure: UsageMeasure, row: DispatchRow) {
  measure.dispatches++;
  if (row.error !== null) measure.errors++;
  measure.contextSum += row.context_tokens;
  measure.contextMax = Math.max(measure.contextMax ?? 0, row.context_tokens);
}

// Same recorded peer/watcher and non-aborted no-tool definitions as coordination diagnostics.
// Bound the run sample and per-run transcript span independently; an unexamined run is not classified as no-tool.
function coordinationHistory(db: DatabaseSync, since: string | null, asOf: string): CoordinationHistory {
  const limit = 2000;
  const result = db
    .prepare(`WITH picked AS MATERIALIZED (
    SELECT * FROM coordination_runs WHERE started_at BETWEEN ? AND ? ORDER BY started_at DESC, id DESC LIMIT ?
  ), sample AS MATERIALIZED (SELECT * FROM picked ORDER BY started_at DESC, id DESC LIMIT ?), classified AS (
    SELECT ended_at IS NULL AS open, aborted=1 AS aborted,
      EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id=w.value
        WHERE m.kind IN ('message','notice') AND m.sender_id IS NOT NULL AND m.sender_id!=r.trajectory_id) AS peer,
      EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id=w.value
        WHERE m.kind='watcher' OR m.command_id IS NOT NULL) AS watcher,
      CASE WHEN ended_at IS NOT NULL AND aborted=0 AND end_seq-start_seq BETWEEN 0 AND 1000 THEN
        NOT EXISTS (SELECT 1 FROM entries e, json_each(e.entry, '$.message.content') b
          WHERE e.trajectory_id=r.trajectory_id AND e.role='assistant' AND e.seq>r.start_seq AND e.seq<=r.end_seq
          AND json_extract(b.value, '$.type')='toolCall') END AS no_tool,
      ended_at IS NOT NULL AND aborted=0 AND (end_seq IS NULL OR end_seq-start_seq NOT BETWEEN 0 AND 1000) AS unclassified
    FROM sample r
  ) SELECT (SELECT count(*) FROM picked)>? AS limited, count(*) AS runs,
      coalesce(sum(open),0) AS open, coalesce(sum(aborted),0) AS aborted,
      coalesce(sum(peer),0) AS peer, coalesce(sum(watcher),0) AS watcher,
      coalesce(sum(no_tool),0) AS noTool, coalesce(sum(no_tool AND (peer OR watcher)),0) AS peerOrWatcherNoTool,
      coalesce(sum(unclassified),0) AS unclassified FROM classified`)
    .get(since ?? "", asOf, limit + 1, limit, limit) as unknown as Omit<CoordinationHistory, "limited" | "limit"> & {
    limited: number;
  };
  return { ...result, limited: Boolean(result.limited), limit };
}

export function usageHistory(db: DatabaseSync, period: UsagePeriod, group: UsageGroup, now = new Date()): UsageHistory {
  const asOf = now.toISOString();
  const since = period === "all" ? null : new Date(now.getTime() - hours[period] * 3600_000).toISOString();
  // Limit the time-indexed record slices before reading potentially large entries. No transcript expansion,
  // inference-response temporal heuristics, current task membership or current model setting enters accounting.
  const responses = db
    .prepare(`WITH picked AS MATERIALIZED (
    SELECT trajectory_id, seq, at FROM entry_times
    WHERE role='assistant' AND at BETWEEN ? AND ? ORDER BY at DESC, trajectory_id DESC, seq DESC LIMIT ?
  ) SELECT p.at, p.trajectory_id, t.name, t.retired_at, a.run_id IS NOT NULL AND o.run_id IS NOT NULL AS owner_known,
    o.task_id, task.title,
    CASE WHEN json_extract(e.entry, '$.message.provider') IS NOT NULL
      AND json_extract(e.entry, '$.message.model') IS NOT NULL
      THEN json_extract(e.entry, '$.message.provider') || '/' || json_extract(e.entry, '$.message.model') END AS model,
    u.cost, u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_write_tokens
    FROM picked p JOIN entry_usage u USING (trajectory_id, seq) JOIN entries e USING (trajectory_id, seq)
    JOIN trajectories t ON t.id=p.trajectory_id
    LEFT JOIN assistant_entry_run_owners a ON a.trajectory_id=p.trajectory_id AND a.seq=p.seq
    LEFT JOIN run_task_owners o ON o.run_id=a.run_id LEFT JOIN tasks task ON task.id=o.task_id
    ORDER BY p.at DESC, p.trajectory_id DESC, p.seq DESC`)
    .all(since ?? "", asOf, sampleLimit + 1) as unknown as ResponseRow[];
  const dispatches = db
    .prepare(`WITH picked AS MATERIALIZED (
    SELECT id, trajectory_id, created_at, model, context_tokens, error FROM inferences
    WHERE created_at BETWEEN ? AND ? ORDER BY created_at DESC, id DESC LIMIT ?
  ) SELECT p.created_at AS at, p.trajectory_id, t.name, t.retired_at, a.run_id IS NOT NULL AND o.run_id IS NOT NULL AS owner_known,
    o.task_id, task.title, p.model, p.context_tokens, p.error
    FROM picked p JOIN trajectories t ON t.id=p.trajectory_id
    LEFT JOIN inference_run_owners a ON a.inference_id=p.id
    LEFT JOIN run_task_owners o ON o.run_id=a.run_id LEFT JOIN tasks task ON task.id=o.task_id
    ORDER BY p.created_at DESC, p.id DESC`)
    .all(since ?? "", asOf, sampleLimit + 1) as unknown as DispatchRow[];
  const total = empty();
  const buckets = new Map<string, UsageBucket>();
  // No extra time query or day-group cap: the trend accounts for exactly the same samples as total.
  const daily = new Map<string, UsageBucket>();
  for (const row of responses.slice(0, sampleLimit)) {
    addResponse(total, row);
    addResponse(bucket(buckets, group, row), row);
    addResponse(bucket(daily, "day", row), row);
  }
  for (const row of dispatches.slice(0, sampleLimit)) {
    addDispatch(total, row);
    addDispatch(bucket(buckets, group, row), row);
    addDispatch(bucket(daily, "day", row), row);
  }
  const rows = [...buckets.values()].sort((a, b) =>
    group === "day"
      ? b.key.localeCompare(a.key)
      : b.cost - a.cost || b.responses - a.responses || a.label.localeCompare(b.label),
  );
  return {
    asOf,
    since,
    group,
    sampleLimit,
    responseLimited: responses.length > sampleLimit,
    dispatchLimited: dispatches.length > sampleLimit,
    total,
    daily: [...daily.values()].sort((a, b) => a.key.localeCompare(b.key)),
    coordination: coordinationHistory(db, since, asOf),
    omittedGroups: Math.max(0, rows.length - groupLimit),
    rows: rows.slice(0, groupLimit),
  };
}
