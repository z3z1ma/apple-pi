import type { DatabaseSync } from "node:sqlite";

import type { SupervisorSettings } from "./browser-contract.ts";
import { installReviews, reviews } from "./supervisor-reviews.ts";

type Progress = { output: number; settled: number };

export function progress(db: DatabaseSync) {
  const running = db.prepare(`SELECT 1 FROM trajectories WHERE state='running' AND held=0 AND id!='workspace'
    AND id NOT IN (SELECT trajectory_id FROM supervisors) LIMIT 1`);
  const read = db.prepare(
    "SELECT output, (SELECT count(*) FROM supervisor_reviews WHERE status='queued' AND trigger='settled') AS settled FROM supervisor_progress WHERE id=1",
  );
  const latest = db.prepare("SELECT trajectory_id FROM supervisors WHERE root=1 ORDER BY revision DESC LIMIT 1");
  const register = db.prepare("INSERT OR REPLACE INTO supervisors(trajectory_id,root) VALUES (?,1)");
  const member = db.prepare("SELECT 1 FROM supervisors WHERE trajectory_id=?");
  return {
    workerRunning: () => !!running.get(),
    supervisorProgress: () => read.get() as Progress,
    supervisorSchedule() {
      const row = db.prepare("SELECT * FROM supervisor_schedule JOIN supervisor_timing USING(id)").get()!;
      return {
        enabled: !!row.enabled,
        intervalMinutes: Number(row.minutes),
        warningMinutes: Number(row.warning_minutes),
        limitMinutes: Number(row.limit_minutes),
        outputTokens: Number(row.tokens),
        settled: !!row.settled,
      };
    },
    // In the settings transaction. Disabled triggers start fresh on re-enable;
    // leave manual requests, active reviews and the Stop All hold alone.
    setSupervisorSchedule({
      enabled,
      intervalMinutes,
      outputTokens,
      settled,
      warningMinutes,
      limitMinutes,
    }: SupervisorSettings) {
      db.prepare("UPDATE supervisor_timing SET warning_minutes=?, limit_minutes=?").run(warningMinutes, limitMinutes);
      db.prepare("UPDATE supervisor_schedule SET enabled=?, minutes=?, tokens=?, settled=?").run(
        +enabled,
        intervalMinutes,
        outputTokens,
        +settled,
      );
      if (!enabled || !outputTokens) db.exec("UPDATE supervisor_progress SET output=0");
      if (!enabled || !settled)
        db.exec(`DELETE FROM supervisor_pending;
        UPDATE supervisor_reviews SET status='interrupted', ended=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE status='queued' AND trigger='settled';`);
    },
    supervisorPaused: () => !!db.prepare("SELECT paused FROM supervisor_progress").get()!.paused,
    pauseSupervisor: (paused: boolean) => db.prepare("UPDATE supervisor_progress SET paused=?").run(+paused),
    ...reviews(db),
    supervisorId() {
      return latest.get()?.trajectory_id as string | undefined;
    },
    registerSupervisor(id: string) {
      register.run(id);
    },
    isSupervisor(id: string) {
      return !!member.get(id);
    },
  };
}

// Install after derived tables are built. Start at zero, never replay history.
// Rebuilding usage_totals INSERTs its initial values; only new responses UPDATE
// them. The writers record progress in the transaction recording the work.
export function installProgress(db: DatabaseSync) {
  // Keep superseded identities: late writes from any Supervisor must not wake its successor.
  db.exec(`SAVEPOINT install_progress;
    CREATE TABLE IF NOT EXISTS supervisors (
      revision INTEGER PRIMARY KEY, trajectory_id TEXT NOT NULL UNIQUE, root INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS supervisor_child AFTER INSERT ON trajectories
    WHEN NEW.started_by IN (SELECT trajectory_id FROM supervisors) BEGIN
      INSERT INTO supervisors(trajectory_id,root) VALUES (NEW.id,0);
    END;
    CREATE TABLE IF NOT EXISTS supervisor_publications (
      id INTEGER PRIMARY KEY, author_id TEXT NOT NULL, entry_id TEXT, at TEXT NOT NULL,
      body TEXT NOT NULL, refs TEXT NOT NULL, agents TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS supervisor_progress (
      id INTEGER PRIMARY KEY CHECK(id=1), output INTEGER NOT NULL, settled INTEGER NOT NULL, paused INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO supervisor_progress VALUES (1,0,0,0);
    CREATE TABLE IF NOT EXISTS supervisor_schedule (
      id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL, minutes INTEGER NOT NULL,
      tokens INTEGER NOT NULL, settled INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO supervisor_schedule VALUES (1,1,10,16000,1);
    -- Keep the schedule's column count compatible with older hosts' positional insert above.
    CREATE TABLE IF NOT EXISTS supervisor_timing (
      id INTEGER PRIMARY KEY CHECK(id=1),
      warning_minutes INTEGER NOT NULL CHECK(warning_minutes>=1 AND warning_minutes<limit_minutes),
      limit_minutes INTEGER NOT NULL CHECK(limit_minutes BETWEEN 2 AND 30)
    ) STRICT;
    INSERT OR IGNORE INTO supervisor_timing(id,warning_minutes,limit_minutes) VALUES (1,4,5);
    DROP TRIGGER IF EXISTS supervisor_worker_output;
    CREATE TRIGGER supervisor_worker_output AFTER UPDATE OF output_tokens ON usage_totals
    WHEN NEW.trajectory_id!='workspace' AND NEW.output_tokens>OLD.output_tokens
      AND (SELECT enabled AND tokens>0 FROM supervisor_schedule)
      AND NEW.trajectory_id NOT IN (SELECT trajectory_id FROM supervisors) BEGIN
      UPDATE supervisor_progress SET output=output+(NEW.output_tokens-OLD.output_tokens);
    END;

    -- Delivery source is assigned by the host, not parsed from message text.
    -- Count consumption rather than dispatch: mail can wait for admission or
    -- arrive during a run. Multiple messages can settle together.
    CREATE TABLE IF NOT EXISTS supervisor_pending (trajectory_id TEXT PRIMARY KEY) WITHOUT ROWID;
    DROP TRIGGER IF EXISTS supervisor_worker_addressed;
    CREATE TRIGGER supervisor_worker_addressed AFTER INSERT ON entries
    WHEN NEW.source='human' AND NEW.trajectory_id!='workspace'
      AND (SELECT enabled AND settled FROM supervisor_schedule)
      AND NEW.trajectory_id NOT IN (SELECT trajectory_id FROM supervisors) BEGIN
      INSERT OR IGNORE INTO supervisor_pending VALUES (NEW.trajectory_id);
    END;

    DROP TRIGGER IF EXISTS supervisor_settled;`);
  installReviews(db);
  // Existing assignments keep the original 4/5-minute clock, including across restart.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('supervisor_reviews') WHERE name='warning_minutes'").get())
    db.exec(`ALTER TABLE supervisor_reviews ADD COLUMN warning_minutes INTEGER NOT NULL DEFAULT 4;
      ALTER TABLE supervisor_reviews ADD COLUMN limit_minutes INTEGER NOT NULL DEFAULT 5;`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('supervisor_publications') WHERE name='archived'").get())
    db.exec("ALTER TABLE supervisor_publications ADD COLUMN archived TEXT");
  if (!db.prepare("SELECT 1 FROM pragma_table_info('supervisor_publications') WHERE name='placement'").get())
    db.exec("ALTER TABLE supervisor_publications ADD COLUMN placement TEXT");
  db.exec("RELEASE install_progress");
}
