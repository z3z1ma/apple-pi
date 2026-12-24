import { randomUUID } from "node:crypto";
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { setImmediate } from "node:timers/promises";
// @ts-expect-error fzf@0.5.2 re-exports extendedMatch at runtime but its declaration uses an extensionless re-export.
import { extendedMatch, Fzf } from "fzf";
import type { CodebaseEntries, CodebaseEntry, CodebaseFile, CodebaseSave, CodebaseSearch } from "./core/codebase.ts";
import { refuse } from "./server-http.ts";
import { revisionOf } from "./instruments/files.ts";
import { git } from "./workspace-git.ts";

export const MAX_CODEBASE_FILE_BYTES = 1024 * 1024;
export const MAX_CODEBASE_SAVE_BODY = 6 * MAX_CODEBASE_FILE_BYTES + 16 * 1024;
const MAX_GIT_LIST_BYTES = 8 * 1024 * 1024;
const MAX_SCAN_ENTRIES = 100_000;
const SEARCH_LIMIT = 100;
const SEARCH_BATCH_SIZE = 256;
const SEARCH_BATCH_WORK = 500_000;
const TEMP_PREFIX = ".apple-pi-save-";
const exclusions = new Set([".git", ".apple-pi", "node_modules"]);

function excluded(name: string) {
  const lower = name.toLowerCase();
  return exclusions.has(lower) || lower.startsWith(TEMP_PREFIX);
}

function pathParts(path: string): string[] {
  return path === "" ? [] : path.split("/");
}

function validPart(part: string) {
  return !!part && part !== "." && part !== ".." && !part.includes("\\") && !part.includes("\0") && !excluded(part);
}

function validPath(path: unknown): path is string {
  return typeof path === "string" && path.length <= 4096 && path.isWellFormed() && pathParts(path).every(validPart);
}

function inside(root: string, path: string) {
  const at = relative(root, path);
  return at === "" || (!isAbsolute(at) && at !== ".." && !at.startsWith("../"));
}

function checkedStat(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return refuse(404, "Project file or directory no longer exists.");
    throw error;
  }
}

const folded = (path: string) => path.normalize("NFC").toLowerCase();
const sameInode = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;
const sameFile = (a: Stats, b: Stats) =>
  sameInode(a, b) && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

class ProjectPaths {
  readonly root: string;
  readonly state: string;
  private readonly stateInfo: Stats;
  private readonly disjoint: boolean;
  constructor(cwd: string, stateDir: string) {
    this.root = realpathSync(cwd);
    this.state = realpathSync(stateDir);
    this.stateInfo = lstatSync(this.state);
    // On POSIX validPath can only append components. When the folded trees are
    // disjoint, no descendant needs its own lexical containment test. resolve
    // still checks every inode, link and real path before accessing a file.
    const root = folded(this.root);
    const state = folded(this.state);
    this.disjoint = sep === "/" && !inside(root, state) && !inside(state, root);
  }
  allowed(path: unknown): path is string {
    return validPath(path) && (this.disjoint || !inside(folded(this.state), folded(join(this.root, path))));
  }
  // Do not traverse links, including links back into the project: each editor tab has one unambiguous path.
  resolve(path: unknown) {
    if (!this.allowed(path)) return refuse(400, "Not an allowed project-relative path.");
    let at = this.root;
    for (const part of pathParts(path)) {
      at = join(at, part);
      const info = checkedStat(at);
      if (info.isSymbolicLink()) refuse(400, "Symbolic links are not available in Codebase.");
      if (sameInode(info, this.stateInfo)) refuse(400, "Host state is not available in Codebase.");
    }
    const actual = realpathSync(at);
    if (!inside(this.root, actual) || inside(folded(this.state), folded(actual)))
      refuse(400, "Path is outside the editable project.");
    return at;
  }
}

function project(cwd: string, stateDir: string) {
  return new ProjectPaths(cwd, stateDir);
}

// In a non-Git workspace the file browser still works. Other Git failures are not permission
// to silently fall back to displaying ignored files.
async function gitPaths(read: () => Promise<string>) {
  try {
    const paths = (await read()).split("\0").filter(Boolean);
    if (paths.length > MAX_SCAN_ENTRIES) refuse(413, "Project exceeds the file search limit.");
    return paths;
  } catch (error) {
    if (error instanceof Error && error.message.includes("not a git repository")) return null;
    throw error;
  }
}

async function ignoredEntries(at: string, entries: CodebaseEntry[]) {
  if (entries.length === 0) return new Set<string>();
  // ./ forces names beginning with ':' to be paths, not pathspec magic. check-ignore itself does not support
  // the global --literal-pathspecs option.
  const input = entries.map((entry) => `./${entry.name}${entry.dir ? "/" : ""}\0`).join("");
  const ignored = await gitPaths(() =>
    git(at, ["check-ignore", "--stdin", "-z"], MAX_GIT_LIST_BYTES, true, { input, magicPathspec: true }),
  );
  return new Set(ignored?.map((path) => path.slice(2)) ?? []);
}

