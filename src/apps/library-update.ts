// Stage the entire release before touching the installation. The old receipt
// with a `next` release is a redo log: even a different host build can finish
// after interruption without trusting whichever bytes it happens to ship.
import { randomUUID } from "node:crypto";
import { linkSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Host } from "../host.ts";
import { refuse } from "../server-http.ts";
import { WORKSPACE } from "../store.ts";
import { directory, interrupted, pending, read, stat } from "./app-files.ts";
import { captureVersion, historyDb, revisionOf } from "./history.ts";
import type { Bundle, Release } from "./library.ts";

type Part = { path: string; key: string; before: string | undefined; after: string | undefined };
export const updating = (old: Release) => `updating ${old.generation}`;
const backup = (p: Part) => join(dirname(p.path), `.prior-${p.key}`);
const conflict = (path: string) => refuse(409, `Update paused. Check the file at ${path} before refreshing.`);
function check(path: string, key: string, expected: string | undefined) {
  const bytes = read(path, key);
  if ((bytes ? revisionOf(bytes) : undefined) !== expected) return conflict(path);
  return bytes;
}
function parts(app: Bundle, old: Release, next: Release) {
  const names = new Set([...Object.keys(old.support), ...Object.keys(next.support)]);
  const files: Part[] = Array.from(names, (name) => ({
    path: join(app.dir, name),
    key: `${old.generation}-${name}`,
    before: old.support[name],
    after: next.support[name],
  }));
  files.push({ path: app.path, key: `${old.generation}-view`, before: old.view, after: next.view });
  return files;
}
function save(host: Host, app: Bundle, receipt: Release & { next?: Release }) {
  historyDb(host).prepare("UPDATE app_installs SET receipt=? WHERE id=?").run(JSON.stringify(receipt), app.id);
}
// Stage names are derived from the existing receipt. A stop before writing
// the journal can only leave private files, reusable after hash verification.
function prepare(f: Part, bytes: Buffer) {
  const tmp = pending(f.path, f.key);
  if (stat(tmp)) check(tmp, f.key, f.after);
  else writeFileSync(tmp, bytes, { flag: "wx", mode: 0o600, flush: true });
}
function checkSetup(app: Bundle, old: Release, files: Part[]) {
  directory(dirname(app.dir));
  directory(dirname(app.path));
  directory(app.dir);
  directory(dirname(app.service));
  if (stat(app.service)) return conflict(app.service);
  if (files.length > 1) check(app.marker, old.generation, revisionOf(Buffer.from(updating(old))));
}
function stage(host: Host, app: Bundle, old: Release, next: Release, files: Part[]) {
  const staged: Part[] = [];
  try {
    for (const f of files) {
      if (stat(backup(f))) return conflict(backup(f));
      const bytes = check(f.path, f.key, f.before);
      if (f.path === app.path) captureVersion(host, app.path, WORKSPACE, bytes!);
      if (!f.after || f.before === f.after) continue;
      const source = f.path === app.path ? app.view : app.support.find((s) => s.path === f.path)!.bytes;
      prepare(f, source);
      staged.push(f);
    }
    checkSetup(app, old, files);
    save(host, app, { ...old, next });
  } catch (error) {
    for (const f of staged) {
      const tmp = pending(f.path, f.key);
      check(tmp, f.key, f.after);
      unlinkSync(tmp);
    }
    throw error;
  }
}

// Rename only to a fresh private name, never onto a user's file. If an editor
// won the race with rename, its bytes survive; never unlink an unverified copy.
function withdraw(f: Part) {
  if (!f.before || f.before === f.after) return;
  const prior = backup(f);
  if (!stat(prior)) {
    check(f.path, f.key, f.before);
    renameSync(f.path, prior);
  }
  check(prior, f.key, f.before);
}
function install(f: Part) {
  const tmp = pending(f.path, f.key);
  if (f.before !== f.after && f.after && stat(tmp)) {
    if (!interrupted(f.path, f.key)) {
      check(tmp, f.key, f.after);
      linkSync(tmp, f.path);
    }
    check(f.path, f.key, f.after);
    unlinkSync(tmp);
  }
  return check(f.path, f.key, f.after);
}
function finish(host: Host, app: Bundle, files: Part[]) {
  // Link exclusively, page last. Keep the old copies until every file is
  // installed. Missing backups are valid only during final cleanup.
  for (const f of files) {
    if (stat(backup(f)) || stat(pending(f.path, f.key)) || (!f.after && stat(f.path))) withdraw(f);
    const bytes = install(f);
    if (f.path === app.path) captureVersion(host, app.path, WORKSPACE, bytes!);
  }
  for (const f of files) {
    const prior = backup(f);
    if (stat(prior)) {
      check(prior, f.key, f.before);
      unlinkSync(prior);
    }
  }
}
function claim(app: Bundle, old: Release) {
  directory(app.dir, true);
  directory(dirname(app.service));
  if (stat(app.service)) return conflict(app.service);
  const marker = Buffer.from(updating(old));
  const lock = { path: app.marker, key: old.generation, before: undefined, after: revisionOf(marker) };
  if (!stat(app.marker)) prepare(lock, marker);
  install(lock);
  return () => {
    check(app.marker, lock.key, lock.after);
    unlinkSync(app.marker);
  };
}
export function update(host: Host, app: Bundle) {
  const old = app.saved!;
  const next = old.next ?? { generation: randomUUID(), ...app.hashes };
  const files = parts(app, old, next);
  directory(host.sharedRoot);
  directory(dirname(app.path));
  const release = files.length > 1 ? claim(app, old) : undefined;
  try {
    if (!old.next) stage(host, app, old, next, files);
  } catch (error) {
    release?.();
    throw error;
  }
  host.store.appTrust.clear(app.path);
  try {
    host.workers.remove(app.path);
    checkSetup(app, old, files);
    finish(host, app, files);
    release?.();
    save(host, app, next);
  } finally {
    host.trustChanged();
    host.refreshApp(WORKSPACE, app.entry.file);
  }
}
