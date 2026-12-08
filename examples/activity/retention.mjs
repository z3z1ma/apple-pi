// Local housekeeping, independent of acquisition and its pilot deadline.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
export function prune(path, days, now = Date.now()) {
  if (typeof path !== "string" || !isAbsolute(path) || !existsSync(path) || days !== 30 || !Number.isFinite(now))
    throw Error("invalid retention config");
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec("PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; BEGIN IMMEDIATE");
    try {
      const end = new Date(now - days * 86400000).toISOString();
      // There is no seq-based reviewer/doorbell now. Identity is the exact three-part key.
      db.exec(
        "CREATE TEMP TABLE expired(source_key TEXT,event_id TEXT,revision TEXT,PRIMARY KEY(source_key,event_id,revision)) WITHOUT ROWID",
      );
      db.prepare("INSERT INTO expired SELECT source_key,event_id,revision FROM items WHERE received_at<=?").run(end);
      db.exec(
        "DELETE FROM review_dispositions WHERE (source_key,event_id,revision) IN (SELECT * FROM expired); DELETE FROM decisions WHERE (source_key,event_id,revision) IN (SELECT * FROM expired)",
      );
      const n = db
        .prepare("DELETE FROM items WHERE (source_key,event_id,revision) IN (SELECT * FROM expired)")
        .run().changes;
      db.exec("COMMIT");
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      return n;
    } catch (e) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw e;
    }
  } finally {
    db.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [config, ...extra] = process.argv.slice(2);
    if (!config || !isAbsolute(config) || extra.length) throw Error("invalid retention command");
    process.umask(0o077);
    const c = JSON.parse(readFileSync(config, "utf8"));
    prune(c.inbox, c.retentionDays);
  } catch {
    console.error("activity_retention_failed");
    process.exitCode = 1;
  }
}
