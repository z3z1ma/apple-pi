import type { DatabaseSync } from "node:sqlite";
import type { CoordinationHistory, UsageGroup, UsageHistory, UsageMeasure, UsagePeriod } from "./core/usage-history.ts";

const hours = { "24h": 24, "7d": 168, "30d": 720 } as const;

type EventIdentity = { day: string; key: string; label: string };
type ResponseRow = EventIdentity & {
  cost: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
};
type DispatchRow = EventIdentity & { context_tokens: number; failed: number };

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

// Only model grouping needs response JSON. Other reports use narrow event indexes and
// join just the selected dimension. Task ownership is the one recorded for the run.
function dimension(group: UsageGroup, response: boolean) {
  switch (group) {
    case "agent":
      return {
        columns: `p.trajectory_id AS key, CASE WHEN t.retired_at IS NULL THEN t.name
          ELSE t.name || ' (retired · ' || substr(p.trajectory_id,1,8) || ')' END AS label`,
        joins: "JOIN trajectories t ON t.id=p.trajectory_id",
      };
    case "task": {
      const owner = response
        ? "assistant_entry_run_owners a ON a.trajectory_id=p.trajectory_id AND a.seq=p.seq"
        : "inference_run_owners a ON a.inference_id=p.id";
      return {
        columns: `CASE WHEN o.run_id IS NULL THEN 'unknown' ELSE coalesce(cast(o.task_id AS TEXT),'none') END AS key,
          CASE WHEN o.run_id IS NULL THEN 'Unknown task owner' WHEN o.task_id IS NULL THEN 'No task'
            ELSE '#' || o.task_id || ' ' || coalesce(task.title,'') END AS label`,
        joins: `LEFT JOIN ${owner} LEFT JOIN run_task_owners o ON o.run_id=a.run_id LEFT JOIN tasks task ON task.id=o.task_id`,
      };
    }
    case "model": {
      const model = response
        ? "json_extract(e.entry, '$.message.provider') || '/' || json_extract(e.entry, '$.message.model')"
        : "p.model";
      return {
        columns: `coalesce(${model},'') AS key, coalesce(${model},'Unknown model') AS label`,
        joins: response ? "JOIN entries e USING (trajectory_id, seq)" : "",
      };
    }
    case "day": {
      const day = response ? "substr(p.at,1,10)" : "substr(p.created_at,1,10)";
      return { columns: `${day} AS key, ${day} AS label`, joins: "" };
    }
  }
}

type UsageBucket = UsageHistory["rows"][number];

function bucket(buckets: Map<string, UsageBucket>, key: string, label: string) {
  let found = buckets.get(key);
  if (!found) {
    found = { key, label, ...empty() };
    buckets.set(key, found);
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
  measure.errors += row.failed;
  measure.contextSum += row.context_tokens;
  measure.contextMax = Math.max(measure.contextMax ?? 0, row.context_tokens);
}

// Same recorded peer/watcher and non-aborted no-tool definitions as coordination diagnostics.
// Read cached tool names where available, checking the underlying JSON only for gaps.
// Materialize just six flags per run so each correlated check is evaluated once.
function coordinationHistory(db: DatabaseSync, since: string | null, asOf: string): CoordinationHistory {
  const result = db
    .prepare(`WITH classified AS MATERIALIZED (
    SELECT ended_at IS NULL AS open, aborted=1 AS aborted,
      EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id=w.value
        WHERE m.kind IN ('message','notice') AND m.sender_id IS NOT NULL AND m.sender_id!=r.trajectory_id) AS peer,
      EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id=w.value
        WHERE m.kind='watcher' OR m.command_id IS NOT NULL) AS watcher,
      CASE WHEN ended_at IS NOT NULL AND aborted=0 AND end_seq>=start_seq THEN
        NOT EXISTS (SELECT 1 FROM entries e INDEXED BY entries_by_role
          LEFT JOIN entry_headers h ON h.trajectory_id=e.trajectory_id AND h.seq=e.seq
          WHERE e.trajectory_id=r.trajectory_id AND e.role='assistant' AND e.seq>r.start_seq AND e.seq<=r.end_seq
          AND CASE WHEN h.seq IS NOT NULL THEN h.calls IS NOT NULL ELSE EXISTS (
            SELECT 1 FROM json_each(e.entry, '$.message.content') b WHERE json_extract(b.value, '$.type')='toolCall'
          ) END) END AS no_tool,
      ended_at IS NOT NULL AND aborted=0 AND (end_seq IS NULL OR end_seq<start_seq) AS unclassified
    FROM coordination_runs r WHERE started_at BETWEEN ? AND ?
  ) SELECT count(*) AS runs,
      coalesce(sum(open),0) AS open, coalesce(sum(aborted),0) AS aborted,
      coalesce(sum(peer),0) AS peer, coalesce(sum(watcher),0) AS watcher,
      coalesce(sum(no_tool),0) AS noTool, coalesce(sum(no_tool AND (peer OR watcher)),0) AS peerOrWatcherNoTool,
      coalesce(sum(unclassified),0) AS unclassified FROM classified`)
    .get(since ?? "", asOf) as unknown as Omit<CoordinationHistory, "limited" | "limit">;
  return { ...result, limited: false, limit: null };
}

export function usageHistory(db: DatabaseSync, period: UsagePeriod, group: UsageGroup, now = new Date()): UsageHistory {
  const asOf = now.toISOString();
  const since = period === "all" ? null : new Date(now.getTime() - hours[period] * 3600_000).toISOString();
  // Stream narrow rows in the history reader's single snapshot. Neither event arrays nor
  // transcripts cross the process boundary; only the aggregates by group and UTC day do.
  const response = dimension(group, true);
  const dispatch = dimension(group, false);
  const responses = db.prepare(`SELECT substr(p.at,1,10) AS day, ${response.columns},
    u.cost, u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_write_tokens
    FROM entry_times p JOIN entry_usage u USING (trajectory_id, seq) ${response.joins}
    WHERE p.role='assistant' AND p.at BETWEEN ? AND ?`);
  const dispatches = db.prepare(`SELECT substr(p.created_at,1,10) AS day, ${dispatch.columns},
    p.context_tokens, p.error IS NOT NULL AS failed
    FROM inferences p ${dispatch.joins} WHERE p.created_at BETWEEN ? AND ?`);
  const total = empty();
  const buckets = new Map<string, UsageBucket>();
  const daily = new Map<string, UsageBucket>();
  for (const row of responses.iterate(since ?? "", asOf) as Iterable<ResponseRow>) {
    addResponse(total, row);
    addResponse(bucket(buckets, row.key, row.label), row);
    addResponse(bucket(daily, row.day, row.day), row);
  }
  for (const row of dispatches.iterate(since ?? "", asOf) as Iterable<DispatchRow>) {
    addDispatch(total, row);
    addDispatch(bucket(buckets, row.key, row.label), row);
    addDispatch(bucket(daily, row.day, row.day), row);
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
    sampleLimit: null,
    responseLimited: false,
    dispatchLimited: false,
    total,
    daily: [...daily.values()].sort((a, b) => a.key.localeCompare(b.key)),
    coordination: coordinationHistory(db, since, asOf),
    omittedGroups: 0,
    rows,
  };
}
