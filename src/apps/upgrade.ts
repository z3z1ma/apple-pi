import { linkSync, lstatSync, readdirSync, renameSync, unlinkSync, type BigIntStats } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openHistory } from "./history.ts";

const stat = (path: string) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const identity = (info: BigIntStats) => `${info.dev}:${info.ino}`;
const table = (db: DatabaseSync, name: string) =>
  db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
function vacant(path: string) {
  if (stat(path)) throw new Error(`Already exists: ${path}. Move it aside before retrying the Apps upgrade.`);
}
function localDirectory(path: string) {
  const info = stat(path);
  if (info && !info.isDirectory()) throw new Error(`Expected a local directory: ${path}`);
  return !!info;
}
function homes(db: DatabaseSync, state: string) {
  const root = join(state, "trajectories");
  const agents = localDirectory(root)
    ? readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory() || d.isSymbolicLink())
        .map((d) => join(root, d.name))
    : [];
  const tasks = db
    .prepare("SELECT DISTINCT dir FROM tasks")
    .all()
    .map((row) => String(row.dir));
  return new Set([join(state, "shared"), ...agents, ...tasks]);
}
function hasFolder(path: string) {
  try {
    return !!stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOTDIR") return false;
    throw error;
  }
}
function checkHome(home: string, state: string) {
  for (let dir = home; dir.startsWith(state + sep); dir = dirname(dir)) localDirectory(dir);
  if (!home.startsWith(state + sep)) localDirectory(home);
}

const sides = ["-wal", "-shm", "-journal"];
function checkDatabase(path: string) {
  for (const suffix of ["", ...sides]) {
    const info = stat(path + suffix);
    if (info && (!info.isFile() || info.nlink !== 1n))
      throw new Error(`Expected a local history file: ${path + suffix}`);
  }
}
// Never separate SQLite from its log. Recover and checkpoint at the original
// name, close the last connection and require all sidecars to be gone.
function checkpoint(path: string) {
  checkDatabase(path);
  let installed = false;
  if (stat(path)) {
    const db = openHistory(path);
    try {
      installed = !!db.prepare("SELECT 1 FROM app_installs WHERE receipt IS NOT NULL LIMIT 1").get();
      if (db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy) throw new Error(`History is busy: ${path}`);
    } finally {
      db.close();
    }
  }
  for (const side of sides)
    if (stat(path + side)) throw new Error(`Cannot move app history while ${path + side} exists.`);
  return installed;
}

// Under the host ownership check. Commit the identities *before* any rename:
// on restart we know which destinations are ours, even after a partial move.
export function planApps(db: DatabaseSync, record: string) {
  const state = dirname(record);
  db.exec("CREATE TABLE app_moves(source TEXT PRIMARY KEY, target TEXT UNIQUE, identity TEXT)");
  const save = db.prepare("INSERT INTO app_moves VALUES (?,?,?)");
  function plan(source: string, target: string) {
    const info = stat(source);
    if (!info) return;
    vacant(target);
    if (source !== `${record}.instruments`) localDirectory(source);
    save.run(source, target, identity(info));
  }
  for (const home of homes(db, state)) {
    // Closed tasks can refer to expired paths (even replaced by regular files).
    const old = join(home, "instruments");
    if (!hasFolder(old)) continue;
    checkHome(home, state);
    plan(old, join(home, "apps"));
  }
  plan(join(state, "deleted-instruments"), join(state, "deleted-apps"));
  for (const name of readdirSync(state))
    if (/^instrument-draft-[0-9a-f-]{36}$/.test(name))
      plan(join(state, name), join(state, name.replace(/^instrument/, "app")));
  const old = `${record}.instruments`;
  // Even if the old folder is missing, receipts cannot claim preexisting pages.
  if (checkpoint(old)) vacant(join(state, "shared", "apps"));
  if (stat(old)) for (const side of sides) vacant(`${record}.apps${side}`);
  plan(old, `${record}.apps`);
}

