import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, lstat, realpath, readFile, writeFile, link, unlink } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  changeSources,
  type ChangeSource,
  type RevisionPair,
  type WorkspaceChange,
  type WorkspaceChangesList,
  type WorkspacePatch,
} from "./core/workspace-changes.ts";

const LIST_BYTES = 1024 * 1024;
const PATCH_BYTES = 256 * 1024;
const MAX_FILES = 1000;
const TIMEOUT = 5000;

export function changeSource(value: unknown): ChangeSource {
  if (typeof value !== "string" || !changeSources.includes(value as ChangeSource))
    throw new Error("Choose a Git comparison source.");
  return value as ChangeSource;
}

// Do not inherit a command's alternate index, Git directory, pathspec or config override. No shell, external diff,
// textconv, fsmonitor, or optional index writes. Output and duration are limited independently of repo size.
function git(cwd: string, args: string[], maxBuffer: number, differences = false): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      [
        "--no-optional-locks",
        "--no-replace-objects",
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.quotePath=false",
        ...args,
      ],
      {
        cwd,
        timeout: TIMEOUT,
        maxBuffer,
        encoding: "buffer",
        env: { ...env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" },
      },
      (error, stdout, stderr) => {
        if (error && !(differences && error.code === 1 && !stderr.length)) {
          reject(
            new Error(
              error.killed || error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
                ? "Git read exceeded its time or output limit."
                : `Git read failed: ${stderr.toString("utf8").trim().slice(0, 500) || error.message}`,
            ),
          );
          return;
        }
        try {
          resolve(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(stdout));
        } catch {
          reject(new Error("Git returned non-UTF-8 data; this inspector shows UTF-8 paths and patches only."));
        }
      },
    );
  });
}

async function repoRoot(cwd: string) {
  const top = await git(cwd, ["rev-parse", "--show-toplevel"], 8192);
  return realpath(top.replace(/\r?\n$/, ""));
}

