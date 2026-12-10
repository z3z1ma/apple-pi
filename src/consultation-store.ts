import type { Usage } from "@earendil-works/pi-ai";
import type { DatabaseSync } from "node:sqlite";
import { consultationTerminal, type Consultation } from "./core/consultation.ts";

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
export interface ConsultationSnapshot {
  id: string;
  name: string;
  model: string;
  effort: string;
  context: string;
  taskContext?: string;
}

interface ConsultationRow {
  id: number;
  requester_id: string | null;
  record: string;
  snapshots: string;
}

function record(row: ConsultationRow): Consultation {
  return { ...JSON.parse(row.record), id: row.id };
}

export function consultationStore(db: DatabaseSync) {
  const getRow = (id: number) => {
    const row = db.prepare("SELECT * FROM consultations WHERE id=?").get(id) as unknown as ConsultationRow | undefined;
    if (!row) throw new Error(`No consultation ${id}.`);
    return row;
  };
  const list = () =>
    (db.prepare("SELECT id,record FROM consultations ORDER BY id DESC").all() as unknown as ConsultationRow[]).map(
      record,
    );
  return {
    create(value: Omit<Consultation, "id">, requesterId: string | null, snapshots: ConsultationSnapshot[]) {
      const result = db
        .prepare("INSERT INTO consultations(record, snapshots, requester_id) VALUES (?,?,?)")
        .run(JSON.stringify(value), JSON.stringify(snapshots), requesterId);
      return { ...value, id: Number(result.lastInsertRowid) };
    },
    get: (id: number) => record(getRow(id)),
    list,
    active: () =>
      (
        db
          .prepare(
            "SELECT id,record FROM consultations WHERE json_extract(record,'$.phase') NOT IN ('complete','cancelled') ORDER BY id DESC",
          )
          .all() as unknown as ConsultationRow[]
      ).map(record),
    requesterId: (id: number) => getRow(id).requester_id,
    snapshots: (id: number) => JSON.parse(getRow(id).snapshots) as ConsultationSnapshot[],
    /** Guard phase transitions against cancellation, concurrent answers, or a stale round's completion. */
    startAttempt(value: Consultation, snapshot: ConsultationSnapshot) {
      return Number(
        db
          .prepare(
            `INSERT INTO consultation_attempts(consultation_id,task_id,participant_id,phase,model,effort,started_at) VALUES (?,?,?,?,?,?,?)`,
          )
          .run(
            value.id,
            value.task,
            snapshot.id,
            value.phase,
            snapshot.model,
            snapshot.effort,
            new Date().toISOString(),
          ).lastInsertRowid,
      );
    },
    endAttempt(id: number, outcome: string, usage?: Usage) {
      db.prepare(
        `UPDATE consultation_attempts SET ended_at=?,outcome=?,cost=?,input_tokens=?,output_tokens=?,cache_read_tokens=?,cache_write_tokens=? WHERE id=? AND ended_at IS NULL`,
      ).run(
        new Date().toISOString(),
        outcome,
        ...(usage
          ? [usage.cost.total, usage.input, usage.output, usage.cacheRead, usage.cacheWrite]
          : [null, null, null, null, null]),
        id,
      );
    },
    interruptAttempts() {
      db.prepare(`UPDATE consultation_attempts SET ended_at=?,outcome='interrupted' WHERE ended_at IS NULL`).run(
        new Date().toISOString(),
      );
    },
    replace(value: Consultation, expected: Consultation["phase"]) {
      const row = getRow(value.id);
      if (record(row).phase !== expected) return false;
      db.prepare("UPDATE consultations SET record=?, snapshots=? WHERE id=?").run(
        JSON.stringify(value),
        consultationTerminal(value.phase) ? "[]" : row.snapshots,
        value.id,
      );
      return true;
    },
  };
}
