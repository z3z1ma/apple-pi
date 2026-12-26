import type { DatabaseSync } from "node:sqlite";

// A repair is a detached branch, not an edit. Its inference and entry rows have
// normal ownership, replay, accounting and search, but it is never a working head.
export const recoverySchema = `CREATE TABLE IF NOT EXISTS context_recoveries (
  rejected_id INTEGER PRIMARY KEY REFERENCES inferences(id),
  repair_version INTEGER NOT NULL UNIQUE REFERENCES stack_versions(id),
  replacement_version INTEGER REFERENCES stack_versions(id),
  failure TEXT,
  recovery_run INTEGER NOT NULL REFERENCES coordination_runs(id)
);
CREATE INDEX IF NOT EXISTS recovery_run ON context_recoveries(recovery_run);
CREATE INDEX IF NOT EXISTS repairing ON context_recoveries(repair_version)
  WHERE replacement_version IS NULL AND failure IS NULL;`;

export function contextRecoveries(db: DatabaseSync) {
  const active =
    db.prepare(`SELECT r.repair_version FROM context_recoveries r INDEXED BY repairing CROSS JOIN inferences i ON i.id=r.rejected_id
    WHERE r.failure IS NULL AND r.replacement_version IS NULL AND i.trajectory_id=?`);
  const detached = db.prepare(
    `SELECT i.stack_version_id AS head FROM context_recoveries r JOIN inferences i ON i.id=r.rejected_id WHERE repair_version=?`,
  );
  // After a crash Pi supplies an interruption result for an unanswered
  // tool call. It still belongs to the branch that issued the call.
  const answering = db.prepare(`SELECT repair_version FROM context_recoveries WHERE repair_version=(
    SELECT stack_version_id FROM entries WHERE trajectory_id=? AND role='assistant' ORDER BY seq DESC LIMIT 1)`);
  const changed = db.prepare(`UPDATE supervisor_epoch SET revision=revision+1 WHERE EXISTS (
    SELECT 1 FROM inferences i JOIN supervisors s USING(trajectory_id) WHERE i.id=? AND s.root=1)`);
  return {
    branch(id: string, role: string | null) {
      const row = role === "toolResult" ? answering.get(id) : active.get(id);
      return row?.repair_version as number | undefined;
    },
    head: (version: number) => Number(detached.get(version)?.head ?? version),
    detached: (version: number) => !!detached.get(version),
    interrupt() {
      db.exec(`UPDATE context_recoveries SET failure='Host stopped during context recovery.'
        WHERE replacement_version IS NULL AND failure IS NULL`);
    },
    // An older host may already have recorded the rejection. Don't submit
    // the same overflowing prefix again just to elicit the same error.
    previous(id: string, version: number, model: string) {
      return db
        .prepare(`SELECT id,error,through_seq FROM inferences WHERE id=(SELECT max(id) FROM inferences WHERE trajectory_id=?)
        AND model=? AND stack_version_id=? AND stop_reason='error' AND error IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM context_recoveries WHERE rejected_id=inferences.id)`)
        .get(id, model, version) as { id: number; error: string; through_seq: number } | undefined;
    },
    begin(id: string, rejected: number, version: number, run: string) {
      if (active.get(id)) throw new Error("Already repairing this context.");
      db.prepare("INSERT INTO context_recoveries(rejected_id,repair_version,recovery_run) VALUES (?,?,?)").run(
        rejected,
        version,
        run,
      );
      changed.run(rejected);
    },
    failedReplacement(rejected: number, failure: string) {
      db.prepare("UPDATE context_recoveries SET failure=? WHERE rejected_id=? AND replacement_version IS NOT NULL").run(
        failure,
        rejected,
      );
      changed.run(rejected);
    },
    end(rejected: number, outcome: string | number) {
      const result = db
        .prepare(`UPDATE context_recoveries SET replacement_version=?,failure=? WHERE rejected_id=?
        AND replacement_version IS NULL AND failure IS NULL`)
        .run(typeof outcome === "number" ? outcome : null, typeof outcome === "string" ? outcome : null, rejected);
      if (!result.changes) throw new Error("Context repair is no longer active.");
      changed.run(rejected);
    },
  };
}
