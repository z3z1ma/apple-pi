import type { DatabaseSync } from "node:sqlite";

// Dispatch ids don't order completions: run 8 can finish before run 7.
// Capture commit order alongside the record, including while workers are paused.
export const workerEventSchema = `
  CREATE TABLE IF NOT EXISTS worker_completions (
    id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL UNIQUE REFERENCES run_completions(run_id)
  );
  CREATE TRIGGER IF NOT EXISTS worker_completion AFTER INSERT ON run_completions BEGIN
    INSERT INTO worker_completions(run_id) VALUES (NEW.run_id);
  END;`;

export function workerEvents(db: DatabaseSync) {
  const cursors = {
    state: "state_events",
    observation: "observations",
    link: "links",
    run_completion: "worker_completions",
    task_result: "task_status",
  };
  const high = new Map(
    Object.entries(cursors).map(([name, table]) => [
      name,
      db.prepare(`SELECT coalesce(max(id),0) AS cursor FROM ${table}`),
    ]),
  );
  const run = db.prepare(`SELECT e.id,r.trajectory_id,r.id AS run_id
    FROM worker_completions e CROSS JOIN coordination_runs r ON r.id=e.run_id
      CROSS JOIN run_completions c ON c.run_id=e.run_id
    WHERE e.id>? AND (? IS NULL OR r.trajectory_id=?) AND (? IS NULL OR c.outcome=?) ORDER BY e.id LIMIT 1`);
  const task = db.prepare(`SELECT completion_id AS id,task_id FROM task_results WHERE completion_id>?
    AND (? IS NULL OR task_id=?) AND (? IS NULL OR outcome=?) ORDER BY completion_id LIMIT 1`);
  return {
    cursor(event: Record<string, unknown>) {
      return Number(high.get(Object.keys(event)[0]!)!.get()!.cursor);
    },
    run(after: number, { agent, outcome }: { agent?: string; outcome?: string }) {
      return run.get(after, agent ?? null, agent ?? null, outcome ?? null, outcome ?? null);
    },
    task(after: number, { task: id, outcome }: { task?: number; outcome?: string }) {
      return task.get(after, id ?? null, id ?? null, outcome ?? null, outcome ?? null);
    },
  };
}
