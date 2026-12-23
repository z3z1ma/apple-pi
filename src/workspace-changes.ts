import { createHash, randomUUID } from "node:crypto";
import { mkdir, lstat, realpath, readFile, writeFile, link, unlink } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  changeSources,
  sameMutationState,
  emptyTreeBase,
  type GitCommit,
  type GitMutationState,
  type GitRef,
  type WorkspaceHistory,
  type ChangeSource,
  type RevisionPair,
  type WorkspaceChange,
  type WorkspaceChangesList,
  type WorkspacePatch,
} from "./core/workspace-changes.ts";

import { workspaceSync } from "./workspace-git-sync.ts";
import { git, repoRoot, readHead, tryMutationState, oid, LIST_BYTES } from "./workspace-git.ts";

const PATCH_BYTES = 256 * 1024;
const MAX_FILES = 1000;
const MAX_COMMITS = 200;
const MAX_REFS = 1000;

export function changeSource(value: unknown): ChangeSource {
  if (typeof value !== "string" || !changeSources.includes(value as ChangeSource))
    throw new Error("Choose a Git comparison source.");
  return value as ChangeSource;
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
  if (pinned && (!pinnedBase(revisions.base) || !oid.test(revisions.target)))
    throw new Error("Capture requires the resolved commit OIDs from the revision comparison.");
  if (revisions.base === emptyTreeBase) {
    const target = await resolveCommit(root, revisions.target);
    if ((await commitParents(root, target)).length) throw new Error("Only a root commit has an empty comparison base.");
    return { base: emptyTreeBase, target };
  }
  const [base, target] = await Promise.all([
    resolveCommit(root, revisions.base),
    resolveCommit(root, revisions.target),
  ]);
  return { base, target };
}

function pinnedBase(base: string) {
  return base === emptyTreeBase || oid.test(base);
}

async function commitParents(root: string, target: string) {
  // Unlike revision traversal, the commit object itself preserves parents even at shallow boundaries.
  const raw = await git(root, ["cat-file", "commit", target], LIST_BYTES);
  return raw
    .split("\n\n", 1)[0]!
    .split("\n")
    .filter((line) => line.startsWith("parent "))
    .map((line) => line.slice(7));
}

