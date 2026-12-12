import { spawn } from "node:child_process";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { GitMutationResult, GitMutationState } from "./core/workspace-changes.ts";
import { filesAt, safeRelative } from "./workspace-changes.ts";
import {
  git,
  gitEnv,
  LIST_BYTES,
  mutationState,
  oid,
  repoRoot,
  sameMutationState,
  tryMutationState,
} from "./workspace-git.ts";

const id = z.string().regex(oid);
const path = z.string().min(1).max(4096);
const stageFile = z.strictObject({ path, source: z.enum(["unstaged", "untracked"]) });
const branch = z.string().min(1).max(1024);
const expected = z.strictObject({
  root: z.string().min(1).max(4096),
  head: id.nullable(),
  currentBranch: branch.nullable(),
  index: z.string().regex(/^[a-f0-9]{64}$/),
});
const request = z.discriminatedUnion("action", [
  z.strictObject({ expected, action: z.literal("stage"), ...stageFile.shape }),
  z.strictObject({ expected, action: z.literal("stage-paths"), files: z.array(stageFile).min(1).max(1000) }),
  z.strictObject({ expected, action: z.literal("unstage"), path }),
  z.strictObject({ expected, action: z.literal("unstage-paths"), paths: z.array(path).min(1).max(1000) }),
  z.strictObject({
    expected,
    action: z.literal("commit"),
    message: z.string().min(1).max(1024),
    body: z.string().max(16000).optional(),
  }),
  z.strictObject({ expected, action: z.literal("create-branch"), name: branch, startCommit: id }),
  z.strictObject({ expected, action: z.literal("switch-branch"), name: branch, commit: id }),
  z.strictObject({ expected, action: z.literal("rename-branch"), name: branch, newName: branch, commit: id }),
  z.strictObject({ expected, action: z.literal("delete-branch"), name: branch, commit: id }),
]);
type Request = z.infer<typeof request>;

// Git's usual hooks, filters, signing and repository configuration remain active. Never
// ask for an editor/password or input from the server. The process group (on Unix) includes
// ordinary hook children, so a hung hook does not hold a mutation slot indefinitely.
type Command = { args: string[]; input?: string };

