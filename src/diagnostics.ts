import { createTaskAccounting, prospectiveTaskOwner } from "./task-accounting.ts";
import type { DatabaseSync } from "node:sqlite";
import type { RunOutcome } from "./browser-contract.ts";

// Run boundaries capture causality at dispatch rather than inferring it from message arrival times.
// Waking deliveries may coalesce: a run records all the IDs that were eligible to wake it.
export const diagnosticsSchema = `
    CREATE TABLE IF NOT EXISTS coordination_runs (
      id INTEGER PRIMARY KEY,
      trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
      host_id TEXT NOT NULL REFERENCES hosts(id),
      start_seq INTEGER NOT NULL,
      end_seq INTEGER,
      wake_ids TEXT NOT NULL CHECK (json_valid(wake_ids)),
      started_at TEXT NOT NULL,
      ended_at TEXT,
      aborted INTEGER CHECK (aborted IN (0, 1))
    );
    CREATE INDEX IF NOT EXISTS coordination_run_by_trajectory ON coordination_runs(trajectory_id, id);
    CREATE TABLE IF NOT EXISTS run_completions (
      run_id INTEGER PRIMARY KEY REFERENCES coordination_runs(id),
      outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure', 'cancelled', 'suspended', 'interrupted')),
      result TEXT NOT NULL CHECK (json_valid(result)),
      detail TEXT,
      metadata TEXT NOT NULL CHECK (json_valid(metadata))
    );
`;

export type RunCompletion = {
  id: string;
  runId: string;
  trajectoryId: string;
  sessionId: string;
  agent: string;
  outcome: RunOutcome;
  result: unknown;
  detail: string | null;
  atEntry: number | null;
  startedAt: string;
  endedAt: string;
  completedAt: string;
  status?: string;
  message?: string;
  refs?: string[];
};

export type CompletionInput = {
  outcome: RunOutcome;
  result?: unknown;
  detail?: string | null;
  status?: string;
  message?: string;
  refs?: string[];
};