function comparison(source: ChangeSource, revisions?: RevisionPair) {
  if (revisions?.base === emptyTreeBase)
    return ["diff-tree", ...diff.slice(1), "--root", "--no-commit-id", "-r", revisions.target];
  if (source === "staged") return [...diff, "--cached"];
  return revisions ? [...diff, revisions.base, revisions.target] : diff;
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

export async function filesAt(root: string, source: ChangeSource, revisions?: RevisionPair, file?: string) {
  const args =
    source === "untracked"
      ? ["ls-files", "--others", "--exclude-standard", "-z"]
      : [...comparison(source, revisions), "--name-status", "-z"];
  return listed(await git(root, [...args, "--", ...(file === undefined ? [] : [file])], LIST_BYTES), source);
}

export async function listWorkspaceChanges(
  cwd: string,
  source: ChangeSource,
  requested?: RevisionPair,
): Promise<WorkspaceChangesList> {
  const project = await realpath(cwd);
  const root = await repoRoot(project);
  const revisions = await resolvePair(root, source, requested);
  const before = revisions ? null : await tryMutationState(root);
  const files = await filesAt(root, source, revisions);
  const after = before ? await tryMutationState(root) : null;
  return {
    project,
    root,
    source,
    ...(revisions ? { revisions } : {}),
    mutationState: sameMutationState(before, after) ? before : null,
    files: files.slice(0, MAX_FILES),
    truncated: files.length > MAX_FILES,
    readAt: new Date().toISOString(),
  };
}

export function safeRelative(path: string) {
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
      "--full-index",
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
            ...comparison(source, revisions),
            "--full-index",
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
  const commits = revisions
    ? `${revisions.base === emptyTreeBase ? "From empty tree" : `From commit: ${revisions.base}`}\nTo commit: ${revisions.target}\n`
    : "";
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

const refPrefixes = ["refs/heads/", "refs/remotes/", "refs/tags/"] as const;

function parseRef(line: string): GitRef | undefined {
  const [name, type, object, peeledType, peeled, symbolicTarget] = line.split("\0");
  const commit = type === "commit" ? object : peeledType === "commit" ? peeled : undefined;
  if (!name || !commit || !oid.test(commit)) return undefined;
  const prefix = refPrefixes.find((candidate) => name.startsWith(candidate));
  if (!prefix) return undefined;
  const kind = prefix === "refs/heads/" ? "local" : prefix === "refs/remotes/" ? "remote" : "tag";
  return { name, shortName: name.slice(prefix.length), kind, commit, ...(symbolicTarget ? { symbolicTarget } : {}) };
}

async function readRefs(root: string) {
  const text = await git(
    root,
    [
      "for-each-ref",
      `--count=${MAX_REFS + 1}`,
      "--sort=refname",
      "--format=%(refname)%00%(objecttype)%00%(objectname)%00%(*objecttype)%00%(*objectname)%00%(symref)",
      ...refPrefixes.map((prefix) => prefix.slice(0, -1)),
    ],
    LIST_BYTES,
  );
  const lines = text.split("\n").filter(Boolean);
  // Tags of trees/blobs are not commit references and have no row in this graph.
  const refs = lines
    .slice(0, MAX_REFS)
    .map(parseRef)
    .filter((ref) => ref !== undefined);
  return { refs, refsTruncated: lines.length > MAX_REFS };
}

const logOptions = [
  "log",
  "--no-color",
  "--no-patch",
  "--no-notes",
  "--no-decorate",
  "--no-show-signature",
  "--encoding=utf-8",
];

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function parseCommits(text: string): GitCommit[] {
  if (!text) return [];
  const fields = text.split("\0");
  if (fields.pop() !== "" || fields.length % 7) throw new Error("Git returned incomplete commit metadata.");
  const commits: GitCommit[] = [];
  for (let i = 0; i < fields.length; i += 7) {
    const [id, parentIds, subject, author, date, committedAt, body] = fields.slice(i, i + 7) as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const parents = parentIds ? parentIds.split(" ") : [];
    if (!oid.test(id) || !parents.every((parent) => oid.test(parent)))
      throw new Error("Git returned invalid commit identifiers.");
    commits.push({
      id,
      parents,
      subject: clip(subject, 1024),
      author: clip(author, 512),
      date,
      committedAt,
      ...(body ? { body: clip(body.trimEnd(), 4000) } : {}),
    });
  }
  return commits;
}

async function restoreShallowParents(root: string, commits: GitCommit[]) {
  const boundaries = commits.filter((commit) => !commit.parents.length);
  if (!boundaries.length) return;
  // No traversal is needed to see actual parents of these commits, even if the parent objects
  // are not present locally. Disable the shallow boundary rule for this single no-walk read.
  const text = await git(
    root,
    [
      "--shallow-file",
      "",
      ...logOptions,
      "--no-walk",
      "--format=%H %P",
      ...boundaries.map((commit) => commit.id),
      "--",
    ],
    LIST_BYTES,
  );
  const parents = new Map(
    text
      .trim()
      .split("\n")
      .map((line) => {
        const [id, ...parents] = line.trim().split(" ");
        return [id, parents] as const;
      }),
  );
  for (const commit of boundaries) commit.parents = parents.get(commit.id) ?? [];
}

async function readHistory(root: string, tips: string[], shallow: boolean) {
  const commits = tips.length
    ? parseCommits(
        await git(
          root,
          [
            ...logOptions,
            "--topo-order",
            `--max-count=${MAX_COMMITS + 1}`,
            "-z",
            "--format=%H%x00%P%x00%s%x00%an%x00%aI%x00%cI%x00%b",
            ...tips,
            "--",
          ],
          4 * LIST_BYTES,
        ),
      )
    : [];
  const visible = commits.slice(0, MAX_COMMITS);
  if (shallow) await restoreShallowParents(root, visible);
  return { commits: visible, truncated: commits.length > MAX_COMMITS };
}

async function historyFiles(root: string, source: "staged" | "unstaged" | "untracked") {
  try {
    return await filesAt(root, source);
  } catch {
    // A large or unreadable path list must not make its group look clean or hide the history.
    return null;
  }
}

async function stableHistoryState(
  root: string,
  before: GitMutationState | null,
  head: Awaited<ReturnType<typeof readHead>>,
) {
  if (!before || before.head !== head.head || before.currentBranch !== head.currentBranch) return null;
  return sameMutationState(before, await tryMutationState(root)) ? before : null;
}

function workingSummary(
  staged: WorkspaceChange[] | null,
  unstaged: WorkspaceChange[] | null,
  untracked: WorkspaceChange[] | null,
) {
  const count = (files: WorkspaceChange[] | null) => files?.length ?? null;
  const page = (files: WorkspaceChange[] | null) => files?.slice(0, MAX_FILES) ?? null;
  // Reuse the lists already read for the counts and covered by the same index guard.
  return {
    workingTree: { staged: count(staged), unstaged: count(unstaged), untracked: count(untracked) },
    workingFiles: { staged: page(staged), unstaged: page(unstaged), untracked: page(untracked) },
  };
}

export async function workspaceHistory(cwd: string, ref?: string): Promise<WorkspaceHistory> {
  const root = await repoRoot(cwd);
  const before = await tryMutationState(root);
  const [headState, refState, shallowText, scope, staged, unstaged, untracked] = await Promise.all([
    readHead(root),
    readRefs(root),
    git(root, ["rev-parse", "--is-shallow-repository"], 8192),
    ref === undefined ? undefined : resolveCommit(root, ref),
    historyFiles(root, "staged"),
    historyFiles(root, "unstaged"),
    historyFiles(root, "untracked"),
  ]);
  const shallow = shallowText.trim() === "true";
  const allTips = new Set(refState.refs.map((ref) => ref.commit));
  if (headState.head) allTips.add(headState.head);
  const [history, sync] = await Promise.all([
    readHistory(root, scope ? [scope] : [...allTips], shallow),
    workspaceSync(root, headState).catch(() => null), // Unsupported or oversized config must not hide local history.
  ]);
  const stable = await stableHistoryState(root, before, headState);
  return {
    root,
    ...headState,
    ...refState,
    ...history,
    ...(sync ? { sync } : {}),
    ...(scope ? { scope } : {}),
    shallow,
    mutationState: stable,
    ...workingSummary(staged, unstaged, untracked),
    readAt: new Date().toISOString(),
  };
}
