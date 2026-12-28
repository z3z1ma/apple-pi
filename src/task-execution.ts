import type { DatabaseSync } from "node:sqlite";
import type { Store } from "./store.ts";

export const taskExecutionSchema = `
CREATE TABLE IF NOT EXISTS task_execution_events (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  mode TEXT NOT NULL CHECK (mode IN ('enabled', 'paused', 'cancelled')),
  actor_id TEXT REFERENCES trajectories(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS task_execution_by_task ON task_execution_events(task_id, id);
-- Pending wake deliveries remain the queue. This marker tells recovery which trajectories were deferred
-- by task admission rather than interrupted mid-run.
CREATE TABLE IF NOT EXISTS task_execution_deferred (
  trajectory_id TEXT PRIMARY KEY REFERENCES trajectories(id)
);
`;

export type ExecutionMode = "enabled" | "paused" | "cancelled";
export type ExecutionState = "idle" | "running" | "paused" | "cancelled";
type OwnedRun = { runId: string; trajectoryId: string };
type OwnedCommand = { id: number; trajectoryId: string };

export function taskExecutionStore(db: DatabaseSync) {
  const latestMode = db.prepare("SELECT mode FROM task_execution_events WHERE task_id=? ORDER BY id DESC LIMIT 1");
  const mode = (task: number): ExecutionMode => (latestMode.get(task)?.mode as ExecutionMode | undefined) ?? "enabled";
  // Quiescence needs just a membership test, not every run and command for
  // each descendant. Start with outstanding work, not all historical owners.
  function busyOwners(tasks: number[]) {
    const rows = db
      .prepare(`SELECT o.task_id FROM coordination_runs r CROSS JOIN run_task_owners o ON o.run_id=r.id
      WHERE r.ended_at IS NULL AND o.task_id IS NOT NULL
      UNION SELECT o.task_id FROM commands c CROSS JOIN command_run_owners a ON a.command_id=c.id
        CROSS JOIN run_task_owners o ON o.run_id=a.run_id
        WHERE c.state IN ('queued','running') AND o.task_id IS NOT NULL
      UNION SELECT task_id FROM consultation_attempts
        WHERE task_id IN (SELECT value FROM json_each(?)) AND ended_at IS NULL`)
      .all(JSON.stringify(tasks));
    return new Set(rows.map((row) => Number(row.task_id)));
  }
  const activeRuns = (task: number): OwnedRun[] =>
    db
      .prepare(`SELECT cast(r.id AS TEXT) AS runId, r.trajectory_id AS trajectoryId
      FROM coordination_runs r JOIN run_task_owners o ON o.run_id=r.id
      WHERE o.task_id=? AND r.ended_at IS NULL ORDER BY r.id`)
      .all(task) as unknown as OwnedRun[];
  const activeCommands = (task: number): OwnedCommand[] =>
    db
      .prepare(`SELECT c.id, c.trajectory_id AS trajectoryId FROM commands c
      JOIN command_run_owners co ON co.command_id=c.id JOIN run_task_owners ro ON ro.run_id=co.run_id
      WHERE ro.task_id=? AND c.state IN ('queued','running') ORDER BY c.id`)
      .all(task) as unknown as OwnedCommand[];
  return {
    defer: (id: string) => db.prepare("INSERT OR IGNORE INTO task_execution_deferred VALUES (?)").run(id),
    clearDeferred: (id: string) => db.prepare("DELETE FROM task_execution_deferred WHERE trajectory_id=?").run(id),
    deferred: () =>
      db
        .prepare("SELECT trajectory_id FROM task_execution_deferred ORDER BY rowid")
        .all()
        .map((r) => String(r.trajectory_id)),
    mode,
    busyOwners,
    activeRuns,
    // A single range over runs_by_return, then primary-key owner lookups. Do not
    // join participation: a task can own work after every participant leaves.
    activeCounts() {
      const runs = db
        .prepare(`SELECT o.task_id AS id, r.trajectory_id AS owner
      FROM coordination_runs r CROSS JOIN run_task_owners o ON o.run_id=r.id
      WHERE r.ended_at IS NULL AND o.task_id IS NOT NULL ORDER BY o.task_id, r.id`)
        .all() as { id: number; owner: string }[];
      return Array.from(
        Map.groupBy(runs, (r) => r.id),
        ([id, rows]) => ({ id, count: rows.length, owners: rows.map((r) => r.owner) }),
      );
    },
    activeCommands,
    // A run may finish long after a higher ID. Count by recorded outcome, link
    // the latest by finish time, and leave the report itself on /api/returns.
    runReturns(task: number) {
      return db
        .prepare(`WITH reports AS (
        SELECT c.outcome, r.id, r.trajectory_id,
          count(*) OVER outcomes AS total, row_number() OVER outcomes AS position
        FROM run_task_owners o CROSS JOIN run_completions c ON c.run_id=o.run_id
          CROSS JOIN coordination_runs r ON r.id=c.run_id
        WHERE o.task_id=? AND r.ended_at IS NOT NULL AND (c.outcome='failure' OR
          (c.outcome='success' AND trim(json_extract(c.metadata,'$.message'))!=''))
        WINDOW outcomes AS (PARTITION BY c.outcome ORDER BY r.ended_at DESC, r.id DESC
          ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
      ) SELECT outcome, total, cast(reports.id AS TEXT) AS runId, t.name AS agent
        FROM reports JOIN trajectories t ON t.id=reports.trajectory_id WHERE position=1`)
        .all(task) as { outcome: "failure" | "success"; total: number; runId: string; agent: string }[];
    },
    status(task: number) {
      const runs = activeRuns(task);
      const commands = activeCommands(task);
      const consultationBusy = db
        .prepare("SELECT 1 FROM consultation_attempts WHERE task_id=? AND ended_at IS NULL LIMIT 1")
        .get(task);
      return {
        task,
        mode: mode(task),
        idle: runs.length === 0 && commands.length === 0 && !consultationBusy,
        runs,
        commands,
      };
    },
    setMode(task: number, next: ExecutionMode, actor: string | null) {
      if (mode(task) !== next)
        db.prepare("INSERT INTO task_execution_events(task_id,mode,actor_id,created_at) VALUES (?,?,?,?)").run(
          task,
          next,
          actor,
          new Date().toISOString(),
        );
    },
  };
}

export function matchesTaskExecution(store: Store, task: number, state: ExecutionState) {
  const status = store.taskExecution.status(task);
  return state === "idle" ? status.idle : state === "running" ? !status.idle : status.mode === state;
}