function searchPathspecs(paths: ProjectPaths) {
  const hidden = [...exclusions, `${TEMP_PREFIX}*`];
  const specs = hidden.flatMap((name) => [`:(exclude,icase,glob)**/${name}`, `:(exclude,icase,glob)**/${name}/**`]);
  if (inside(paths.root, paths.state)) specs.push(`:(exclude,literal,icase)${relative(paths.root, paths.state)}`);
  return specs;
}

// Repository invitations grant these exact working-tree names, never a pathspec
// supplied by a guest. Exclude gitlinks, symlinks and unresolved merge stages.
export async function trackedCodebaseFiles(cwd: string, stateDir: string) {
  const paths = project(cwd, stateDir);
  const rows = await gitPaths(() => git(paths.root, ["ls-files", "--stage", "-z"], MAX_GIT_LIST_BYTES));
  if (!rows) return refuse(409, "Repository sharing requires a Git working tree.");
  const tracked = new Set<string>();
  for (const row of rows) {
    const tab = row.indexOf("\t");
    const path = row.slice(tab + 1);
    if (/^100(?:644|755) [a-f0-9]+ 0$/.test(row.slice(0, tab)) && paths.allowed(path)) tracked.add(path);
  }
  return tracked;
}

async function directoryEntries(paths: ProjectPaths, path: string) {
  const at = paths.resolve(path);
  const names = await readdir(at, { withFileTypes: true });
  if (names.length > MAX_SCAN_ENTRIES) return refuse(413, "Directory exceeds the file listing limit.");
  const entries: CodebaseEntry[] = [];
  for (const name of names) {
    const entry = { name: name.name, path: path ? `${path}/${name.name}` : name.name, dir: name.isDirectory() };
    if ((entry.dir || name.isFile()) && paths.allowed(entry.path)) entries.push(entry);
  }
  return entries;
}

export async function codebaseEntries(
  cwd: string,
  stateDir: string,
  path: string,
  count = 500,
  offset = 0,
): Promise<CodebaseEntries> {
  const paths = project(cwd, stateDir);
  const entries = await directoryEntries(paths, path);
  const ignored = await ignoredEntries(paths.resolve(path), entries);
  const visible = entries
    .filter((entry) => !ignored.has(entry.name) && !ignored.has(`${entry.name}/`))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name) || (a.name < b.name ? -1 : 1));
  return { entries: visible.slice(offset, offset + Math.min(count, 5000)), total: visible.length };
}

// Non-Git workspaces are walked on demand, with a hard scan limit and no symlink traversal.
async function walkFiles(paths: ProjectPaths, cancelled: () => boolean) {
  const pending = [""];
  const files: string[] = [];
  let visited = 0;
  while (pending.length && !cancelled()) {
    const path = pending.pop()!;
    const entries = await directoryEntries(paths, path);
    visited += entries.length;
    if (visited > MAX_SCAN_ENTRIES) return refuse(413, "Project exceeds the file search limit.");
    for (const entry of entries) (entry.dir ? pending : files).push(entry.path);
  }
  return files;
}

function findPaths(files: string[], query: string): { item: string; score: number; positions: Set<number> }[] {
  return new Fzf(files, { fuzzy: "v2", match: extendedMatch, casing: "smart-case", sort: false }).find(query);
}

async function* searchBatches(files: Iterable<string>, query: string, cancelled: () => boolean) {
  if (cancelled()) return;
  let batch: string[] = [];
  let work = 0;
  for (const path of files) {
    if (batch.length >= SEARCH_BATCH_SIZE || work >= SEARCH_BATCH_WORK) {
      yield batch;
      // FZF v2's dynamic programming work grows with both path and query length.
      await setImmediate();
      if (cancelled()) return;
      batch = [];
      work = 0;
    }
    batch.push(path);
    work += path.length * (query.length + 1);
  }
  if (batch.length && !cancelled()) yield batch;
}

