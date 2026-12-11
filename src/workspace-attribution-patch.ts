import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { Host } from "./host.ts";
import { changeSource, safeRelative } from "./workspace-changes.ts";
import { emptyTreeBase, type RevisionPair, type ChangeSource } from "./core/workspace-changes.ts";
import type { GitAuthorEvidence } from "./core/workspace-attribution.ts";
import { git, oid, repoRoot } from "./workspace-git.ts";

const MAX_BYTES = 512 * 1024;
const sha = (text: string | Buffer) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
type Side = "old" | "new";
type Selection = { side: Side; from: number; to: number };
function lineNumber(text: string | null) {
  if (text === null || !/^\d+$/.test(text)) throw new Error("Specify both file-line numbers.");
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error("Choose a bounded file line range.");
  return n;
}
export function selection(params: URLSearchParams): Selection | undefined {
  const side = params.get("side"),
    from = params.get("from"),
    to = params.get("to");
  if (side === null && from === null && to === null) return undefined;
  if (side !== "old" && side !== "new") throw new Error("Specify old/new side.");
  const start = lineNumber(from),
    end = lineNumber(to);
  if (end < start || end - start >= 1500) throw new Error("Choose a bounded file line range.");
  return { side, from: start, to: end };
}

async function readBounded(path: string) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.size > MAX_BYTES) throw new Error("Evidence is not a bounded regular file.");
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) throw new Error("Evidence changed during read.");
    return buffer.subarray(0, bytesRead);
  } finally {
    await fd.close();
  }
}

