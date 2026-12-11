import type { DatabaseSync } from "node:sqlite";
import type { EphemeralBranch } from "./core/ephemeral.ts";

export const ephemeralSchema = `
CREATE TABLE IF NOT EXISTS ephemeral_branches (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES trajectories(id),
  record TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ephemeral_branches_source ON ephemeral_branches(source_id, id DESC);
`;

type Row = { id: number; record: string };
function record(row: Row): EphemeralBranch {
  return { ...JSON.parse(row.record), id: row.id, ref: `ephemeral:${row.id}` };
}

export function ephemeralStore(db: DatabaseSync) {
  const get = (id: number) => {
    const row = db.prepare("SELECT id,record FROM ephemeral_branches WHERE id=?").get(id) as Row | undefined;
    if (!row) throw new Error(`No ephemeral branch ${id}.`);
    return record(row);
  };
  const running = () =>
    (
      db
        .prepare("SELECT id,record FROM ephemeral_branches WHERE json_extract(record,'$.status')='running'")
        .all() as Row[]
    ).map(record);
  return {
    get,
    list: (sourceId: string | null, ref: string | null = null) => {
      if (sourceId === null && ref === null) throw new Error("Specify a sourceId or ref.");
      // Match the full retained reference, including revision and fragment, not a path prefix.
      const rows = db
        .prepare(`SELECT id,record FROM ephemeral_branches b
        WHERE (? IS NULL OR b.source_id=?)
          AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(b.record,'$.refs') r WHERE r.value=?))
        ORDER BY id DESC LIMIT 50`)
        .all(sourceId, sourceId, ref, ref) as Row[];
      return rows.map(record);
    },
    running,
    create(value: Omit<EphemeralBranch, "id" | "ref">) {
      const id = Number(
        db
          .prepare("INSERT INTO ephemeral_branches(source_id,record) VALUES (?,?)")
          .run(value.sourceId, JSON.stringify(value)).lastInsertRowid,
      );
      return { ...value, id, ref: `ephemeral:${id}` as const };
    },
    progress(id: number, patch: Pick<EphemeralBranch, "turns" | "cost" | "toolCalls">) {
      const value = get(id);
      if (value.status !== "running") return value;
      const next = { ...value, ...patch };
      db.prepare("UPDATE ephemeral_branches SET record=? WHERE id=?").run(JSON.stringify(next), id);
      return next;
    },
    settle(id: number, patch: Pick<EphemeralBranch, "status" | "answer" | "error" | "cost">) {
      const value = get(id);
      if (value.status !== "running") return value;
      const resolvedAt = new Date().toISOString();
      const toolCalls = value.toolCalls?.map((call) =>
        call.status === "running"
          ? {
              ...call,
              status: patch.status === "interrupted" ? ("interrupted" as const) : ("cancelled" as const),
              resolvedAt,
            }
          : call,
      );
      const next = { ...value, ...patch, resolvedAt, ...(toolCalls ? { toolCalls } : {}) };
      db.prepare("UPDATE ephemeral_branches SET record=? WHERE id=?").run(JSON.stringify(next), id);
      return next;
    },
  };
}