export function createCoordinationDiagnostics(db: DatabaseSync) {
  const lastSeq = (id: string) =>
    (
      db
        .prepare(`SELECT coalesce((SELECT max(seq) FROM entries WHERE trajectory_id = t.id), parent_seq, -1) AS seq
      FROM trajectories t WHERE t.id = ?`)
        .get(id) as { seq: number }
    ).seq;

  const record = db.prepare(
    `INSERT INTO run_completions(run_id, outcome, result, detail, metadata) VALUES (?, ?, ?, ?, ?)`,
  );
  function end(
    runId: string,
    completion: CompletionInput,
    aborted = !["success", "suspended"].includes(completion.outcome),
  ) {
    const own = !db.isTransaction;
    if (own) db.exec("BEGIN IMMEDIATE");
    try {
      const row = db
        .prepare("SELECT trajectory_id FROM coordination_runs WHERE id = ? AND ended_at IS NULL")
        .get(runId);
      if (row) {
        db.prepare(`UPDATE coordination_runs SET end_seq = ?, ended_at = ?, aborted = ? WHERE id = ?`).run(
          lastSeq(String(row.trajectory_id)),
          new Date().toISOString(),
          Number(aborted),
          runId,
        );
        record.run(
          runId,
          completion.outcome,
          JSON.stringify(completion.result ?? null),
          completion.detail ?? null,
          JSON.stringify({ status: completion.status, message: completion.message, refs: completion.refs }),
        );
      }
      if (own) db.exec("COMMIT");
    } catch (error) {
      if (own) db.exec("ROLLBACK");
      throw error;
    }
  }
  function runCompletions(
    trajectoryId: string,
    limit = -1,
    filter?: { outcome?: RunOutcome | undefined; runId?: string | undefined; after?: string | undefined },
  ): RunCompletion[] {
    const { after = "0", runId = null, outcome = null } = filter ?? {};
    return db
      .prepare(`SELECT cast(r.id AS TEXT) AS id, cast(r.id AS TEXT) AS runId, r.trajectory_id AS trajectoryId,
      r.trajectory_id AS sessionId, t.name AS agent, c.outcome, c.result, c.detail, c.metadata, r.end_seq AS atEntry,
      r.started_at AS startedAt, r.ended_at AS endedAt, r.ended_at AS completedAt
      FROM run_completions c JOIN coordination_runs r ON r.id = c.run_id JOIN trajectories t ON t.id = r.trajectory_id
      WHERE r.trajectory_id = ? AND r.id > CAST(? AS INTEGER)
        AND (? IS NULL OR cast(r.id AS TEXT) = ?) AND (? IS NULL OR c.outcome = ?)
      ORDER BY r.id DESC LIMIT ?`)
      .all(trajectoryId, after, runId, runId, outcome, outcome, limit)
      .map(({ metadata, result, ...row }) => ({
        ...(row as unknown as Omit<RunCompletion, "result">),
        ...(JSON.parse(String(metadata)) as object),
        result: JSON.parse(String(result)) as unknown,
      }));
  }
  return {
    runCompletions,
    runCursor(trajectoryId: string): string {
      return String(
        db
          .prepare("SELECT cast(coalesce(max(id), 0) AS TEXT) AS cursor FROM coordination_runs WHERE trajectory_id = ?")
          .get(trajectoryId)!.cursor,
      );
    },
    interruptForeign(hostId: string) {
      for (const row of db
        .prepare("SELECT cast(id AS TEXT) AS id FROM coordination_runs WHERE host_id != ? AND ended_at IS NULL")
        .all(hostId))
        end(String(row.id), { outcome: "interrupted", detail: "Host ended before run settled." });
    },
    start(hostId: string, trajectoryId: string, wakeIds: number[]): string {
      const own = !db.isTransaction;
      if (own) db.exec("BEGIN IMMEDIATE");
      try {
        const taskId = prospectiveTaskOwner(db, trajectoryId);
        const limit = createTaskAccounting(db).runLimit(taskId);
        if (limit) throw new Error(limit);
        const runId = String(
          db
            .prepare(`INSERT INTO coordination_runs (host_id, trajectory_id, start_seq, wake_ids, started_at)
          VALUES (?, ?, ?, ?, ?)`)
            .run(hostId, trajectoryId, lastSeq(trajectoryId), JSON.stringify(wakeIds), new Date().toISOString())
            .lastInsertRowid,
        );
        db.prepare("INSERT INTO run_task_owners VALUES (?, ?)").run(runId, taskId);
        if (own) db.exec("COMMIT");
        return runId;
      } catch (error) {
        if (own) db.exec("ROLLBACK");
        throw error;
      }
    },
    end,
    completed(trajectoryId: string, inferenceCreatedAt: string): boolean {
      return Boolean(
        db
          .prepare(`SELECT 1 FROM coordination_runs WHERE trajectory_id = ?
        AND started_at <= ? AND ended_at >= ? AND aborted = 0 ORDER BY id DESC LIMIT 1`)
          .get(trajectoryId, inferenceCreatedAt, inferenceCreatedAt),
      );
    },
    report: (name?: string) => coordinationReport(db, name),
  };
}

