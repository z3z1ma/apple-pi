import type { DatabaseSync } from "node:sqlite";
import { reviewBrief } from "./supervisor.ts";

// A plain final reply, select and yield all have outcome=suspended. Only the
// former ends in a final assistant message (rather than a tool call). Use the
// run's own inference, transcript interval and host-captured text throughout.
const final = `(SELECT stop_reason FROM inferences WHERE id=(SELECT max(inference_id)
  FROM inference_run_owners WHERE run_id=NEW.run_id)) IN ('stop','length')`;
const reply = `(SELECT id FROM entries WHERE trajectory_id=r.trajectory_id
  AND seq>r.start_seq AND seq<=r.end_seq AND role='assistant' ORDER BY seq DESC LIMIT 1)`;
const now = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

export function installReviews(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS supervisor_reviews (
      id INTEGER PRIMARY KEY, agent TEXT REFERENCES trajectories(id),
      trigger TEXT NOT NULL CHECK(trigger IN ('manual','output','periodic','settled')),
      requested TEXT NOT NULL DEFAULT (${now}), started TEXT, ended TEXT,
      status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','reported','failed','interrupted','finished')),
      supervisor TEXT REFERENCES supervisors(trajectory_id), entry TEXT, body TEXT,
      reply TEXT, subject_run INTEGER REFERENCES coordination_runs(id), report_run INTEGER REFERENCES coordination_runs(id)
    );
    CREATE INDEX IF NOT EXISTS supervisor_past_history ON supervisor_publications(at,id);
    CREATE INDEX IF NOT EXISTS supervisor_history ON supervisor_reviews(requested,id);
    CREATE INDEX IF NOT EXISTS supervisor_subject_history ON supervisor_reviews(agent,requested,id);
    CREATE INDEX IF NOT EXISTS supervisor_last_ended ON supervisor_reviews(ended,id) WHERE ended IS NOT NULL;
    CREATE INDEX IF NOT EXISTS supervisor_pending_history ON supervisor_reviews(requested,id) WHERE status IN ('running','queued');
    CREATE UNIQUE INDEX IF NOT EXISTS supervisor_active ON supervisor_reviews(status) WHERE status='running';
    CREATE UNIQUE INDEX IF NOT EXISTS supervisor_report ON supervisor_reviews(report_run) WHERE report_run IS NOT NULL;
    CREATE INDEX IF NOT EXISTS steering_by_sender ON messages(sender_id,created_at) WHERE kind='message';
    CREATE INDEX IF NOT EXISTS supervisor_workspace_reports ON supervisor_reviews(requested,id)
      WHERE agent IS NULL AND status='reported' AND body IS NOT NULL AND body!='';
    CREATE INDEX IF NOT EXISTS supervisor_reviewed ON supervisor_reviews(subject_run)
      WHERE status='reported' AND body IS NOT NULL AND body!='';
    CREATE INDEX IF NOT EXISTS supervisor_queue ON supervisor_reviews(trigger,id) WHERE status='queued';

    -- The owner view refreshes on review changes and on delivery of steering,
    -- which can happen well after the investigation finished (quiet mail).
    CREATE TABLE IF NOT EXISTS supervisor_epoch (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);
    INSERT OR IGNORE INTO supervisor_epoch VALUES (1,0);
    CREATE TRIGGER IF NOT EXISTS supervisor_queued AFTER INSERT ON supervisor_reviews BEGIN
      UPDATE supervisor_epoch SET revision=revision+1;
    END;
    DROP TRIGGER IF EXISTS supervisor_changed;
    CREATE TRIGGER supervisor_changed AFTER UPDATE OF status,expiry_detail ON supervisor_reviews BEGIN
      UPDATE supervisor_epoch SET revision=revision+1;
    END;
    CREATE TRIGGER IF NOT EXISTS supervisor_delivered AFTER UPDATE OF entry_id ON deliveries
    WHEN NEW.entry_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM messages m JOIN supervisors s ON s.trajectory_id=m.sender_id
      WHERE m.id=NEW.message_id AND m.kind='message' AND s.root=1) BEGIN
      UPDATE supervisor_epoch SET revision=revision+1;
    END;

    CREATE TABLE IF NOT EXISTS supervisor_review_runs (
      run_id INTEGER PRIMARY KEY REFERENCES coordination_runs(id), review_id INTEGER NOT NULL REFERENCES supervisor_reviews(id)
    );
    CREATE INDEX IF NOT EXISTS runs_by_review ON supervisor_review_runs(review_id);
    CREATE TRIGGER IF NOT EXISTS supervisor_run AFTER INSERT ON coordination_runs BEGIN
      INSERT INTO supervisor_review_runs SELECT NEW.id,id FROM supervisor_reviews
        WHERE status='running' AND supervisor=NEW.trajectory_id;
    END;

    -- The previous aggregate has no recoverable subject. Preserve its single
    -- pending workspace check rather than guessing agents or replaying history.
    UPDATE supervisor_progress SET output=max(output,16000), settled=0 WHERE settled>0;

    CREATE TRIGGER IF NOT EXISTS supervisor_request AFTER INSERT ON run_completions
    WHEN NEW.outcome!='interrupted' AND (NEW.outcome!='suspended' OR ${final}) BEGIN
      INSERT INTO supervisor_reviews(agent,trigger,requested,subject_run,reply)
        SELECT r.trajectory_id,'settled',r.ended_at,r.id,
          CASE WHEN NEW.outcome='suspended' AND json_extract(NEW.metadata,'$.message') IS NOT NULL THEN ${reply} END
        FROM coordination_runs r JOIN supervisor_pending p USING(trajectory_id) WHERE r.id=NEW.run_id;
      DELETE FROM supervisor_pending WHERE trajectory_id=(SELECT trajectory_id FROM coordination_runs WHERE id=NEW.run_id);
    END;

    -- Selection deliberately spans runs. A yield or exit ends this review
    -- without a report; a later unsolicited wake can't inherit its scope.
    DROP TRIGGER IF EXISTS supervisor_result;
    CREATE TRIGGER supervisor_result AFTER INSERT ON run_completions
    WHEN EXISTS (SELECT 1 FROM supervisor_review_runs WHERE run_id=NEW.run_id) BEGIN
      UPDATE supervisor_reviews SET ended=r.ended_at, report_run=r.id,
        status=CASE WHEN NEW.outcome IN ('interrupted','cancelled') THEN 'interrupted'
          WHEN NEW.outcome='failure' THEN 'failed'
          WHEN NEW.outcome='suspended' AND ${final} AND json_extract(NEW.metadata,'$.message') IS NOT NULL THEN 'reported'
          ELSE 'finished' END
        FROM coordination_runs r WHERE r.id=NEW.run_id AND status='running'
          AND supervisor_reviews.id=(SELECT review_id FROM supervisor_review_runs WHERE run_id=NEW.run_id)
          AND (NEW.outcome!='suspended' OR NOT EXISTS (SELECT 1 FROM select_waits WHERE trajectory_id=r.trajectory_id))
          -- Shutdown before consuming the wake: the same scope will resume with that delivery.
          AND (NEW.outcome NOT IN ('interrupted','cancelled') OR NOT EXISTS (
            SELECT 1 FROM json_each(r.wake_ids) w JOIN deliveries d ON d.message_id=w.value
              WHERE d.trajectory_id=r.trajectory_id AND d.entry_id IS NULL));
      -- A provider callback can beat an overdue timer after resume. Keep
      -- its transcript, but don't publish a late reply as a valid report.
      UPDATE supervisor_reviews SET status='interrupted',
        expiry_detail=coalesce(expiry_detail,'Reply did not arrive before the '||limit_minutes||'-minute review deadline.')
        WHERE report_run=NEW.run_id AND status='reported'
          AND ended>=strftime('%Y-%m-%dT%H:%M:%fZ',started,'+'||limit_minutes||' minutes');
      UPDATE supervisor_reviews SET body=json_extract(NEW.metadata,'$.message'), entry=${reply}
        FROM coordination_runs r WHERE r.id=NEW.run_id AND report_run=r.id AND status='reported';
    END;

    -- A stop during select cancels the wait with no subsequent completion.
    -- A not-yet-delivered wake, by contrast, is still durable across a hold.
    CREATE TRIGGER IF NOT EXISTS supervisor_stop AFTER UPDATE OF held,retired_at ON trajectories
    WHEN NEW.retired_at IS NOT NULL OR (NEW.held AND NEW.state='idle' AND NOT EXISTS (
      SELECT 1 FROM deliveries WHERE trajectory_id=NEW.id AND entry_id IS NULL AND wake)) BEGIN
      UPDATE supervisor_reviews SET ended=${now}, status='interrupted' WHERE supervisor=NEW.id AND status='running';
    END;`);
  // Keep the existing status CHECK and distinguish an owner's dismissal from
  // other interruptions (including disabling automatic settlement reviews).
  if (!db.prepare("SELECT 1 FROM pragma_table_info('supervisor_reviews') WHERE name='dismissed_by'").get())
    db.exec("ALTER TABLE supervisor_reviews ADD COLUMN dismissed_by TEXT");
  // Existing assignments keep the original 4/5-minute clock, including across restart.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('supervisor_reviews') WHERE name='warning_minutes'").get())
    db.exec(`ALTER TABLE supervisor_reviews ADD COLUMN warning_minutes INTEGER NOT NULL DEFAULT 4;
      ALTER TABLE supervisor_reviews ADD COLUMN limit_minutes INTEGER NOT NULL DEFAULT 5;`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('supervisor_reviews') WHERE name='expiry_detail'").get())
    db.exec("ALTER TABLE supervisor_reviews ADD COLUMN expiry_detail TEXT");
}

type Review = { id: number; agent: string | null; trigger: string; subject_run: number | null; reply: string | null };

type Clock = { warningMinutes: number; limitMinutes: number };

function instruction(row: Review, clock: Clock) {
  const focus = row.agent ? `trajectory:${row.agent}` : "workspace";
  const run = row.subject_run ? ` · run ${row.subject_run}` : "";
  const target = row.reply ? ` · entry:${row.agent}/${row.reply}` : "";
  const reason = row.trigger === "periodic" ? "active work check" : row.trigger;
  const timing = `Report warning at ${clock.warningMinutes} min; hard stop at ${clock.limitMinutes} min from assignment, including waits.`;
  return `Supervisor review: ${focus}${run}${target} · ${reason} · review #${row.id}\n${timing}\n${reviewBrief(row.agent ? "trajectory" : "workspace")}`;
}

