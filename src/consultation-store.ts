import type { DatabaseSync } from "node:sqlite";
import type { Consultation } from "./core/consultation.ts";

export const consultationSchema = `
CREATE TABLE IF NOT EXISTS consultations (
  id INTEGER PRIMARY KEY,
  record TEXT NOT NULL,
  snapshots TEXT NOT NULL,
  requester_id TEXT REFERENCES trajectories(id)
);
CREATE TABLE IF NOT EXISTS consultation_attempts (
  id INTEGER PRIMARY KEY,
  consultation_id INTEGER NOT NULL REFERENCES consultations(id),
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  participant_id TEXT NOT NULL REFERENCES trajectories(id),
  phase TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  outcome TEXT,
  cost REAL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER
);
CREATE INDEX IF NOT EXISTS consultation_attempts_task ON consultation_attempts(task_id, ended_at);
`;

/** Private frozen evidence for the ephemeral branch; never part of browser/operation projections. */
interface ConsultationSnapshot {
  id: string;
  name: string;
  model: string;
  effort: string;
  context: string;
  taskContext?: string;
}

interface ConsultationRow {
  id: number;
  record: string;
  linked_answer: string | null;
  linked_feedback: string | null;
  linked_actor: string | null;
}

function record(row: ConsultationRow): Consultation {
  const c = { ...JSON.parse(row.record), id: row.id } as Consultation;
  // Linked answers remain authoritative, including legacy records and the short interval before the watcher runs.
  if (row.linked_answer != null) c.decision = JSON.parse(row.linked_answer);
  if (row.linked_actor != null) c.resolvedBy = JSON.parse(row.linked_actor);
  if (row.linked_feedback != null) c.feedback = JSON.parse(row.linked_feedback);
  return c;
}

export function consultationStore(db: DatabaseSync) {
  const linked = ` FROM consultations c LEFT JOIN elicitations e ON e.id=json_extract(c.record,'$.elicitationId')`;
  const projection = `SELECT c.id,c.record,e.answer AS linked_answer,e.resolved_by AS linked_actor,e.feedback AS linked_feedback${linked}`;
  const get = (id: number) => {
    const row = db.prepare(`${projection} WHERE c.id=?`).get(id) as unknown as ConsultationRow | undefined;
    if (!row) throw new Error(`No consultation ${id}.`);
    return record(row);
  };
  const list = () => (db.prepare(`${projection} ORDER BY c.id DESC`).all() as unknown as ConsultationRow[]).map(record);
  return {
    create(
      value: Omit<Consultation, "id">,
      requesterId: string | null,
      snapshots: ConsultationSnapshot[],
      position?: { seq: number; callId: number | null },
    ) {
      const result = db
        .prepare("INSERT INTO consultations(record, snapshots, requester_id, source_seq) VALUES (?,?,?,?)")
        .run(
          JSON.stringify(value),
          JSON.stringify(snapshots),
          requesterId,
          position && (position.seq >= 0 || position.callId !== null) ? position.seq : null,
        );
      return { ...value, id: Number(result.lastInsertRowid) };
    },
    get,
    list,
    active: () =>
      (
        db
          .prepare(
            `${projection} WHERE json_extract(c.record,'$.phase') NOT IN ('complete','cancelled') ORDER BY c.id DESC`,
          )
          .all() as unknown as ConsultationRow[]
      ).map(record),
    requesterId: (id: number) =>
      db.prepare("SELECT requester_id FROM consultations WHERE id=?").get(id)!.requester_id as string | null,
    interruptAttempts() {
      // No branch can ever resume. Discard private frozen prompts, not public judgments or accounting.
      db.prepare(
        `UPDATE consultations SET snapshots='[]' WHERE snapshots!='[]' AND json_extract(record,'$.phase') NOT IN ('complete','cancelled')`,
      ).run();
      db.prepare(`UPDATE consultation_attempts SET ended_at=?,outcome='interrupted' WHERE ended_at IS NULL`).run(
        new Date().toISOString(),
      );
    },
    replace(value: Consultation, expected: Consultation["phase"]) {
      return (
        db
          .prepare(`UPDATE consultations SET record=?, snapshots='[]' WHERE id=? AND json_extract(record,'$.phase')=?`)
          .run(JSON.stringify(value), value.id, expected).changes > 0
      );
    },
  };
}
