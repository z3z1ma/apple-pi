import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync } from "node:fs";
import { dirname, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Host } from "../host.ts";
import type { Task } from "../store.ts";

export const revisionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
export const taskOwner = (task: Pick<Task, "id" | "created_by">) => JSON.stringify([task.id, task.created_by]);
export const versionLimitBytes = 8 * 1024 * 1024;

// The workspace record is readable through introspection and SQL data sources. Keep source
// snapshots and draft metadata outside it, beside the record, not inside any served home.
export function openHistory(path: string) {
  if (path !== ":memory:") {
    const fd = openSync(
      path,
      constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      0o600,
    );
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1) throw new Error("App history requires a local database.");
    } finally {
      closeSync(fd);
    }
  }
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS app_installs (id TEXT PRIMARY KEY, epoch INTEGER NOT NULL DEFAULT 0, receipt TEXT);
      CREATE TABLE IF NOT EXISTS drafts (
        person TEXT NOT NULL, path TEXT NOT NULL, owner TEXT NOT NULL, id TEXT PRIMARY KEY,
        agent TEXT NOT NULL, request TEXT NOT NULL, base TEXT NOT NULL, UNIQUE(person,path,owner)
      );
      CREATE TABLE IF NOT EXISTS previews (
        person TEXT NOT NULL, path TEXT NOT NULL, trajectory TEXT NOT NULL, revision TEXT NOT NULL,
        at INTEGER NOT NULL, image BLOB NOT NULL, UNIQUE(person,path)
      );
      CREATE TRIGGER IF NOT EXISTS retain_previews AFTER INSERT ON previews BEGIN
        DELETE FROM previews WHERE rowid IN (
          SELECT rowid FROM previews WHERE person=NEW.person ORDER BY rowid DESC LIMIT -1 OFFSET 32
        );
      END;
      CREATE TABLE IF NOT EXISTS versions (
        id INTEGER PRIMARY KEY, path TEXT NOT NULL, owner TEXT NOT NULL,
        revision TEXT NOT NULL, captured TEXT NOT NULL, source BLOB NOT NULL,
        UNIQUE (path, owner, revision)
      );
      CREATE INDEX IF NOT EXISTS newest ON versions(path, owner, id);
      CREATE TRIGGER IF NOT EXISTS retain_versions AFTER INSERT ON versions BEGIN
        DELETE FROM versions WHERE id IN (
          SELECT id FROM (
            SELECT id, row_number() OVER recent AS n, sum(length(source)) OVER recent AS bytes
            FROM versions WHERE path=NEW.path AND owner=NEW.owner WINDOW recent AS (ORDER BY id DESC)
          ) WHERE n > 30 OR bytes > 33554432
        );
      END;`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Lazy: the entry writer and hosts with no apps never need a second connection.
export function appHistory(record: string) {
  let db: DatabaseSync | undefined;
  const state = dirname(record);
  const database = () => (db ??= openHistory(record === ":memory:" ? record : `${record}.apps`));
  return {
    database,
    // An external task root may have configured ancestors. Within host state,
    // check all the way up, including trajectories/ or a nested task parent.
    localDirectory(dir: string) {
      if (!lstatSync(dir).isDirectory()) return false;
      for (let parent = dirname(dir); parent.startsWith(state + sep); parent = dirname(parent)) {
        if (!lstatSync(parent).isDirectory()) return false;
      }
      return true;
    },
    close: () => db?.close(),
    capture(path: string, owner: string, revision: string, bytes: Buffer) {
      if (bytes.length > versionLimitBytes) throw new Error("App history supports files up to 8 MiB.");
      const conn = database();
      const latest = conn.prepare("SELECT revision FROM versions WHERE path=? AND owner=? ORDER BY id DESC LIMIT 1");
      if (latest.get(path, owner)?.revision === revision) return;
      // Returning to a previous source promotes it to newest; keep just one copy.
      conn
        .prepare("INSERT OR REPLACE INTO versions(path,owner,revision,captured,source) VALUES (?,?,?,?,?)")
        .run(path, owner, revision, new Date().toISOString(), bytes);
    },
  };
}

export const historyDb = (host: Host) => host.store.appHistory.database();

// Publication checks the live owner and file before calling these. Always scope even
// content-addressed lookups to that exact app; a hash is not a capability.
export function captureVersion(host: Host, path: string, owner: string, bytes: Buffer) {
  host.store.appHistory.capture(path, owner, revisionOf(bytes), bytes);
}

export function listVersions(host: Host, path: string, owner: string) {
  return historyDb(host)
    .prepare("SELECT revision,captured,length(source) AS size FROM versions WHERE path=? AND owner=? ORDER BY id DESC")
    .all(path, owner) as { revision: string; captured: string; size: number }[];
}

export function readVersion(host: Host, path: string, owner: string, revision: string) {
  const row = historyDb(host)
    .prepare("SELECT source FROM versions WHERE path=? AND owner=? AND revision=?")
    .get(path, owner, revision);
  if (!row) throw new Error("That version is no longer in this app’s history.");
  const bytes = Buffer.from(row.source as Uint8Array);
  if (revisionOf(bytes) !== revision) throw new Error("The saved source does not match its revision.");
  return bytes;
}
