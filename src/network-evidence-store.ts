import type { DatabaseSync } from "node:sqlite";

// An evidence grant is just a pointer to the exact citation in an outbound message.
// Reuse the reservation's immutable peer binding, actor and installation scope.
export const networkEvidenceSchema = `
CREATE TABLE IF NOT EXISTS network_file_refs (
  ref TEXT NOT NULL, message TEXT NOT NULL REFERENCES network_outbox(id),
  PRIMARY KEY(ref,message)
);`;

export function networkEvidenceStore(db: DatabaseSync) {
  return {
    runAuthor(run: string) {
      const row = db.prepare("SELECT trajectory_id FROM coordination_runs WHERE id=?").get(run);
      return row && String(row.trajectory_id);
    },
    cite(message: string, ref: string) {
      db.prepare("INSERT OR IGNORE INTO network_file_refs VALUES (?,?)").run(ref, message);
    },
    senders(scope: string, peer: string, ref: string) {
      return db
        .prepare(`SELECT DISTINCT o.actor FROM network_file_refs f
          JOIN network_outbox o ON f.message=o.id JOIN network_delivery d ON d.id=o.id
          WHERE f.ref=? AND o.scope=? AND o.peer=? AND (d.status='accepted' OR (d.status='queued' AND d.expires>?))`)
        .all(ref, scope, peer, Date.now())
        .map(({ actor }) => String(actor));
    },
  };
}