function comparePaths(a: string, b: string) {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

async function rankPaths(paths: ProjectPaths, files: string[], query: string, cancelled: () => boolean) {
  // Empty queries give every path the same score and no highlights. Avoid
  // building FZF rune arrays and per-path result objects for the project list.
  if (!query) {
    const names: string[] = [];
    for await (const batch of searchBatches(new Set(files), query, cancelled)) {
      names.push(...batch.filter((path) => paths.allowed(path)));
    }
    return cancelled() ? [] : names.sort(comparePaths);
  }
  // Retain only scores across batches. Selecting the top 100 before checking the
  // filesystem would let stale Git entries or symlinks crowd out visible results.
  const ranked: { item: string; score: number }[] = [];
  for await (const batch of searchBatches(new Set(files), query, cancelled)) {
    for (const { item, score } of findPaths(
      batch.filter((path) => paths.allowed(path)),
      query,
    )) {
      ranked.push({ item, score });
    }
  }
  if (cancelled()) return [];
  ranked.sort((a, b) => b.score - a.score || comparePaths(a.item, b.item));
  return ranked.map(({ item }) => item);
}

function decompositionOrigins(path: string) {
  const origins = new Map<string, number[]>();
  const points = Array.from(path);
  // Canonical normalization preserves the order of occurrences of each NFD rune.
  // Store each rune's original indexes in reverse so consuming them is O(1).
  for (let index = points.length - 1; index >= 0; index--) {
    for (const rune of points[index]!.normalize("NFD")) {
      if (!origins.has(rune)) origins.set(rune, []);
      origins.get(rune)!.push(index);
    }
  }
  return origins;
}

function matchedPoints(path: string, offsets: Set<number>) {
  if (!offsets.size) return [];
  // fzf@0.5.2 normalizes to NFC and indexes UTF-16 code units. Translate its
  // offsets to code points in the original path, even when NFC changed its length.
  const nfc = path.normalize();
  const origins = nfc === path ? undefined : decompositionOrigins(path);
  const matches = new Set<number>();
  let unit = 0;
  let point = 0;
  for (const char of nfc) {
    const matched = offsets.has(unit) || (char.length === 2 && offsets.has(unit + 1));
    const indexes = origins ? Array.from(char.normalize("NFD"), (rune) => origins.get(rune)!.pop()!) : [point];
    if (matched) for (const index of indexes) matches.add(index);
    unit += char.length;
    point++;
  }
  return [...matches].sort((a, b) => a - b);
}

function isFile(paths: ProjectPaths, path: string) {
  try {
    return lstatSync(paths.resolve(path)).isFile();
  } catch {
    return false;
  }
}

async function visibleResults(paths: ProjectPaths, ranked: string[], query: string, cancelled: () => boolean) {
  const results: [string, number[]][] = [];
  for await (const batch of searchBatches(ranked, query, cancelled)) {
    const visible: string[] = [];
    for (const path of batch) {
      if (results.length + visible.length >= SEARCH_LIMIT) break;
      if (isFile(paths, path)) visible.push(path);
    }
    for (const { item, positions } of findPaths(visible, query)) {
      results.push([item, matchedPoints(item, positions)]);
    }
    if (results.length >= SEARCH_LIMIT) break;
  }
  if (cancelled()) return emptySearch();
  return { paths: results.map(([path]) => path), matches: Object.fromEntries(results) };
}

export async function codebaseSearch(
  cwd: string,
  stateDir: string,
  query: string,
  cancelled: () => boolean = () => false,
): Promise<CodebaseSearch> {
  if (query.length > 512) return refuse(400, "File search query is too long.");
  if (cancelled()) return emptySearch();
  const paths = project(cwd, stateDir);
  const names = await gitPaths(() =>
    git(
      paths.root,
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", ...searchPathspecs(paths)],
      MAX_GIT_LIST_BYTES,
      false,
      { magicPathspec: true },
    ),
  );
  if (cancelled()) return emptySearch();
  const files = names ?? (await walkFiles(paths, cancelled));
  const ranked = await rankPaths(paths, files, query, cancelled);
  return visibleResults(paths, ranked, query, cancelled);
}

function emptySearch(): CodebaseSearch {
  return { paths: [], matches: {} };
}

function textOf(bytes: Buffer) {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return refuse(415, "File is not valid UTF-8 text.");
  }
  // No binary control bytes; ordinary source text may contain whitespace controls.
  // oxlint-disable-next-line eslint/no-control-regex
  if (/[\x00-\x08\x0e-\x1f\x7f]/.test(text)) refuse(415, "Binary files cannot be edited in Codebase.");
  return text;
}

function readBytes(at: string) {
  // Use nonblocking + no-follow even after path validation, in case the final entry changed during lookup.
  const fd = openSync(at, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile()) return refuse(400, "Not a regular file.");
    if (info.size > MAX_CODEBASE_FILE_BYTES) return refuse(413, "File is too large for Codebase (1 MiB limit).");
    const bytes = Buffer.allocUnsafe(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const n = readSync(fd, bytes, length, bytes.length - length, length);
      if (!n) break;
      length += n;
    }
    const after = fstatSync(fd);
    if (length !== info.size || !sameFile(info, after) || !sameFile(after, checkedStat(at)))
      return refuse(409, "File changed while it was being read; try again.");
    const content = bytes.subarray(0, length);
    return { content, revision: revisionOf(content), info };
  } finally {
    closeSync(fd);
  }
}