const diff = [
  "diff",
  "--no-ext-diff",
  "--no-textconv",
  "--no-renames",
  "--no-color",
  "--ignore-submodules=none",
  "--submodule=short",
];
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
async function resolveCommit(root: string, revision: string) {
  // Git revision arguments must be printable; reject control characters before invoking Git.
  // oxlint-disable-next-line no-control-regex
  if (!revision || revision.length > 256 || /[\x00-\x1f\x7f]/.test(revision))
    throw new Error("Choose a nonempty Git commit revision (at most 256 characters).");
  const resolved = (
    await git(root, ["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`], 8192)
  ).trim();
  if (!oid.test(resolved)) throw new Error("Git did not resolve a single commit object.");
  return resolved;
}

async function resolvePair(root: string, source: ChangeSource, revisions?: RevisionPair, pinned = false) {
  if (source !== "revisions") return undefined;
  if (!revisions) throw new Error("Choose both commit revisions.");
  if (pinned && (!oid.test(revisions.base) || !oid.test(revisions.target)))
    throw new Error("Capture requires the resolved commit OIDs from the revision comparison.");
  const [base, target] = await Promise.all([
    resolveCommit(root, revisions.base),
    resolveCommit(root, revisions.target),
  ]);
  return { base, target };
}

function comparison(source: ChangeSource, revisions?: RevisionPair) {
  if (source === "staged") return ["--cached"];
  return revisions ? [revisions.base, revisions.target] : [];
}

function listed(text: string, source: ChangeSource): WorkspaceChange[] {
  const fields = text.split("\0");
  if (fields.pop() !== "") throw new Error("Git returned an incomplete path list.");
  if (source === "untracked") return fields.map((path) => ({ path, status: "?" }));
  const files = new Map<string, WorkspaceChange>();
  for (let i = 0; i < fields.length; i += 2) {
    const status = fields[i]!;
    const path = fields[i + 1];
    if (!path) throw new Error("Git returned an incomplete path list.");
    // An unmerged entry may occur more than once; retain the conflict fact.
    if (files.get(path)?.status !== "U") files.set(path, { path, status });
  }
  return [...files.values()];
}

async function filesAt(root: string, source: ChangeSource, revisions?: RevisionPair, file?: string) {
  const args =
    source === "untracked"
      ? ["ls-files", "--others", "--exclude-standard", "-z"]
      : [...diff, ...comparison(source, revisions), "--name-status", "-z"];
  return listed(await git(root, [...args, "--", ...(file === undefined ? [] : [file])], LIST_BYTES), source);
}

export async function listWorkspaceChanges(
  cwd: string,
  source: ChangeSource,
  requested?: RevisionPair,
): Promise<WorkspaceChangesList> {
  const root = await repoRoot(cwd);
  const revisions = await resolvePair(root, source, requested);
  const files = await filesAt(root, source, revisions);
  return {
    root,
    source,
    ...(revisions ? { revisions } : {}),
    files: files.slice(0, MAX_FILES),
    truncated: files.length > MAX_FILES,
    readAt: new Date().toISOString(),
  };
}

function safeRelative(path: string) {
  if (
    !path ||
    isAbsolute(path) ||
    path.includes("\0") ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new Error("Choose a repository-relative changed file.");
}

async function untrackedPatch(root: string, file: string) {
  // No directory walks, devices, pipes, or symlink traversal when inspecting an untracked file. Tracked symlinks
  // are instead handled by Git's ordinary comparisons, which report the link itself.
  const path = join(root, file);
  const stat = await lstat(path);
  const resolved = await realpath(path);
  if (!stat.isFile() || relative(root, resolved) !== file || stat.size > PATCH_BYTES)
    throw new Error("Untracked file is not a regular, in-repository file within the patch size limit.");
  return git(
    root,
    [
      ...diff,
      "--no-index",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      "--output-indicator-new=+",
      "--output-indicator-old=-",
      "--output-indicator-context= ",
      "--",
      "/dev/null",
      file,
    ],
    PATCH_BYTES,
    true,
  );
}

function boundedPatch(text: string) {
  const lines = text.split("\n");
  // The existing review renderer compares words and aligns lines; cap both dimensions, not just bytes.
  if (lines.length > 1500 || lines.some((line) => line.length > 1000))
    throw new Error("Patch exceeds the review line or line-length limit (1,500 lines, 1,000 characters per line).");
  // Upper bound the word-matching cost of the reused renderer. Count punctuation as tokens, too.
  const tokens = (kind: string) =>
    lines
      .filter((line) => line.startsWith(kind))
      .reduce((n, line) => n + (line.match(/\w+|\s+|[^\w\s]/g)?.length ?? 0), 0);
  if (tokens("+") * tokens("-") > 8_000_000) throw new Error("Patch exceeds the review word-comparison limit.");
  if (!text) throw new Error("No patch remains for this comparison. Refresh the list.");
}

async function retainPatch(shared: string, text: string) {
  const revision = `sha256:${createHash("sha256").update(text).digest("hex")}`;
  const dir = join(shared, "workspace-diffs");
  await mkdir(dir, { recursive: true });
  if (!(await realpath(dir)).startsWith((await realpath(shared)) + sep))
    throw new Error("Snapshot directory is outside the shared home.");
  const path = join(dir, `${revision.slice(7)}.patch`);
  const temp = join(dir, `${randomUUID()}.tmp`);
  await writeFile(temp, text, { flag: "wx", mode: 0o600 });
  try {
    await link(temp, path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    const existing = await lstat(path);
    if (!existing.isFile() || existing.size !== Buffer.byteLength(text) || (await readFile(path, "utf8")) !== text)
      throw new Error("The retained patch was replaced; no exact evidence is available.");
  } finally {
    await unlink(temp);
  }
  return { path, revision };
}

export async function captureWorkspacePatch(
  cwd: string,
  shared: string,
  source: ChangeSource,
  file: string,
  pinned?: RevisionPair,
): Promise<WorkspacePatch> {
  safeRelative(file);
  const root = await repoRoot(cwd);
  const revisions = await resolvePair(root, source, pinned, true);
  const item = (await filesAt(root, source, revisions, file)).find((entry) => entry.path === file);
  if (!item) throw new Error("This file is no longer changed in the chosen comparison. Refresh the list.");
  if (item.status === "U")
    throw new Error("Unmerged paths require a conflict-aware review; no ordinary two-side patch is shown.");
  const patch =
    source === "untracked"
      ? await untrackedPatch(root, file)
      : await git(
          root,
          [
            ...diff,
            ...comparison(source, revisions),
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--unified=3",
            "--output-indicator-new=+",
            "--output-indicator-old=-",
            "--output-indicator-context= ",
            "--",
            file,
          ],
          PATCH_BYTES,
        );
  boundedPatch(patch);
  // Context is part of the retained bytes so a reference is meaningful even after the index or working tree moves.
  const commits = revisions ? `From commit: ${revisions.base}\nTo commit: ${revisions.target}\n` : "";
  const text = `Workspace Git comparison: ${source}\nRepository: ${JSON.stringify(root)}\nPath: ${JSON.stringify(file)}\n${commits}\n${patch}`;
  return {
    root,
    source,
    ...(revisions ? { revisions } : {}),
    file,
    text,
    ...(await retainPatch(shared, text)),
    readAt: new Date().toISOString(),
  };
}
