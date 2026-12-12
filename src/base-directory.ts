import { accessSync, constants, statSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export const baseDirectorySchema = `
CREATE TABLE IF NOT EXISTS trajectory_bases (
  trajectory_id TEXT PRIMARY KEY REFERENCES trajectories(id),
  device TEXT NOT NULL,
  inode TEXT NOT NULL,
  birth TEXT NOT NULL
);
`;

type Base = { id: string; cwd: string };
function observe(path: string) {
  if (!isAbsolute(path) || path.includes("\0")) throw new Error("Expected an absolute directory path without NUL.");
  const s = statSync(path, { bigint: true, throwIfNoEntry: false });
  if (!s?.isDirectory()) throw new Error(`${path} is not a directory; nothing was started.`);
  accessSync(path, constants.R_OK | constants.X_OK);
  return { device: String(s.dev), inode: String(s.ino), birth: String(s.birthtimeNs) };
}

// A digest alone cannot distinguish two projects with identical files.
export function directoryIdentity(path: string) {
  const { device, inode, birth } = observe(path);
  return `${device}:${inode}:${birth}`;
}

// Preserve the chosen spelling (including symlinks), but bind an existing agent
// to the directory it resolved to. A mount or symlink change needs confirmation.
export function workingDirectory(from: string, path: string) {
  if (!isAbsolute(from) || !path.trim()) throw new Error("Specify a nonempty directory.");
  const dir = resolve(from, path);
  observe(dir);
  return dir;
}

export function baseDirectories(db: DatabaseSync) {
  const read = db.prepare("SELECT device, inode, birth FROM trajectory_bases WHERE trajectory_id = ?");
  const save = db.prepare(
    "INSERT OR REPLACE INTO trajectory_bases (trajectory_id, device, inode, birth) VALUES (?, ?, ?, ?)",
  );
  function accept({ id, cwd }: Base, current = observe(cwd)) {
    save.run(id, current.device, current.inode, current.birth);
  }
  function error(base: Base) {
    let current;
    try {
      current = observe(base.cwd);
    } catch (cause) {
      return `Base directory unavailable: ${base.cwd}. ${(cause as Error).message}`;
    }
    const prior = read.get(base.id);
    // A legacy trajectory or one explicitly remapped by restore has no guard yet.
    if (!prior) accept(base, current);
    else if (prior.device !== current.device || prior.inode !== current.inode || prior.birth !== current.birth)
      return `Base directory replaced: ${base.cwd}. Verify the folder before retrying.`;
    return undefined;
  }
  function checkedPath(base: Base) {
    const problem = error(base);
    if (problem) throw new Error(problem);
    return base.cwd;
  }
  return { accept, error, checkedPath };
}

export async function browseDirectories(path: string) {
  if (path === "~" || path.startsWith("~/")) path = join(homedir(), path.slice(1));
  if (!isAbsolute(path)) throw new Error("Specify an absolute directory path or ~.");
  path = workingDirectory(path, path);
  const parent = dirname(path);
  const directories: string[] = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (
      entry.isDirectory() ||
      (entry.isSymbolicLink() &&
        (await stat(child).then(
          (s) => s.isDirectory(),
          () => false,
        )))
    )
      directories.push(child);
  }
  return { path, parent: parent === path ? null : parent, directories: directories.sort() };
}
