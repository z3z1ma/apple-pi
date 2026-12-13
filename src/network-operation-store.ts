import type { DatabaseSync } from "node:sqlite";
import type { Peer } from "./core/network.ts";
import type { ExtensionFile } from "./store.ts";

// A file disappearing, changing hands, changing bytes, or losing its name
// retires its grants. Recreating it (even with identical bytes) is not consent.
export const operationGrantSchema = `
CREATE TABLE IF NOT EXISTS network_operation_grants (
 scope TEXT NOT NULL, file INTEGER NOT NULL REFERENCES extension_files(id) ON DELETE CASCADE,
 revision TEXT NOT NULL, audience TEXT NOT NULL, binding TEXT NOT NULL,
 granted_at TEXT NOT NULL, PRIMARY KEY(scope,file,audience)
);
CREATE TRIGGER IF NOT EXISTS unpublish_operation AFTER UPDATE OF owner_id,revision,state ON extension_files
WHEN OLD.owner_id IS NOT NEW.owner_id OR OLD.revision != NEW.revision OR NEW.state != 'live'
BEGIN DELETE FROM network_operation_grants WHERE file=NEW.id; END;`;

const identity = ({ id, owner, user, host }: Peer) => JSON.stringify([id, owner, user, host]);

export function operationGrants(db: DatabaseSync, current: () => string | undefined) {
  function scope() {
    const key = current();
    if (!key) throw new Error("No active network.");
    return key;
  }
  return {
    publish(file: ExtensionFile, audience: string, peer?: Peer) {
      db.prepare("INSERT OR REPLACE INTO network_operation_grants VALUES(?,?,?,?,?,?)").run(
        scope(),
        file.id,
        file.revision,
        audience,
        peer ? identity(peer) : "",
        new Date().toISOString(),
      );
    },
    revoke(file: ExtensionFile, audience: string) {
      db.prepare("DELETE FROM network_operation_grants WHERE scope=? AND file=? AND revision=? AND audience=?").run(
        scope(),
        file.id,
        file.revision,
        audience,
      );
    },
    allowed(from: Peer) {
      const rows = db
        .prepare(`SELECT file, revision FROM network_operation_grants WHERE scope=? AND
        (audience=? OR (audience=? AND binding=?))`)
        .all(scope(), `owner:${from.owner}`, `peer:${from.id}`, identity(from));
      return new Map(rows.map((row) => [Number(row.file), String(row.revision)]));
    },
  };
}