function writeGit(root: string, { args, input }: Command): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "git",
      [
        "--no-replace-objects",
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "maintenance.auto=false",
        "-c",
        "gc.auto=0",
        ...args,
      ],
      {
        cwd: root,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...gitEnv(), GIT_EDITOR: "false", GIT_SEQUENCE_EDITOR: "false" },
        detached: process.platform !== "win32",
      },
    );
    let limit: string | undefined;
    let size = 0;
    let stderr = "";
    const stop = (reason: string) => {
      if (limit) return;
      limit = reason;
      try {
        if (process.platform === "win32" || !child.pid) child.kill("SIGKILL");
        else process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
      // A detached or inherited child may keep the pipes open; do not wait on it.
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const timer = setTimeout(() => stop("time"), 30_000);
    const count = (bytes: Buffer) => {
      size += bytes.length;
      if (size > LIST_BYTES) stop("output");
    };
    // Git may fail before consuming a batch. Its exit/stderr is the useful refusal, not EPIPE.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.stdout.on("data", count);
    child.stderr.on("data", (bytes: Buffer) => {
      if (stderr.length < 1000) stderr += bytes.toString("utf8").slice(0, 1000 - stderr.length);
      count(bytes);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Git action could not start: ${error.message}`));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (limit)
        reject(new Error(`Git action exceeded its ${limit} limit. It may have completed; refresh before retrying.`));
      else if (code !== 0)
        reject(
          new Error(`Git action failed: ${stderr.trim() || `exit ${code}`}. Refresh to check the resulting state.`),
        );
      else resolve();
    });
  });
}

async function existingPath(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  });
}

async function ordinaryRepository(root: string) {
  const dir = (await git(root, ["rev-parse", "--absolute-git-dir"], 8192)).replace(/\r?\n$/, "");
  const markers = [
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-apply",
    "rebase-merge",
    "sequencer",
    "BISECT_START",
    "index.lock",
  ];
  const active = await Promise.all(markers.map((name) => existingPath(join(dir, name))));
  if (active.some(Boolean))
    throw new Error("A Git operation is already in progress. Finish it outside this inspector and refresh.");
  if (await git(root, ["ls-files", "--unmerged", "-z"], LIST_BYTES))
    throw new Error("Resolve unmerged paths outside this inspector first.");
}

async function assertExpected(root: string, expectedState: GitMutationState) {
  if (!sameMutationState(await mutationState(root), expectedState))
    throw new Error("Git worktree, HEAD, branch, or index changed since the displayed state. Refresh before acting.");
}

// A literal Git pathspec can still match a directory. Detect indexed ancestor/descendant
// and case collisions as well, so a selected path cannot change any other index entry.
function ancestors(path: string) {
  const result: string[] = [];
  for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) result.push(path.slice(0, i));
  return result;
}

function overlapChecker(paths: string[]) {
  const exact = new Map<string, string | null>();
  const dirs = new Set<string>();
  for (const path of paths) {
    const key = path.toLowerCase();
    exact.set(key, exact.has(key) && exact.get(key) !== path ? null : path);
    for (const parent of ancestors(key)) dirs.add(parent);
  }
  return (path: string) => {
    const key = path.toLowerCase();
    return (
      dirs.has(key) || (exact.has(key) && exact.get(key) !== path) || ancestors(key).some((parent) => exact.has(parent))
    );
  };
}

type Selection = { source: "unstaged" | "untracked" | "staged"; path: string };

async function stageablePath(root: string, file: Selection) {
  if (file.source === "staged") return;
  const stat = await existingPath(join(root, file.path));
  if (!stat && file.source === "untracked")
    throw new Error("The selected untracked file no longer exists. Refresh the list.");
  if (stat && !stat.isFile() && !stat.isSymbolicLink())
    throw new Error(
      "Only an individual file or symlink can be staged here, not a directory, submodule or special file.",
    );
}

async function validateSelection(root: string, files: Selection[]) {
  const paths = files.map((file) => file.path);
  for (const path of paths) safeRelative(path);
  const selectionOverlap = overlapChecker(paths);
  if (new Set(paths).size !== paths.length || paths.some(selectionOverlap))
    throw new Error("Select unique, non-overlapping file paths.");
  const index = (await git(root, ["ls-files", "-z"], LIST_BYTES)).split("\0").filter(Boolean);
  if (paths.some(overlapChecker(index)))
    throw new Error("A selected path overlaps another indexed path; use Git outside this inspector.");
}

async function exactPaths(root: string, files: Selection[]) {
  await validateSelection(root, files);
  const sources = new Set(files.map((file) => file.source));
  for (const source of sources) {
    const changes = await filesAt(root, source);
    const changed = new Set(changes.filter((item) => item.status !== "U").map((item) => item.path));
    const overlaps = overlapChecker([...changed]);
    for (const file of files.filter((file) => file.source === source)) {
      if (!changed.has(file.path) || overlaps(file.path))
        throw new Error(
          "A selected exact file is no longer changed in the chosen comparison or overlaps another path. Refresh the list.",
        );
    }
  }
  await Promise.all(files.map((file) => stageablePath(root, file)));
  const input = files.map(({ path }) => `${path}\0`).join("");
  if (Buffer.byteLength(input) > 128 * 1024) throw new Error("Selected path names exceed the action size limit.");
  return input;
}

async function stagePaths(root: string, files: Selection[]): Promise<Command> {
  // update-index acts on named entries, unlike add, which would recurse if a concurrent
  // editor replaced an inspected file with a directory. One index lock, no --replace.
  return { args: ["update-index", "--add", "--remove", "-z", "--stdin"], input: await exactPaths(root, files) };
}

async function unstagePaths(root: string, paths: string[], head: string | null): Promise<Command> {
  return {
    args: ["reset", "--quiet", ...(head ? [head] : []), "--pathspec-from-file=-", "--pathspec-file-nul"],
    input: await exactPaths(
      root,
      paths.map((path) => ({ path, source: "staged" })),
    ),
  };
}

async function commitArgs(root: string, action: Extract<Request, { action: "commit" }>) {
  if (!action.message.trim() || /[\r\n\0]/.test(action.message) || action.body?.includes("\0"))
    throw new Error("Enter a nonempty single-line commit message and an optional body, without NUL characters.");
  if (!(await filesAt(root, "staged")).length) throw new Error("No staged changes to commit.");
  return ["commit", "--quiet", "--cleanup=verbatim", "-m", action.message, ...(action.body ? ["-m", action.body] : [])];
}

async function validBranch(root: string, name: string) {
  if (name.startsWith("-") || name.includes("\0") || name.startsWith("refs/") || name === "HEAD" || name === "@")
    throw new Error("Enter a valid short local branch name.");
  await git(root, ["check-ref-format", `refs/heads/${name}`], 8192);
}

async function requireLocalRef(root: string, name: string, commit: string) {
  await validBranch(root, name);
  const ref = `refs/heads/${name}`;
  const actual = (await git(root, ["show-ref", "--verify", "--hash", ref], 8192)).trim();
  if (actual !== commit) throw new Error("The selected branch moved since the displayed state. Refresh before acting.");
  if (await git(root, ["symbolic-ref", "--quiet", ref], 8192, true))
    throw new Error("Cannot modify a symbolic local branch.");
}

async function cleanSwitch(root: string) {
  const status = await git(
    root,
    ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"],
    LIST_BYTES,
  );
  if (status)
    throw new Error(
      "Switching branches requires a clean working tree and index (including untracked files). Commit or otherwise handle changes first.",
    );
  const flags = (await git(root, ["ls-files", "-v", "-z"], LIST_BYTES)).split("\0");
  if (flags.some((flag) => /^[a-zS] /.test(flag)))
    throw new Error("Switching branches with skip-worktree or assume-unchanged paths is not supported here.");
}

async function notInOtherWorktree(root: string, name: string) {
  const list = await git(root, ["worktree", "list", "--porcelain", "-z"], LIST_BYTES);
  let worktree = "";
  for (const line of list.split("\0")) {
    if (line.startsWith("worktree ")) worktree = line.slice(9);
    if (line === `branch refs/heads/${name}` && worktree !== root)
      throw new Error("The selected branch is checked out in another worktree.");
  }
}

async function branchArgs(root: string, action: Extract<Request, { name: string }>): Promise<string[]> {
  if (action.action === "create-branch") {
    await validBranch(root, action.name);
    if ((await git(root, ["cat-file", "-t", action.startCommit], 8192)).trim() !== "commit")
      throw new Error("Select an existing commit object as the branch start.");
    return ["branch", "--no-track", "--", action.name, action.startCommit];
  }
  await requireLocalRef(root, action.name, action.commit);
  if (action.action === "switch-branch") {
    await cleanSwitch(root);
    return ["switch", "--no-guess", "--no-overwrite-ignore", "--no-recurse-submodules", "--", action.name];
  }
  await notInOtherWorktree(root, action.name);
  if (action.action === "rename-branch") {
    await validBranch(root, action.newName);
    return ["branch", "-m", "--", action.name, action.newName];
  }
  // Git's non-force delete also checks its configured upstream. Require reachability from
  // the observed current HEAD regardless of upstream, so this action cannot forget unmerged work.
  if (
    !action.expected.head ||
    (await git(root, ["merge-base", action.expected.head, action.commit], 8192, true)).trim() !== action.commit
  )
    throw new Error("Only branches merged into the current HEAD can be deleted here.");
  return ["branch", "-d", "--", action.name];
}

async function actionCommand(root: string, action: Request): Promise<Command> {
  switch (action.action) {
    case "stage":
      return stagePaths(root, [action]);
    case "stage-paths":
      return stagePaths(root, action.files);
    case "unstage":
      return unstagePaths(root, [action.path], action.expected.head);
    case "unstage-paths":
      return unstagePaths(root, action.paths, action.expected.head);
    case "commit":
      return { args: await commitArgs(root, action) };
    default:
      return { args: await branchArgs(root, action) };
  }
}

const activeRoots = new Set<string>();

export async function mutateWorkspaceGit(cwd: string, value: unknown): Promise<GitMutationResult> {
  const parsed = request.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid Git action arguments or missing expected state. Refresh the Git inspector.");
  const action = parsed.data;
  const root = await repoRoot(cwd);
  if (activeRoots.has(root)) throw new Error("Another Git action is running. Refresh after it completes.");
  activeRoots.add(root);
  try {
    await assertExpected(root, action.expected);
    await ordinaryRepository(root);
    const command = await actionCommand(root, action);
    // Recheck after validation, immediately before Git takes its own locks. This is optimistic,
    // not a transaction with external Git processes or other agents editing the worktree.
    await assertExpected(root, action.expected);
    if ("commit" in action) await requireLocalRef(root, action.name, action.commit);
    if (action.action === "switch-branch") await cleanSwitch(root);
    await writeGit(root, command);
    return { mutationState: await tryMutationState(root) };
  } finally {
    activeRoots.delete(root);
  }
}