function readText(at: string) {
  const { content, revision, info } = readBytes(at);
  return { text: textOf(content), revision, info };
}

// A task is not an editable project. Only its own default directory may live
// inside host state. A custom directory must pass the ordinary Codebase checks.
function taskLocation(task: { id: number; dir: string }, stateDir: string, path: string) {
  if (!path || !validPath(path)) return refuse(400, "Expected a task-relative file path.");
  const root = realpathSync(task.dir);
  const state = realpathSync(stateDir);
  const home = join(state, "tasks", String(task.id));
  if (!checkedStat(task.dir).isDirectory()) return refuse(400, "Not a task directory.");
  if (task.dir !== join(stateDir, "tasks", String(task.id))) {
    const at = project(root, stateDir).resolve(path);
    return { at, project: true };
  }
  if (root !== home) return refuse(400, "The task directory has moved.");
  let at = root;
  for (const part of pathParts(path)) {
    at = join(at, part);
    if (checkedStat(at).isSymbolicLink()) return refuse(400, "Cannot preview a symbolic link.");
  }
  if (!inside(root, realpathSync(at))) return refuse(400, "Not in this task directory.");
  return { at, project: false };
}

const rasterTypes = new Map([
  [".png", "png"],
  [".jpeg", "jpeg"],
  [".jpg", "jpeg"],
  [".webp", "webp"],
  [".gif", "gif"],
]);

// Bounded, owner-only preview. Never render HTML, SVG, or instrument source as an active document.
export function taskPreview(task: { id: number; dir: string }, stateDir: string, path: string) {
  const { at, project } = taskLocation(task, stateDir, path);
  const before = checkedStat(at);
  if (!before.isFile() || before.nlink !== 1 || /^\/(?:dev|proc|sys)\//.test(at))
    return refuse(400, "Only regular files without links can be previewed.");
  const { content, revision, info } = readBytes(at);
  if (!sameFile(before, info) || taskLocation(task, stateDir, path).at !== at)
    return refuse(409, "Task file changed while opening; try again.");
  const format = rasterTypes.get(extname(path).toLowerCase());
  const image = format ? `data:image/${format};base64,${content.toString("base64")}` : undefined;
  return { path, revision, text: image ? "" : textOf(content), preview: { project, image, size: content.length } };
}

export function codebaseFile(cwd: string, stateDir: string, path: string): CodebaseFile {
  const at = project(cwd, stateDir).resolve(path);
  const { text, revision } = readText(at);
  return { path, text, revision };
}

function saveParams(body: unknown) {
  if (!body || typeof body !== "object") return refuse(400, "Expected a file path, text, and revision.");
  const { path, text, revision } = body as Record<string, unknown>;
  if (!validPath(path) || typeof text !== "string" || !text.isWellFormed()) return refuse(400, "Invalid file or text.");
  if (typeof revision !== "string" || !/^sha256:[a-f0-9]{64}$/.test(revision))
    return refuse(400, "Invalid file revision.");
  if (Buffer.byteLength(text) > MAX_CODEBASE_FILE_BYTES) return refuse(413, "Text is too large (1 MiB limit).");
  const bytes = Buffer.from(text, "utf8");
  textOf(bytes);
  return { path, bytes, revision };
}

function conflict(current: CodebaseFile | { text: string; revision: string }): CodebaseSave {
  return { ok: false, conflict: true, text: current.text, revision: current.revision };
}

export function saveCodebaseFile(cwd: string, stateDir: string, body: unknown): CodebaseSave {
  const paths = project(cwd, stateDir);
  const { path, bytes, revision } = saveParams(body);
  const at = paths.resolve(path);
  const current = readText(at);
  if (current.revision !== revision) return conflict(current);
  const next = revisionOf(bytes);
  if (next === revision) return { ok: true, revision };
  accessSync(at, constants.W_OK);
  const temp = join(dirname(at), `${TEMP_PREFIX}${randomUUID()}`);
  // Compare again immediately before rename. No await between compare and installation: saves on this
  // host cannot interleave. External processes do not share that lock; portable POSIX rename is not a CAS.
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    const latest = readText(paths.resolve(path));
    if (latest.revision !== revision) return conflict(latest);
    chmodSync(temp, latest.info.mode & 0o777);
    if (!sameFile(latest.info, checkedStat(paths.resolve(path))))
      return refuse(409, "File changed while the edit was being saved; try again.");
    renameSync(temp, at);
    return { ok: true, revision: next };
  } finally {
    rmSync(temp, { force: true });
  }
}
