import type { DatabaseSync } from "node:sqlite";
import type { TeamAck } from "./core/team.ts";

// Kept with local history, not in the transport or the hub's store. One receipt per
// addressed delivery (a broadcast can have several destinations on this installation).
export const teamReceiptSchema = `
CREATE TABLE IF NOT EXISTS team_aliases (
  pairing TEXT NOT NULL, name TEXT NOT NULL, agent TEXT NOT NULL,
  PRIMARY KEY(pairing, name)
);
CREATE TABLE IF NOT EXISTS team_receipts (
  id TEXT PRIMARY KEY,
  installation TEXT NOT NULL,
  sender TEXT NOT NULL,
  message_id INTEGER UNIQUE REFERENCES messages(id),
  created TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS team_starts ON team_receipts(installation, created) WHERE created IS NOT NULL;
`;

export function teamReceipts(db: DatabaseSync) {
  return {
    // A retired name must not publish its next, unrelated holder.
    teamAlias(pairing: string, name: string, id: string) {
      const row = db.prepare("SELECT agent FROM team_aliases WHERE pairing=? AND name=?").get(pairing, name);
      if (row) return row.agent === id;
      db.prepare("INSERT INTO team_aliases VALUES (?,?,?)").run(pairing, name, id);
      return true;
    },
    teamReceipt(id: string): TeamAck | undefined {
      const row = db.prepare("SELECT created, error FROM team_receipts WHERE id=?").get(id);
      if (!row) return;
      if (row.error !== null) return { id, error: String(row.error) };
      return row.created === null ? { id } : { id, created: String(row.created) };
    },
    recordTeamReceipt(ack: TeamAck, installation: string, sender: string, message: number | null) {
      db.prepare(
        "INSERT INTO team_receipts (id,installation,sender,message_id,created,error) VALUES (?,?,?,?,?,?)",
      ).run(ack.id, installation, sender, message, ack.created ?? null, ack.error ?? null);
    },
    // A checkpoint restored as a different installation does not opt its agents into sharing.
    teamCreated: (installation: string) =>
      db
        .prepare("SELECT created FROM team_receipts WHERE installation=? AND created IS NOT NULL")
        .all(installation)
        .map((row) => String(row.created)),
  };
}
