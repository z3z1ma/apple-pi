import type { DatabaseSync } from "node:sqlite";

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
`;

export function createCoordinationDiagnostics(db: DatabaseSync) {
  const lastSeq = (id: string) =>
    (
      db
        .prepare(`SELECT coalesce((SELECT max(seq) FROM entries WHERE trajectory_id = t.id), parent_seq, -1) AS seq
      FROM trajectories t WHERE t.id = ?`)
        .get(id) as { seq: number }
    ).seq;

  return {
    start(hostId: string, trajectoryId: string, wakeIds: number[]) {
      db.prepare(`INSERT INTO coordination_runs (host_id, trajectory_id, start_seq, wake_ids, started_at)
        VALUES (?, ?, ?, ?, ?)`).run(
        hostId,
        trajectoryId,
        lastSeq(trajectoryId),
        JSON.stringify(wakeIds),
        new Date().toISOString(),
      );
    },
    end(hostId: string, trajectoryId: string, aborted: boolean) {
      db.prepare(`UPDATE coordination_runs SET end_seq = ?, ended_at = ?, aborted = ?
        WHERE id = (SELECT max(id) FROM coordination_runs WHERE host_id = ? AND trajectory_id = ? AND ended_at IS NULL)`).run(
        lastSeq(trajectoryId),
        new Date().toISOString(),
        Number(aborted),
        hostId,
        trajectoryId,
      );
    },
    completed(trajectoryId: string, inferenceCreatedAt: string): boolean {
      return Boolean(
        db
          .prepare(`SELECT 1 FROM coordination_runs WHERE trajectory_id = ?
        AND started_at <= ? AND ended_at >= ? AND aborted = 0 ORDER BY id DESC LIMIT 1`)
          .get(trajectoryId, inferenceCreatedAt, inferenceCreatedAt),
      );
    },
    report(name?: string) {
      // Only completed runs can be classified as no-tool. A no-tool reply can be valuable; this is a signal, not a score.
      const trajectories = db
        .prepare(`WITH classified AS (
        SELECT r.*,
          EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id = w.value
            WHERE m.kind IN ('message', 'notice') AND m.sender_id IS NOT NULL AND m.sender_id != r.trajectory_id) AS peer,
          EXISTS (SELECT 1 FROM json_each(r.wake_ids) w JOIN messages m ON m.id = w.value
            WHERE m.kind = 'watcher' OR m.command_id IS NOT NULL) AS watcher,
          NOT EXISTS (SELECT 1 FROM entries e, json_each(e.entry, '$.message.content') b
            WHERE e.trajectory_id = r.trajectory_id AND e.seq > r.start_seq AND e.seq <= r.end_seq
              AND e.role = 'assistant' AND json_extract(b.value, '$.type') = 'toolCall') AS no_tools,
          (SELECT sum(u.cost) FROM entry_usage u WHERE u.trajectory_id = r.trajectory_id AND u.seq > r.start_seq AND u.seq <= r.end_seq) AS run_cost
        FROM coordination_runs r
      ), runs AS (
        SELECT trajectory_id, count(*) AS recorded_runs,
          sum(ended_at IS NULL) AS open_or_interrupted_runs,
          sum(peer) AS peer_wake_runs, sum(watcher) AS watcher_wake_runs,
          sum(ended_at IS NOT NULL AND aborted = 0 AND no_tools) AS no_tool_runs,
          sum(ended_at IS NOT NULL AND aborted = 0 AND no_tools AND (peer OR watcher)) AS peer_or_watcher_no_tool_runs,
          sum(CASE WHEN ended_at IS NOT NULL AND aborted = 0 AND no_tools AND (peer OR watcher) THEN run_cost ELSE 0 END) AS peer_or_watcher_no_tool_cost
        FROM classified GROUP BY trajectory_id
      ) SELECT u.*, t.state, coalesce(r.recorded_runs, 0) AS recorded_runs,
        coalesce(r.open_or_interrupted_runs, 0) AS open_or_interrupted_runs,
        coalesce(r.peer_wake_runs, 0) AS peer_wake_runs, coalesce(r.watcher_wake_runs, 0) AS watcher_wake_runs,
        coalesce(r.no_tool_runs, 0) AS no_tool_runs, coalesce(r.peer_or_watcher_no_tool_runs, 0) AS peer_or_watcher_no_tool_runs,
        coalesce(r.peer_or_watcher_no_tool_cost, 0) AS peer_or_watcher_no_tool_cost
        FROM usage u JOIN trajectories t ON t.id = u.trajectory_id LEFT JOIN runs r ON r.trajectory_id = t.id
        WHERE (? IS NULL OR u.name = ?) ORDER BY u.name`)
        .all(name ?? null, name ?? null);
      if (name && trajectories.length === 0) throw new Error(`No trajectory ${name}.`);
      const tasks = db
        .prepare(`SELECT t.id, t.title, t.status,
        (SELECT count(*) FROM task_state_events e WHERE e.task_id = t.id) AS state_revisions,
        (SELECT max(e.created_at) FROM task_state_events e WHERE e.task_id = t.id) AS last_state_revision,
        (SELECT count(*) FROM tasks c WHERE c.parent_id = t.id) AS children,
        (SELECT count(*) FROM tasks c WHERE c.parent_id = t.id AND c.status = 'closed') AS children_closed,
        (SELECT count(*) FROM messages m WHERE m.task_id = t.id AND m.is_request AND NOT EXISTS
          (SELECT 1 FROM messages a WHERE a.answers = m.id)) AS unanswered_requests
        FROM tasks t ORDER BY t.id`)
        .all();
      return { trajectories, tasks };
    },
  };
}
