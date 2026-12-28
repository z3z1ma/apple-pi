import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  type Stats,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import type { Host } from "../host.ts";
import { parseReference } from "../references.ts";
import { refuse } from "../server-http.ts";
import { WORKSPACE } from "../store.ts";
import { checkAppDeletion } from "./apps.ts";
import { revisionOf } from "./files.ts";

const deletion = z.strictObject({ path: z.string(), agent: z.string(), revision: z.string() });
const restoration = z.strictObject({ undo: z.uuid() });
const changed = () => refuse(409, "The instrument changed or moved. Check the current file and try again.");
const root = (host: Host) => join(host.stateDir, "deleted-instruments");
const location = (host: Host, trajectory: string, name: string) =>
  join(trajectory === WORKSPACE ? host.sharedRoot : join(host.agentsRoot, trajectory), "instruments", name);

// Inside the configured state directory, reject links at every level,
// including a linked agent home, instruments folder, or replacement trash directory.
function directory(path: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) refuse(409, `Not a local directory: ${path}`);
}
function checkHome(host: Host, trajectory: string, path: string) {
  const owner = host.store.trajectoryById(trajectory);
  if (!owner || owner.retired_at || host.store.isSupervisor(trajectory))
    return refuse(409, "This instrument’s owner is no longer in the library.");
  if (trajectory !== WORKSPACE) directory(host.agentsRoot);
  directory(dirname(dirname(path)));
  directory(dirname(path));
  return owner.name;
}

function verified(path: string, revision: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile())
    return refuse(409, "The instrument is missing or is not a regular file.");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) return refuse(409, "Linked instruments cannot be moved.");
    if (revisionOf(readFileSync(fd)) !== revision)
      return refuse(409, "The instrument changed. Review the current file.");
    return info;
  } finally {
    closeSync(fd);
  }
}
function sameFile(info: Stats, current: Stats) {
  return (
    info.dev === current.dev &&
    info.ino === current.ino &&
    info.size === current.size &&
    info.mtimeMs === current.mtimeMs
  );
}
function checkFile(info: Stats, path: string) {
  const current = lstatSync(path);
  if (!sameFile(info, current) || current.ctimeMs !== info.ctimeMs) changed();
}

function pin(host: Host, path: string, relation: "pinned" | "unpinned") {
  host.store.addLink({
    from: { ...parseReference("human"), agent: null },
    to: { ...parseReference(`file:${path}`), agent: null },
    relation,
    note: null,
    author_id: null,
    source_entry_id: null,
    script_call_id: null,
  });
}

// Never rename over a replacement. Linking publishes the complete file only if
// the name is free, even if a writer recreates it just as we restore.
function putBack(trash: string, path: string, info: Stats) {
  try {
    linkSync(trash, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      refuse(409, "A file already exists at this path. Move it before restoring.");
    throw error;
  }
  // If another writer has already replaced either name, leave both intact.
  if (!sameFile(info, lstatSync(path)) || !sameFile(info, lstatSync(trash))) changed();
  unlinkSync(trash);
}
function removeEmpty(dir: string) {
  try {
    rmdirSync(dir);
  } catch {
    // A failed cleanup must never remove additional files or obscure a successful move.
  }
}

export function deleteInstrument(host: Host, input: unknown) {
  const { path, agent, revision } = deletion.parse(input);
  const view = host.views().find((v) => v.path === path);
  if (!view || view.revision !== revision) return changed();
  const { trajectory } = view;
  const name = basename(path);
  if (location(host, trajectory, name) !== path || checkHome(host, trajectory, path) !== agent) return changed();
  checkAppDeletion(host, path);
  const info = verified(path, revision);
  const undo = randomUUID();
  const dir = join(root(host), undo);
  const trash = join(dir, name);
  const pinned = Number(host.store.pinnedFiles([path]).has(path));
  mkdirSync(root(host), { recursive: true, mode: 0o700 });
  directory(root(host));
  mkdirSync(dir, { mode: 0o700 });
  // Persist recovery coordinates BEFORE moving anything. A crash can leave an
  // empty receipt, but never strands the only copy without its original home.
  host.store.instrumentTrash.add({ undo, trajectory, name, revision, pinned, deleted: new Date().toISOString() });
  try {
    host.store.transaction(() => {
      if (pinned) pin(host, path, "unpinned");
      checkHome(host, trajectory, path);
      directory(root(host));
      directory(dir);
      host.store.instrumentTrust.clear(path);
      checkFile(info, path);
      renameSync(path, trash);
      // An external editor may have replaced the file between stat and rename.
      const moved = lstatSync(trash);
      if (!sameFile(info, moved)) {
        putBack(trash, path, moved);
        changed();
      }
    });
  } catch (error) {
    if (lstatSync(trash, { throwIfNoEntry: false }))
      return refuse(409, `Move interrupted. Check the recovered file at ${trash}.`);
    host.store.instrumentTrash.remove(undo);
    removeEmpty(dir);
    throw error;
  } finally {
    host.refreshInstrument(trajectory, name);
  }
  host.trustChanged();
  return { undo, trash };
}

export function deletedInstruments(host: Host) {
  if (!lstatSync(root(host), { throwIfNoEntry: false })) return [];
  directory(root(host));
  return host.store.instrumentTrash.list().flatMap(({ undo, trajectory, name, revision, deleted }) => {
    const dir = join(root(host), undo);
    const trash = join(dir, name);
    if (
      !lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ||
      !lstatSync(trash, { throwIfNoEntry: false })?.isFile()
    )
      return [];
    const agent = host.store.trajectoryById(trajectory)!.name;
    return [{ path: location(host, trajectory, name), agent, revision, deleted, undo, trash }];
  });
}

export function restoreInstrument(host: Host, input: unknown) {
  const { undo } = restoration.parse(input);
  const item = host.store.instrumentTrash.get(undo);
  if (!item) return refuse(409, "This instrument is no longer in Deleted.");
  const { trajectory, name, revision, pinned } = item;
  const path = location(host, trajectory, name);
  const dir = join(root(host), undo);
  const trash = join(dir, name);
  directory(root(host));
  directory(dir);
  const info = verified(trash, revision);
  host.store.transaction(() => {
    if (pinned) pin(host, path, "pinned");
    host.store.instrumentTrash.remove(undo);
    // A crash after the original rename can leave its permission transaction uncommitted.
    host.store.instrumentTrust.clear(path);
    checkHome(host, trajectory, path);
    directory(root(host));
    directory(dir);
    checkFile(info, trash);
    putBack(trash, path, info);
  });
  removeEmpty(dir);
  host.trustChanged();
  host.refreshInstrument(trajectory, name);
  return { path };
}
