import {
  accessSync,
  closeSync,
  fchmodSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  opendirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

export type ProjectFile = { path: string; kind: "principle" | "goal" | "inquiry"; text: string };

const fileLimit = 256 * 1024;
const totalLimit = 4 * 1024 * 1024;
const markers = ["PRINCIPLES.md", "GOALS.md"];
const metadata = (path: string) => lstatSync(path, { throwIfNoEntry: false });

// Resolve the cwd once, then walk its physical ancestors. Never follow a gitdir
// pointer into another checkout, nor inherit through a malformed .git boundary.
export function projectRoot(cwd: string): string | undefined {
  if (!isAbsolute(cwd)) return;
  try {
    let root = realpathSync.native(cwd);
    if (!lstatSync(root).isDirectory()) return;
    for (;;) {
      if (markers.some((name) => metadata(join(root, name)))) return root;
      const git = metadata(join(root, ".git"));
      if (git) return git.isDirectory() || git.isFile() ? root : undefined;
      const parent = dirname(root);
      if (root === parent) return;
      root = parent;
    }
  } catch {
    // Task roots can disappear or become inaccessible between inferences.
    return;
  }
}

function directory(path: string) {
  const info = metadata(path);
  if (!info) return false;
  if (!info.isDirectory() || realpathSync.native(path) !== path) throw new Error(`Expected a real directory: ${path}`);
  return true;
}

function researchDir(root: string, create = false) {
  let path = root;
  for (const name of ["docs", "research"]) {
    path = join(path, name);
    if (!directory(path)) {
      if (!create) return;
      mkdirSync(path);
      directory(path);
    }
  }
  return path;
}

function researchPaths(root: string, adding: boolean) {
  const paths: string[] = [];
  const dir = researchDir(root);
  if (!dir) return paths;
  const entries = opendirSync(dir);
  try {
    let count = Number(adding);
    for (let entry; (entry = entries.readSync());) {
      if (++count > 4096) throw new Error(`Too many directory entries (limit 4096): ${dir}`);
      if (!entry.name.endsWith(".md")) continue;
      paths.push(join(dir, entry.name));
      if (paths.length + Number(adding) > 128) throw new Error(`Too many research files (limit 128): ${dir}`);
    }
  } finally {
    entries.closeSync();
  }
  return paths.sort();
}

function unchanged(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

function decode(path: string, bytes: Buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`Invalid UTF-8: ${path}`);
  }
}

function read(path: string) {
  const info = metadata(path);
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1 || info.size > fileLimit)
    throw new Error(`Expected a regular file without links up to 256 KiB: ${path}`);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!unchanged(info, fstatSync(fd))) throw new Error(`File changed before reading: ${path}`);
    const bytes = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const n = readSync(fd, bytes, size, bytes.length - size, null);
      if (!n) break;
      size += n;
    }
    if (size !== info.size || !unchanged(info, lstatSync(path))) throw new Error(`File changed while reading: ${path}`);
    return { text: decode(path, bytes.subarray(0, size)), info };
  } finally {
    closeSync(fd);
  }
}

function scan(root: string, change?: { path: string; text: string; addingInquiry: boolean }) {
  if (!directory(root)) throw new Error(`Missing project directory: ${root}`);
  const files: ProjectFile[] = [];
  let total = change ? Buffer.byteLength(change.text) : 0;
  function include(path: string, kind: ProjectFile["kind"]) {
    if (change?.path === path) return;
    const file = read(path);
    if (!file) return;
    const { text } = file;
    total += Buffer.byteLength(text);
    if (total > totalLimit) throw new Error(`Project direction exceeds 4 MiB: ${root}`);
    files.push({ path, kind, text });
  }
  include(join(root, "PRINCIPLES.md"), "principle");
  include(join(root, "GOALS.md"), "goal");
  for (const path of researchPaths(root, change?.addingInquiry ?? false)) include(path, "inquiry");
  return files;
}

export function projectFiles(root: string): ProjectFile[] {
  return scan(root);
}

function researchTarget(root: string, path: string) {
  if (markers.some((name) => path === join(root, name))) return false;
  const name = basename(path);
  if (
    !name.endsWith(".md") ||
    name.includes("\\") ||
    name.includes("\0") ||
    !name.isWellFormed() ||
    path !== join(root, "docs", "research", name)
  )
    throw new Error(`Invalid project direction path: ${path}`);
  return true;
}

function install(lock: string, fd: number, path: string, expected: string | null) {
  const prior = read(path);
  if ((prior?.text ?? null) !== expected) throw new Error(`Direction file changed; reread before writing: ${path}`);
  if (!prior) {
    linkSync(lock, path);
    return false;
  }
  accessSync(path, constants.W_OK);
  fchmodSync(fd, prior.info.mode & 0o777);
  if (!unchanged(prior.info, lstatSync(path))) throw new Error(`Direction file changed during update: ${path}`);
  renameSync(lock, path);
  return true;
}

function acquire(lock: string) {
  try {
    return openSync(lock, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Error(`Direction update in progress. Retry or inspect ${lock} after the writer exits.`);
  }
}

// One exclusive staging file serializes Apple Pi writers (including the size
// check). link is no-clobber for creation. For replacements re-read immediately
// before rename; POSIX has no compare-and-rename against noncooperating editors.
export function replaceProjectFile(root: string, path: string, expected: string | null, text: string): void {
  if (!directory(root)) throw new Error(`Missing project directory: ${root}`);
  const inquiry = researchTarget(root, path);
  if (!text.isWellFormed() || Buffer.byteLength(text) > fileLimit) throw new Error("Expected UTF-8 up to 256 KiB.");
  const lock = join(root, ".apple-pi-direction.lock");
  const fd = acquire(lock);
  let moved = false;
  try {
    scan(root, { path, text, addingInquiry: inquiry && expected === null });
    writeFileSync(fd, text);
    fsyncSync(fd);
    if (!directory(root) || !unchanged(fstatSync(fd), lstatSync(lock)))
      throw new Error(`Direction lock changed: ${lock}`);
    if (inquiry) researchDir(root, expected === null);
    moved = install(lock, fd, path, expected);
  } finally {
    try {
      if (!moved && unchanged(fstatSync(fd), lstatSync(lock))) unlinkSync(lock);
    } finally {
      closeSync(fd);
    }
  }
}