type Move = { source: string; target: string; identity: string };
// A directory rename cannot clobber another populated directory. Publish the
// database with an exclusive link instead; the journal also covers a crash
// between creating that link and removing the original name.
function moveDatabase({ source, target, identity: id }: Move, before: BigIntStats | undefined) {
  if (!before) return;
  const next = stat(target);
  if (next && identity(next) === id && before.nlink === 2n) {
    unlinkSync(source);
    return;
  }
  checkpoint(source);
  for (const side of sides) vacant(target + side);
  linkSync(source, target);
  unlinkSync(source);
}
function move(entry: Move, record: string) {
  const { source, target } = entry;
  const before = stat(source);
  const current = before ? source : target;
  const info = stat(current);
  if (!info || identity(info) !== entry.identity)
    throw new Error(`Expected the original ${source} at ${current}. Restore it before retrying.`);
  if (source === `${record}.instruments`) return moveDatabase(entry, before);
  checkHome(dirname(current), dirname(record));
  localDirectory(current);
  if (!before) return;
  vacant(target);
  renameSync(source, target);
}

// Only change structured identities, never authored source, messages, notes or
// operation payloads. Preserve revision pins, fragments and the original actors.
function records(db: DatabaseSync, folders: Map<string, string>) {
  const pathTo = (path: string) => {
    const target = folders.get(dirname(path));
    return target && join(target, basename(path));
  };
  if (table(db, "instrument_trust")) {
    const save = db.prepare(
      "INSERT INTO app_trust SELECT person,?,id,owner,revision,direct FROM instrument_trust WHERE path=?",
    );
    for (const { path } of db.prepare("SELECT DISTINCT path FROM instrument_trust").all()) {
      const target = pathTo(String(path));
      if (target) save.run(target, path!);
    }
    db.exec("DROP TABLE instrument_trust");
  }
  if (table(db, "deleted_instruments"))
    db.exec("INSERT INTO deleted_apps SELECT * FROM deleted_instruments; DROP TABLE deleted_instruments;");
  for (const end of ["from", "to"]) {
    const key = `${end}_key`,
      ref = `${end}_ref`;
    const update = db.prepare(
      `UPDATE links SET ${ref}=substr(${ref},1,5)||?||substr(${ref},6+length(${key})), ${key}=? WHERE ${end}_kind='file' AND ${key}=?`,
    );
    for (const row of db.prepare(`SELECT DISTINCT ${key} AS path FROM links WHERE ${end}_kind='file'`).all()) {
      const next = pathTo(String(row.path));
      if (next) update.run(next, next, row.path!);
    }
  }
  relocate(db, "extension_files", pathTo);
  commands(db, folders);
}
function commands(db: DatabaseSync, folders: Map<string, string>) {
  const update = db.prepare("UPDATE commands SET call_id=? WHERE id=?");
  for (const row of db
    .prepare("SELECT id, call_id FROM commands WHERE args IS NOT NULL AND call_id LIKE 'view:%'")
    .all()) {
    const call = String(row.call_id);
    for (const [from, to] of folders) {
      if (!call.startsWith(`view:${from}${sep}`)) continue;
      update.run(`view:${to}${call.slice(5 + from.length)}`, row.id!);
      break;
    }
  }
}
function relocate(db: DatabaseSync, name: string, to: (path: string) => string | undefined) {
  const update = db.prepare(`UPDATE ${name} SET path=? WHERE path=?`);
  for (const { path } of db.prepare(`SELECT DISTINCT path FROM ${name}`).all()) {
    const next = to(String(path));
    if (next) update.run(next, path!);
  }
}

export function finishApps(db: DatabaseSync, record: string) {
  if (!table(db, "app_moves")) return;
  const moves = db.prepare("SELECT * FROM app_moves").all() as Move[];
  const folders = new Map<string, string>();
  for (const entry of moves) {
    move(entry, record);
    if (basename(entry.source) === "instruments") folders.set(entry.source, entry.target);
  }
  if (moves.some((m) => m.source === `${record}.instruments`)) {
    checkDatabase(`${record}.apps`);
    const history = openHistory(`${record}.apps`);
    try {
      history.exec("BEGIN IMMEDIATE");
      for (const name of ["versions", "drafts"])
        relocate(history, name, (path) =>
          basename(dirname(path)) === "instruments" ? join(dirname(dirname(path)), "apps", basename(path)) : undefined,
        );
      history.exec("COMMIT");
    } finally {
      history.close();
    }
  }
  records(db, folders);
  db.exec("DROP TABLE app_moves");
}
