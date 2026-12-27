import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { TaskInfo } from "./browser-contract.ts";

// Additive like roster_revisions. Keep just the latest revision per task (including
// tombstones). SQLite assigns the new rowid before resolving the unique conflict.
export function installTaskSummaries(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS task_summary_revisions (revision INTEGER PRIMARY KEY, task_id INTEGER UNIQUE NOT NULL);
    CREATE INDEX IF NOT EXISTS latest_task_status ON task_status(task_id,id);
    CREATE INDEX IF NOT EXISTS tasks_by_creator ON tasks(created_by);
    CREATE INDEX IF NOT EXISTS active_task_members ON participation(task_id,id) WHERE left_at IS NULL;`);
  function track(table: string, event: string, source: string, when = "AFTER") {
    db.exec(`CREATE TRIGGER IF NOT EXISTS task_summary_${table}_${when === "BEFORE" ? "replace_" : ""}${event.split(" ")[0]} ${when} ${event} ON ${table} BEGIN
      INSERT INTO task_summary_revisions(task_id) ${source}
      ON CONFLICT(task_id) DO UPDATE SET revision=excluded.revision;
    END;`);
  }
  for (const table of ["tasks", "participation", "focus", "deadline_events", "task_status", "task_execution_events"]) {
    const key = table === "tasks" ? "id" : "task_id";
    const current = `SELECT NEW.${key} WHERE NEW.${key} IS NOT NULL`;
    const prior = `SELECT OLD.${key} WHERE OLD.${key} IS NOT NULL`;
    // REPLACE can silently delete a conflicting row without running DELETE
    // triggers. Capture its old task before it disappears on another writer.
    if (key === "task_id") {
      const replaced = `SELECT task_id FROM ${table} WHERE id=NEW.id AND task_id IS NOT NULL AND task_id IS NOT NEW.task_id`;
      track(table, "INSERT", replaced, "BEFORE");
      track(table, "UPDATE OF id", replaced, "BEFORE");
    }
    track(table, "INSERT", current);
    track(table, "DELETE", prior);
    track(table, "UPDATE", `${current} UNION ALL ${prior} AND OLD.${key} IS NOT NEW.${key}`);
  }
  const completion = (row: string) => `SELECT task_id FROM task_status WHERE id=${row}.status_id`;
  track("task_completion_details", "INSERT", completion("NEW"));
  track("task_completion_details", "DELETE", completion("OLD"));
  track("task_completion_details", "UPDATE", `${completion("NEW")} UNION ${completion("OLD")}`);
  const affected = (id: string) => `SELECT id FROM tasks WHERE created_by=${id}
    UNION SELECT task_id FROM participation WHERE trajectory_id=${id} AND left_at IS NULL`;
  track("trajectories", "INSERT", affected("NEW.id"));
  track("trajectories", "DELETE", affected("OLD.id"));
  track("trajectories", "UPDATE OF name,id", `${affected("OLD.id")} UNION ${affected("NEW.id")}`);
}

// Use only the latest transition, never an outcome from before a reopen.
const transition = `LEFT JOIN task_status st ON st.id=(SELECT max(id) FROM task_status WHERE task_id=t.id)
  LEFT JOIN task_completion_details c ON c.status_id=st.id`;
const columns = `t.*, (SELECT deadline FROM deadline_events WHERE task_id=t.id ORDER BY id DESC LIMIT 1) AS deadline,
  st.created_at AS status_changed_at,
  CASE WHEN t.status='closed' THEN coalesce(c.outcome,'unspecified') END AS outcome,
  coalesce((SELECT mode FROM task_execution_events WHERE task_id=t.id ORDER BY id DESC LIMIT 1),'enabled') AS execution_mode,
  (SELECT name FROM trajectories WHERE id = t.created_by) AS creator,
  (SELECT json_group_array(json_object('id', x.id, 'name', x.name, 'focused', x.focused)) FROM (
    SELECT r.id, r.name, EXISTS (SELECT 1 FROM focus f WHERE f.trajectory_id = r.id AND f.task_id = p.task_id AND f.ended_at IS NULL) AS focused
    FROM participation p JOIN trajectories r ON r.id = p.trajectory_id WHERE p.task_id = t.id AND p.left_at IS NULL ORDER BY p.id) x) AS participants`;

function project(row: Record<string, SQLOutputValue>) {
  const participants = JSON.parse(row.participants as string) as TaskInfo["participants"];
  participants.forEach(Object.freeze);
  return Object.freeze({ ...row, participants: Object.freeze(participants) }) as unknown as TaskInfo;
}

function position(rows: TaskInfo[], id: number) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (rows[mid]!.id < id) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function taskSummaryReader(db: DatabaseSync) {
  const full = db.prepare(`SELECT ${columns} FROM tasks t ${transition} ORDER BY t.id`);
  const latest = db.prepare("SELECT coalesce(max(revision),0) AS revision FROM task_summary_revisions");
  const tail = db.prepare(`SELECT s.task_id,s.revision,${columns} FROM task_summary_revisions s
    LEFT JOIN tasks t ON t.id=s.task_id ${transition} WHERE s.revision > ? ORDER BY s.revision`);
  let snapshot: TaskInfo[] | undefined;
  let seen = 0;
  return () => {
    // A caller inside a transaction can see provisional rows and revision numbers
    // that might be reused after rollback. Never publish them into the cache.
    if (db.isTransaction) return full.all().map(project);
    if (!snapshot) {
      // Sample first: a racing commit can be replayed, but cannot be missed.
      seen = Number(latest.get()!.revision);
      snapshot = full.all().map(project);
    } else {
      const changes = tail.all(seen);
      if (!changes.length) return snapshot;
      const next = snapshot.slice();
      for (const { task_id, revision: _revision, ...row } of changes) {
        const i = position(next, Number(task_id));
        const exists = next[i]?.id === task_id;
        if (row.id !== null) next.splice(i, exists ? 1 : 0, project(row));
        else if (exists) next.splice(i, 1);
      }
      seen = Number(changes.at(-1)!.revision);
      snapshot = next;
    }
    Object.freeze(snapshot);
    return snapshot;
  };
}