function commitField(value: string | undefined, prefix: string) {
  return value?.startsWith(prefix) ? value.slice(prefix.length) : "";
}
function revisionPair(source: ChangeSource, fields: string[]): RevisionPair | undefined {
  if (source !== "revisions") {
    if (fields.length) throw new Error("Invalid working tree context.");
    return undefined;
  }
  const [base, target] = fields;
  const a = base === "From empty tree" ? emptyTreeBase : commitField(base, "From commit: ");
  const b = commitField(target, "To commit: ");
  if (fields.length !== 2 || (a !== emptyTreeBase && !oid.test(a)) || !oid.test(b))
    throw new Error("Invalid pinned commit context.");
  return { base: a, target: b };
}
function headerValue(line: string | undefined, prefix: string) {
  if (!line?.startsWith(prefix)) throw new Error("Retained patch has invalid comparison context.");
  const value = JSON.parse(line.slice(prefix.length)) as unknown;
  if (typeof value !== "string") throw new Error("Invalid comparison context.");
  return value;
}
function patchContext(text: string) {
  const boundary = text.indexOf("\n\n");
  if (boundary === -1) throw new Error("Retained patch has no comparison context.");
  const [kind, repository, name, ...fields] = text.slice(0, boundary).split("\n");
  const prefix = "Workspace Git comparison: ";
  if (!kind?.startsWith(prefix)) throw new Error("Retained patch has invalid comparison context.");
  const root = headerValue(repository, "Repository: "),
    file = headerValue(name, "Path: ");
  safeRelative(file);
  const source = changeSource(kind.slice(prefix.length));
  const revisions = revisionPair(source, fields);
  const patch = text.slice(boundary + 2);
  if (!patch.startsWith("diff --git ")) throw new Error("Retained patch is not an ordinary Git file comparison.");
  return { root, file, source, revisions, patch };
}
export async function retainedPatch(host: Pick<Host, "cwd" | "sharedRoot">, revision: string) {
  if (!/^sha256:[a-f0-9]{64}$/.test(revision)) throw new Error("Choose an exact retained patch revision.");
  const dir = join(host.sharedRoot, "workspace-diffs"),
    path = join(dir, `${revision.slice(7)}.patch`);
  if ((await realpath(dir)) !== join(await realpath(host.sharedRoot), "workspace-diffs"))
    throw new Error("Snapshot directory is outside the shared home.");
  const bytes = await readBounded(path);
  if (sha(bytes) !== revision) throw new Error("Retained patch revision does not match its bytes.");
  const parsed = patchContext(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  if (parsed.root !== (await repoRoot(host.cwd)))
    throw new Error("Retained patch is not for this workspace repository.");
  return { ...parsed, path };
}
type Captured = Awaited<ReturnType<typeof retainedPatch>>;

type Hunk = { oldStart: number; newStart: number; old: string[]; new: string[] };
const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
function noNewline(old: string[], fresh: string[], line: string) {
  if (!line.startsWith("+")) old[old.length - 1] = old.at(-1)!.slice(0, -1);
  if (!line.startsWith("-")) fresh[fresh.length - 1] = fresh.at(-1)!.slice(0, -1);
}
function hunkBody(lines: string[], at: number) {
  const old: string[] = [],
    fresh: string[] = [];
  for (let i = at; i < lines.length; i++) {
    const line = lines[i]!;
    if (hunkHeader.test(line) || (i === lines.length - 1 && !line)) break;
    if (!line.startsWith("+")) old.push(line.slice(1) + "\n");
    if (!line.startsWith("-")) fresh.push(line.slice(1) + "\n");
    if (!["+", "-", " "].includes(line[0] ?? "")) return undefined;
    if (lines[i + 1] === "\\ No newline at end of file") {
      noNewline(old, fresh, line);
      i++;
    }
  }
  return { old, new: fresh };
}
function hunks(patch: string): Hunk[] | undefined {
  const lines = patch.split("\n"),
    result: Hunk[] = [];
  for (let i = 0; i < lines.length; i++) {
    const header = hunkHeader.exec(lines[i]!);
    if (!header) continue;
    const body = hunkBody(lines, i + 1);
    if (!body || body.old.length !== Number(header[2] ?? 1) || body.new.length !== Number(header[4] ?? 1))
      return undefined;
    result.push({ oldStart: Number(header[1]), newStart: Number(header[3]), ...body });
  }
  return result.length ? result : undefined;
}
function selectedText(patch: string, pick: Selection) {
  const values = new Map<number, string>();
  for (const hunk of hunks(patch) ?? []) {
    const start = pick.side === "old" ? hunk.oldStart : hunk.newStart;
    const lines = hunk[pick.side];
    lines.forEach((line, i) => {
      const n = start + i;
      if (n >= pick.from && n <= pick.to) values.set(n, line.replace(/\n$/, ""));
    });
  }
  return values.size === pick.to - pick.from + 1 ? values : undefined;
}

function blobNames(patch: string) {
  const header = patch.split("\n@@", 1)[0]!;
  const match = /^index ([a-f0-9]+)\.\.([a-f0-9]+)(?: \d+)?$/m.exec(header);
  return match ? [match[1]!, match[2]!] : [];
}
function blobMatches(text: string, id: string, pinned: boolean) {
  const raw = Buffer.from(text);
  const hash = (algorithm: string) => createHash(algorithm).update(`blob ${raw.length}\0`).update(raw).digest("hex");
  if (id.length === 64) return hash("sha256") === id;
  if (id.length === 40) return hash("sha1") === id;
  return pinned && (hash("sha1").startsWith(id) || hash("sha256").startsWith(id));
}
const emptyBlob = (id: string) => /^0+$/.test(id);
async function readBlob(capture: Captured, id: string, commit?: string) {
  if (emptyBlob(id)) return "";
  const object = commit && commit !== emptyTreeBase ? `${commit}:${capture.file}` : oid.test(id) ? id : null;
  if (!object) return undefined;
  try {
    const text = await git(capture.root, ["cat-file", "blob", object], MAX_BYTES);
    return blobMatches(text, id, !!commit) ? text : undefined;
  } catch {
    return undefined;
  }
}
// Reconstruct only bounded whole text and verify its *full* content OID; an abbreviated match
// or changed live file is not an exact revision. This survives worktree movement without reading it.
function reconstructedNew(old: string, patch: string, newId: string) {
  if (!oid.test(newId)) return undefined;
  const body = hunks(patch);
  if (!body) return undefined;
  const oldLines = old.match(/[^\n]*\n|[^\n]+$/g) ?? [],
    output: string[] = [];
  let offset = 0;
  for (const hunk of body) {
    const start = hunk.old.length ? hunk.oldStart - 1 : hunk.oldStart;
    if (start < offset || start > oldLines.length) return undefined;
    if (oldLines.slice(start, start + hunk.old.length).join("") !== hunk.old.join("")) return undefined;
    output.push(oldLines.slice(offset, start).join(""), hunk.new.join(""));
    offset = start + hunk.old.length;
  }
  output.push(oldLines.slice(offset).join(""));
  return verifyReconstruction(output.join(""), newId);
}
function verifyReconstruction(text: string, id: string) {
  return Buffer.byteLength(text) <= MAX_BYTES && blobMatches(text, id, false) ? text : undefined;
}
function addFileRevision(revisions: Set<string>, text: string | undefined, id: string) {
  if (text !== undefined && !emptyBlob(id)) revisions.add(sha(text));
}
export async function exactFileRevisions(capture: Captured) {
  const [a, b] = blobNames(capture.patch);
  if (!a || !b) return new Set<string>();
  const [old, fresh] = await Promise.all([
    readBlob(capture, a, capture.revisions?.base),
    readBlob(capture, b, capture.revisions?.target),
  ]);
  const newText = fresh ?? (old === undefined ? undefined : reconstructedNew(old, capture.patch, b));
  const revisions = new Set<string>();
  addFileRevision(revisions, old, a);
  addFileRevision(revisions, newText, b);
  return revisions;
}

export async function commitAuthor(capture: Captured, commit: string): Promise<GitAuthorEvidence> {
  const str = await git(
    capture.root,
    [
      "show",
      "--no-patch",
      "--no-notes",
      "--no-show-signature",
      "--no-color",
      "--format=%H%x00%an%x00%ae%x00%aI",
      commit,
      "--",
    ],
    8192,
  );
  const [id, name, email, date, ...rest] = str.trimEnd().split("\0");
  if (id !== commit || name === undefined || email === undefined || !date || rest.length)
    throw new Error("Incomplete Git author metadata.");
  return { commit, name, email, date };
}

type BlameLine = { id: string; line: number; name?: string; email?: string; time?: number };
function readBlameProperty(current: BlameLine, line: string) {
  if (line.startsWith("author ")) current.name = line.slice(7);
  else if (line.startsWith("author-mail ")) current.email = line.slice(12).replace(/^<|>$/g, "");
  else if (line.startsWith("author-time ")) current.time = Number(line.slice(12));
}
function appendBlame(authors: Map<string, GitAuthorEvidence>, current: BlameLine) {
  if (current.name === undefined || current.email === undefined || !Number.isFinite(current.time)) return false;
  const author = authors.get(current.id) ?? {
    commit: current.id,
    name: current.name,
    email: current.email,
    date: new Date(current.time! * 1000).toISOString(),
    lines: [],
  };
  const last = author.lines!.at(-1);
  if (last && last.to === current.line - 1) last.to = current.line;
  else author.lines!.push({ from: current.line, to: current.line });
  authors.set(current.id, author);
  return true;
}
function parseBlame(text: string, expected: Map<number, string>, pick: Selection) {
  const authors = new Map<string, GitAuthorEvidence>();
  let current: BlameLine | undefined,
    next = pick.from;
  for (const line of text.split("\n")) {
    const header = /^([a-f0-9]{40}|[a-f0-9]{64}) \d+ (\d+)(?: \d+)?$/.exec(line);
    if (header) {
      current = { id: header[1]!, line: Number(header[2]) };
      continue;
    }
    if (!current) continue;
    if (!line.startsWith("\t")) {
      readBlameProperty(current, line);
      continue;
    }
    if (current.line !== next || expected.get(next) !== line.slice(1) || !appendBlame(authors, current))
      return undefined;
    next++;
    current = undefined;
  }
  return next === pick.to + 1 ? [...authors.values()] : undefined;
}
export async function blameSelection(capture: Captured, pick: Selection): Promise<GitAuthorEvidence[] | undefined> {
  const expected = selectedText(capture.patch, pick);
  const commit = pick.side === "new" ? capture.revisions?.target : capture.revisions?.base;
  if (!expected || !commit || commit === emptyTreeBase) return undefined;
  const text = await git(
    capture.root,
    [
      "-c",
      "blame.ignoreRevsFile=",
      "blame",
      "--line-porcelain",
      "--ignore-revs-file",
      "",
      "-L",
      `${pick.from},${pick.to}`,
      commit,
      "--",
      capture.file,
    ],
    MAX_BYTES,
  );
  return parseBlame(text, expected, pick);
}