export function reviews(db: DatabaseSync) {
  const latest = db.prepare(`SELECT 'review-'||id AS id FROM supervisor_reviews
    WHERE agent IS NULL AND status='reported' AND body IS NOT NULL AND body!='' ORDER BY requested DESC,id DESC LIMIT 1`);
  const reviewed = db.prepare(`SELECT 1 FROM supervisor_reviews
    WHERE subject_run=? AND status='reported' AND body IS NOT NULL AND body!='' LIMIT 1`);
  const revision = db.prepare(`SELECT json_array(revision,
    (SELECT max(seq) FROM entries WHERE trajectory_id=(SELECT supervisor FROM supervisor_reviews WHERE status='running'))
    ) AS value FROM supervisor_epoch`);
  const manual = db.prepare(
    `SELECT * FROM supervisor_reviews WHERE status='queued' AND trigger='manual' ORDER BY id LIMIT 1`,
  );
  const settled = db.prepare(
    `SELECT * FROM supervisor_reviews WHERE status='queued' AND trigger='settled' ORDER BY id LIMIT 1`,
  );
  const output = db.prepare(
    "SELECT 1 FROM supervisor_progress,supervisor_schedule WHERE enabled AND tokens>0 AND output>=tokens",
  );
  const clock = "warning_minutes AS warningMinutes, limit_minutes AS limitMinutes";
  const active = db.prepare(`SELECT id,supervisor,started,${clock} FROM supervisor_reviews WHERE status='running'`);
  const previous = db.prepare(`SELECT agent FROM supervisor_review_runs r JOIN supervisor_reviews q ON q.id=r.review_id
    ORDER BY run_id DESC LIMIT 1`);
  const workspace = db.prepare("INSERT INTO supervisor_reviews(trigger) VALUES (?) RETURNING *");
  const start = db.prepare(`UPDATE supervisor_reviews SET status='running', started=${now}, supervisor=?,
    (warning_minutes,limit_minutes)=(SELECT warning_minutes,limit_minutes FROM supervisor_timing)
    WHERE id=? RETURNING ${clock}`);
  // One queue can stay busy indefinitely. Alternate scopes when both are due;
  // one workspace investigation can handle both active work and output.
  function automaticReview(periodic: boolean) {
    const subject = settled.get();
    if (subject && !previous.get()?.agent) return subject;
    if (periodic) return workspace.get("periodic");
    return output.get() ? workspace.get("output") : subject;
  }
  return {
    workspaceReport: () => (latest.get()?.id as string | undefined) ?? null,
    supervisorRunning: () => !!active.get(),
    activeReview: () => active.get() as (Clock & { id: number; supervisor: string; started: string }) | undefined,
    // SDK settlement can replace the abort reason with a generic cancellation.
    // Record it on the assignment without ending a still-running invocation.
    recordReviewExpiry(id: number, detail: string) {
      db.prepare(
        "UPDATE supervisor_reviews SET expiry_detail=? WHERE id=? AND status='running' AND expiry_detail IS NULL",
      ).run(detail, id);
    },
    interruptReview(id: number, detail: string) {
      db.prepare(
        `UPDATE supervisor_reviews SET status='interrupted', ended=${now}, expiry_detail=coalesce(expiry_detail,?) WHERE id=? AND status='running'`,
      ).run(detail, id);
    },
    supervisorRevision: () => String(revision.get()!.value),
    reviewed: (run: string) => !!reviewed.get(run),
    dismissReview(id: number, person: string) {
      return (
        db
          .prepare(
            `UPDATE supervisor_reviews SET status='interrupted', ended=${now}, dismissed_by=? WHERE id=? AND status='queued'`,
          )
          .run(person, id).changes === 1
      );
    },
    enqueueReview(agent?: string) {
      // Freeze the last finished turn at request time. An active investigation
      // must not turn a later reply green just because the report arrived later.
      db.prepare(`INSERT INTO supervisor_reviews(trigger,agent,subject_run) VALUES ('manual',:agent,
        (SELECT id FROM coordination_runs WHERE trajectory_id=:agent AND ended_at IS NOT NULL ORDER BY id DESC LIMIT 1))`).run(
        { agent: agent ?? null },
      );
    },
    manualReviewQueued: () => !!manual.get(),
    reviewDue(automatic: boolean) {
      return !active.get() && !!(manual.get() || (automatic && (settled.get() || output.get())));
    },
    // Call in the transaction recording the waking host fact. Only one review
    // may own the Supervisor's next answer, even when a manual request arrives.
    dispatchReview(supervisor: string, automatic: boolean, periodic = false) {
      if (active.get()) return;
      const next = manual.get() ?? (automatic ? automaticReview(periodic) : undefined);
      if (!next) return;
      const timing = start.get(supervisor, next.id!) as Clock;
      if (!next.agent && (next.trigger !== "periodic" || output.get()))
        db.exec("UPDATE supervisor_progress SET output=0");
      return { fact: instruction(next as Review, timing), workspace: !next.agent };
    },
  };
}
