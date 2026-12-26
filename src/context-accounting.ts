import type { DatabaseSync } from "node:sqlite";

export const contextAccountingSchema = `
-- Only calibrated dispatches have a row. Otherwise context_tokens is itself the
-- raw estimate, including on older hosts. Keep the reference for audit/replay.
CREATE TABLE IF NOT EXISTS context_calibrations (
  inference_id INTEGER PRIMARY KEY REFERENCES inferences(id),
  raw_tokens INTEGER NOT NULL,
  baseline_id INTEGER NOT NULL REFERENCES inferences(id)
);
-- A save-only checkpoint keeps exactly the previous stack. No other version
-- transition implies compatibility, even a rollback or a fork of the same agent.
CREATE TABLE IF NOT EXISTS context_continuity (
  version_id INTEGER PRIMARY KEY REFERENCES stack_versions(id),
  previous_id INTEGER NOT NULL REFERENCES stack_versions(id) CHECK(previous_id < version_id)
);`;

export function contextAccounting(db: DatabaseSync) {
  // An outcome and its assistant entry commit together. Only trust a direct
  // successor, not a later response after a gap or an interrupted dispatch.
  const measured = db.prepare(`SELECT i.id, i.model, coalesce(c.raw_tokens, i.context_tokens) AS raw,
      u.input_tokens + u.cache_read_tokens + u.cache_write_tokens AS prompt
    FROM inferences i JOIN entry_usage u ON u.trajectory_id=i.trajectory_id AND u.seq=i.through_seq+1
    LEFT JOIN context_calibrations c ON c.inference_id=i.id
    WHERE i.trajectory_id=? AND i.stack_version_id=? AND i.stop_reason IN ('stop','toolUse','length')
      AND u.input_tokens >= 0 AND u.cache_read_tokens >= 0 AND u.cache_write_tokens >= 0 AND prompt > 0
    ORDER BY i.id DESC LIMIT 1`);
  const previous = db.prepare("SELECT previous_id FROM context_continuity WHERE version_id=?");
  const link = db.prepare("INSERT INTO context_continuity VALUES (?, ?)");
  const record = db.prepare("INSERT INTO context_calibrations VALUES (?, ?, ?)");
  return {
    link: (version: number, prior: number) => link.run(version, prior),
    record: (id: number, calibration: { raw: number; baseline: number }) =>
      record.run(id, calibration.raw, calibration.baseline),
    baseline(this: void, trajectory: string, version: number, model: string) {
      // Search newest first. A model change invalidates the calibration even
      // if an older dispatch on this stack used the requested model.
      for (;;) {
        const row = measured.get(trajectory, version) as
          | { id: number; model: string; raw: number; prompt: number }
          | undefined;
        if (row) return row.model === model ? row : undefined;
        const parent = previous.get(version);
        if (!parent) return undefined;
        version = Number(parent.previous_id);
      }
    },
  };
}