export function coordinationReport(db: DatabaseSync, name?: string) {
  // Only completed runs can be classified as no-tool. A no-tool reply can be valuable; this is a signal, not a score.
  // Constrain the run scan itself for a named report (including retired namesakes).
  // Materialize narrow flags once: otherwise SQLite repeats each JSON/entry lookup
  // for every aggregate that references it. Only qualifying runs need a cost sum.
  const scoped = name !== undefined;
  const trajectories = db
    .prepare(`WITH classified AS MATERIALIZED (
    SELECT r.trajectory_id, r.start_seq, r.end_seq, r.ended_at IS NULL AS open,
      EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id = w.value
        WHERE m.kind IN ('message', 'notice') AND m.sender_id IS NOT NULL AND m.sender_id != r.trajectory_id) AS peer,
      EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id = w.value
        WHERE m.kind = 'watcher' OR m.command_id IS NOT NULL) AS watcher,
      CASE WHEN r.ended_at IS NULL OR r.aborted IS NOT 0 THEN 0 ELSE NOT EXISTS (
        SELECT 1 FROM entries e INDEXED BY entries_by_role
          LEFT JOIN entry_headers h USING(trajectory_id,seq)
        WHERE e.trajectory_id=r.trajectory_id AND e.role='assistant' AND e.seq>r.start_seq AND e.seq<=r.end_seq
          AND CASE WHEN h.seq IS NULL THEN EXISTS (
            SELECT 1 FROM json_each(e.entry,'$.message.content') b WHERE json_extract(b.value,'$.type')='toolCall'
          ) ELSE h.calls IS NOT NULL END
      ) END AS no_tools
    FROM coordination_runs r
    ${scoped ? "WHERE r.trajectory_id IN (SELECT id FROM trajectories WHERE name=:name)" : ""}
  ), runs AS (
    SELECT trajectory_id, count(*) AS recorded_runs,
      sum(open) AS open_or_interrupted_runs,
      sum(peer) AS peer_wake_runs, sum(watcher) AS watcher_wake_runs,
      sum(no_tools) AS no_tool_runs,
      sum(no_tools AND (peer OR watcher)) AS peer_or_watcher_no_tool_runs,
      sum(CASE WHEN no_tools AND (peer OR watcher) THEN (
        SELECT sum(u.cost) FROM entry_usage u WHERE u.trajectory_id=r.trajectory_id AND u.seq>r.start_seq AND u.seq<=r.end_seq
      ) ELSE 0 END) AS peer_or_watcher_no_tool_cost
    FROM classified r GROUP BY trajectory_id
  ) SELECT u.*, t.state, coalesce(r.recorded_runs, 0) AS recorded_runs,
    coalesce(r.open_or_interrupted_runs, 0) AS open_or_interrupted_runs,
    coalesce(r.peer_wake_runs, 0) AS peer_wake_runs, coalesce(r.watcher_wake_runs, 0) AS watcher_wake_runs,
    coalesce(r.no_tool_runs, 0) AS no_tool_runs, coalesce(r.peer_or_watcher_no_tool_runs, 0) AS peer_or_watcher_no_tool_runs,
    coalesce(r.peer_or_watcher_no_tool_cost, 0) AS peer_or_watcher_no_tool_cost
    FROM usage u JOIN trajectories t ON t.id = u.trajectory_id LEFT JOIN runs r ON r.trajectory_id = t.id
    ${scoped ? "WHERE u.name=:name" : ""} ORDER BY u.name`)
    .all(scoped ? { name } : {});
  if (name && trajectories.length === 0) throw new Error(`No trajectory ${name}.`);
  const tasks = db
    .prepare(`SELECT t.id, t.title, t.status,
    (SELECT count(*) FROM task_state_events e WHERE e.task_id = t.id) AS state_revisions,
    (SELECT max(e.created_at) FROM task_state_events e WHERE e.task_id = t.id) AS last_state_revision,
    (SELECT count(*) FROM tasks c WHERE c.parent_id = t.id) AS children,
    (SELECT count(*) FROM tasks c WHERE c.parent_id = t.id AND c.status = 'closed') AS children_closed,
    (SELECT count(*) FROM open_requests m WHERE m.task_id = t.id) AS unanswered_requests,
    (SELECT count(*) FROM elicitations e WHERE e.task_id = t.id AND e.status='pending') AS pending_decisions
    FROM tasks t ORDER BY t.id`)
    .all();
  return { trajectories, tasks };
}
