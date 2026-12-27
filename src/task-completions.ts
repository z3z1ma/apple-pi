import type { DatabaseSync } from "node:sqlite";
import type {
  ExplicitTaskOutcome,
  LocalTaskCompletion,
  TaskCompletion,
  TaskCompletionFilter,
} from "./core/task-outcome.ts";

// A completion is attached to the immutable status transition, never to the mutable task.
// A missing details row is a historical legacy closure, not evidence of success.
export const taskCompletionSchema = `
CREATE TABLE IF NOT EXISTS task_completion_details (
  status_id INTEGER PRIMARY KEY REFERENCES task_status(id),
  outcome TEXT NOT NULL CHECK(outcome IN ('success','failure','cancelled','unspecified')),
  result TEXT NOT NULL CHECK(json_valid(result))
);
CREATE INDEX IF NOT EXISTS task_completion_history ON task_status(task_id, status, id);
`;

export function taskCompletionStore(db: DatabaseSync) {
  function localTaskCompletions(task: number): LocalTaskCompletion[] {
    return db
      .prepare(`SELECT cast(s.id AS TEXT) AS id, s.task_id AS task,
      coalesce(c.outcome, 'unspecified') AS outcome, coalesce(c.result, 'null') AS result,
      (SELECT json_group_array(input ORDER BY input) FROM work_citations WHERE source='task:'||s.task_id||'@'||s.id) AS refs,
      s.outcome AS detail, s.changed_by AS changedBy, s.created_at AS completedAt
      FROM task_status s LEFT JOIN task_completion_details c ON c.status_id=s.id
      WHERE s.task_id=? AND s.status='closed' ORDER BY s.id DESC`)
      .all(task)
      .map(
        ({ result, refs, ...record }) =>
          ({ ...record, refs: JSON.parse(String(refs)), result: JSON.parse(String(result)) }) as LocalTaskCompletion,
      );
  }
  return {
    localTaskCompletions,
    // The completion protocol is also used on a peer. Local references have no
    // meaning there and should not hitch a ride in a remote wait result.
    taskCompletions: (task: number) => localTaskCompletions(task).map(({ refs: _refs, ...rest }) => rest),
    taskCursor(task: number): string {
      return String(
        db
          .prepare(`SELECT cast(coalesce(max(id), 0) AS TEXT) AS cursor
        FROM task_status WHERE task_id=? AND status='closed'`)
          .get(task)!.cursor,
      );
    },
    recordTaskCompletion(statusId: number | bigint, outcome: ExplicitTaskOutcome, result: unknown) {
      db.prepare(`INSERT INTO task_completion_details(status_id,outcome,result) VALUES (?,?,?)`).run(
        statusId,
        outcome,
        JSON.stringify(result ?? null),
      );
    },
  };
}

export function findTaskCompletion(history: TaskCompletion[], filter: TaskCompletionFilter) {
  const { outcome, after, completionId } = filter;
  return history.find(
    (record) =>
      (outcome === undefined || record.outcome === outcome) &&
      (after === undefined || BigInt(record.id) > BigInt(after)) &&
      (completionId === undefined || record.id === completionId),
  );
}
