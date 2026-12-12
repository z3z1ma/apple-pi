import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { GitMutationRequest, GitMutationState } from "../src/core/workspace-changes.ts";
import { listWorkspaceChanges, workspaceHistory } from "../src/workspace-changes.ts";
import { mutateWorkspaceGit } from "../src/workspace-git-mutations.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trimEnd();
function repo(unborn = false) {
  const cwd = tempDir("apple-pi-git-mutate-");
  git(cwd, "init", "--quiet", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.test");
  git(cwd, "config", "commit.gpgsign", "false");
  if (!unborn) {
    writeFileSync(join(cwd, "file.txt"), "base\n");
    writeFileSync(join(cwd, ".gitignore"), "ignored.txt\n");
    git(cwd, "add", ".");
    git(cwd, "commit", "--quiet", "-m", "base");
  }
  return cwd;
}
async function snapshot(cwd: string): Promise<GitMutationState> {
  const { mutationState } = await workspaceHistory(cwd);
  assert.ok(mutationState);
  return mutationState;
}
type Action = GitMutationRequest extends infer R
  ? R extends { expected: GitMutationState }
    ? Omit<R, "expected">
    : never
  : never;
async function act(cwd: string, action: Action, expected?: GitMutationState) {
  return mutateWorkspaceGit(cwd, { ...action, expected: expected ?? (await snapshot(cwd)) });
}

test("stage/unstage only literal live paths; stale HEAD/index guards refuse; commit contains the staged side only", async () => {
  const cwd = repo();
  writeFileSync(join(cwd, "file.txt"), "staged\n");
  writeFileSync(join(cwd, "[literal].txt"), "new\n");
  writeFileSync(join(cwd, "l.txt"), "other new\n");
  const untracked = await listWorkspaceChanges(cwd, "untracked");
  const old = untracked.mutationState!;
  assert.ok(old);
  await act(cwd, { action: "stage", source: "untracked", path: "[literal].txt" }, old);
  assert.equal(git(cwd, "diff", "--cached", "--name-only"), "[literal].txt");
  await assert.rejects(act(cwd, { action: "stage", source: "unstaged", path: "file.txt" }, old), /changed since/);
  await act(cwd, { action: "stage", source: "unstaged", path: "file.txt" });
  writeFileSync(join(cwd, "file.txt"), "working\n");
  await act(cwd, { action: "unstage", path: "[literal].txt" });
  assert.equal(readFileSync(join(cwd, "[literal].txt"), "utf8"), "new\n");
  assert.equal(git(cwd, "diff", "--cached", "--name-only"), "file.txt");
  const staged = await listWorkspaceChanges(cwd, "staged");
  await act(cwd, { action: "commit", message: "A subject", body: "A body\nwith another line." }, staged.mutationState!);
  assert.equal(git(cwd, "show", "HEAD:file.txt"), "staged");
  assert.equal(git(cwd, "log", "-1", "--format=%B"), "A subject\n\nA body\nwith another line.");
  assert.equal(readFileSync(join(cwd, "file.txt"), "utf8"), "working\n");
  assert.equal(git(cwd, "diff", "--cached", "--name-only"), "");
  await assert.rejects(act(cwd, { action: "commit", message: "Empty" }), /No staged/);
  await assert.rejects(act(cwd, { action: "commit", message: "stale" }, staged.mutationState!), /changed since/);
});

test("unstaging and staging deletions are index-only; unborn repositories support initial staging and commit", async () => {
  const cwd = repo();
  unlinkSync(join(cwd, "file.txt"));
  await act(cwd, { action: "stage", source: "unstaged", path: "file.txt" });
  assert.equal(git(cwd, "diff", "--cached", "--name-status"), "D\tfile.txt");
  await act(cwd, { action: "unstage", path: "file.txt" });
  assert.equal(git(cwd, "diff", "--name-status"), "D\tfile.txt");
  const fresh = repo(true);
  assert.equal((await snapshot(fresh)).head, null);
  writeFileSync(join(fresh, "first"), "first\n");
  await act(fresh, { action: "stage", source: "untracked", path: "first" });
  await act(fresh, { action: "unstage", path: "first" });
  assert.equal(git(fresh, "status", "--short"), "?? first");
  await act(fresh, { action: "stage", source: "untracked", path: "first" });
  await act(fresh, { action: "commit", message: "Initial" });
  assert.equal(git(fresh, "show", "HEAD:first"), "first");
});

test("pathspecs, ignored files, directory replacement and unknown actions are refused without touching the index", async () => {
  const cwd = repo();
  mkdirSync(join(cwd, "dir"));
  writeFileSync(join(cwd, "dir", "a"), "a\n");
  writeFileSync(join(cwd, "ignored.txt"), "ignored\n");
  renameSync(join(cwd, "file.txt"), join(cwd, "dir", "file.txt"));
  mkdirSync(join(cwd, "file.txt"));
  writeFileSync(join(cwd, "file.txt", "child"), "child\n");
  const before = await snapshot(cwd);
  for (const path of ["../elsewhere", "dir", "ignored.txt", "file.txt/child", "*", ".git/config"]) {
    await assert.rejects(act(cwd, { action: "stage", source: "untracked", path }, before));
    assert.deepEqual(await snapshot(cwd), before);
  }
  await assert.rejects(act(cwd, { action: "stage", source: "unstaged", path: "file.txt" }, before), /directory/);
  await assert.rejects(mutateWorkspaceGit(cwd, { action: "reset", expected: before }), /Invalid Git action/);
  await assert.rejects(
    mutateWorkspaceGit(cwd, { action: "commit", message: "x", expected: before, force: true }),
    /Invalid Git action/,
  );
  assert.deepEqual(await snapshot(cwd), before);
});

test("batch stage and unstage use only selected exact paths, refuse the entire invalid selection, and serialize competing requests", async () => {
  const cwd = repo();
  writeFileSync(join(cwd, "file.txt"), "changed\n");
  writeFileSync(join(cwd, "-literal[name]\n.txt"), "other\n");
  writeFileSync(join(cwd, "not-selected"), "not selected\n");
  const files = [
    { path: "file.txt", source: "unstaged" as const },
    { path: "-literal[name]\n.txt", source: "untracked" as const },
  ];
  const before = await snapshot(cwd);
  await assert.rejects(
    act(cwd, { action: "stage-paths", files: [...files, { path: "missing", source: "untracked" }] }, before),
    /no longer changed/,
  );
  await assert.rejects(act(cwd, { action: "stage-paths", files: [...files, files[0]!] }, before), /unique/);
  assert.deepEqual(await snapshot(cwd), before, "no partial writes on rejected batch");
  await act(cwd, { action: "stage-paths", files }, before);
  assert.deepEqual(
    (await listWorkspaceChanges(cwd, "staged")).files.map((file) => file.path),
    [files[1]!.path, files[0]!.path],
  );
  assert.deepEqual((await listWorkspaceChanges(cwd, "untracked")).files, [{ path: "not-selected", status: "?" }]);
  await assert.rejects(
    act(cwd, { action: "unstage-paths", paths: [files[0]!.path, "not-selected"] }),
    /no longer changed/,
  );
  assert.equal((await listWorkspaceChanges(cwd, "staged")).files.length, 2);
  await act(cwd, { action: "unstage-paths", paths: files.map((file) => file.path) });
  assert.deepEqual((await listWorkspaceChanges(cwd, "staged")).files, []);
  assert.equal(readFileSync(join(cwd, files[1]!.path), "utf8"), "other\n");
  const shared = await snapshot(cwd);
  const results = await Promise.allSettled(files.map((file) => act(cwd, { action: "stage", ...file }, shared)));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal((await listWorkspaceChanges(cwd, "staged")).files.length, 1);
});

test("ordinary commit hooks still run; unfinished repository operations and invalid messages are refused", async () => {
  const cwd = repo();
  writeFileSync(join(cwd, "file.txt"), "next\n");
  await act(cwd, { action: "stage", source: "unstaged", path: "file.txt" });
  const before = await snapshot(cwd);
  writeFileSync(join(cwd, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho hook refused >&2\nexit 1\n", {
    mode: 0o755,
  });
  await assert.rejects(act(cwd, { action: "commit", message: "Valid" }, before), /hook refused/);
  await assert.rejects(act(cwd, { action: "commit", message: "multiple\nlines" }, before), /single-line/);
  writeFileSync(join(cwd, ".git", "CHERRY_PICK_HEAD"), `${before.head}\n`);
  await assert.rejects(act(cwd, { action: "commit", message: "Valid" }, before), /in progress/);
  assert.deepEqual(await snapshot(cwd), before);
});

test("branch create does not checkout, switch requires cleanliness, rename is nonforce, and delete requires reachability", async () => {
  const cwd = repo();
  const before = await snapshot(cwd);
  const base = before.head!;
  await act(cwd, { action: "create-branch", name: "feature/topic", startCommit: base }, before);
  assert.equal(git(cwd, "branch", "--show-current"), "main");
  await assert.rejects(act(cwd, { action: "create-branch", name: "feature/topic", startCommit: base }));
  await assert.rejects(act(cwd, { action: "switch-branch", name: "feature/topic", commit: "0".repeat(40) }), /moved/);
  writeFileSync(join(cwd, "untracked"), "dirty\n");
  await assert.rejects(act(cwd, { action: "switch-branch", name: "feature/topic", commit: base }), /clean/);
  unlinkSync(join(cwd, "untracked"));
  await act(cwd, { action: "switch-branch", name: "feature/topic", commit: base });
  await act(cwd, { action: "rename-branch", name: "feature/topic", newName: "renamed", commit: base });
  assert.equal(git(cwd, "branch", "--show-current"), "renamed");
  await assert.rejects(act(cwd, { action: "rename-branch", name: "renamed", newName: "main", commit: base }));
  writeFileSync(join(cwd, "file.txt"), "feature\n");
  git(cwd, "add", "file.txt");
  git(cwd, "commit", "--quiet", "-m", "Feature");
  const feature = git(cwd, "rev-parse", "HEAD");
  await act(cwd, { action: "switch-branch", name: "main", commit: base });
  await assert.rejects(act(cwd, { action: "delete-branch", name: "renamed", commit: feature }), /merged/);
  assert.equal(git(cwd, "rev-parse", "renamed"), feature);
  git(cwd, "merge", "--ff-only", "renamed");
  await act(cwd, { action: "delete-branch", name: "renamed", commit: feature });
  assert.deepEqual(git(cwd, "branch", "--list"), "* main");
});

test("switch cannot overwrite ignored files and cannot switch, rename or delete a branch used in another worktree", async () => {
  const cwd = repo();
  const base = git(cwd, "rev-parse", "HEAD");
  git(cwd, "switch", "--quiet", "-c", "other");
  writeFileSync(join(cwd, "ignored.txt"), "tracked on other\n");
  git(cwd, "add", "-f", "ignored.txt");
  git(cwd, "commit", "--quiet", "-m", "Track ignored path");
  const other = git(cwd, "rev-parse", "HEAD");
  git(cwd, "switch", "--quiet", "main");
  writeFileSync(join(cwd, "ignored.txt"), "private local contents\n");
  await assert.rejects(act(cwd, { action: "switch-branch", name: "other", commit: other }), /overwritten/);
  assert.equal(readFileSync(join(cwd, "ignored.txt"), "utf8"), "private local contents\n");
  const linked = tempDir("apple-pi-git-linked-");
  git(cwd, "worktree", "add", "--quiet", "-b", "linked", linked);
  await assert.rejects(act(cwd, { action: "switch-branch", name: "linked", commit: base }), /worktree/);
  await assert.rejects(
    act(cwd, { action: "rename-branch", name: "linked", newName: "moved", commit: base }),
    /worktree/,
  );
  await assert.rejects(act(cwd, { action: "delete-branch", name: "linked", commit: base }), /worktree/);
  assert.equal(git(linked, "branch", "--show-current"), "linked");
});

test("Git mutation route requires human identity and checks arguments before changing Git", async () => {
  const cwd = repo();
  writeFileSync(join(cwd, "file.txt"), "next\n");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: 'printf %s "$APPLE_PI_TOKEN" > token' }), say("Ready")],
  });
  const host = await startHost(tempDir("apple-pi-git-mutate-host-"), cwd, faux);
  const server = await serve(host, 0, () => {});
  try {
    const url = `${server.url}api/workspace/git/mutate?root=${encodeURIComponent(cwd)}`;
    const expected = await snapshot(cwd);
    const body = JSON.stringify({ action: "stage", source: "unstaged", path: "file.txt", expected });
    const post = (token?: string, payload = body) =>
      fetch(url, {
        method: "POST",
        body: payload,
        headers: token ? { authorization: `Bearer ${token}`, "content-type": "application/json" } : {},
      });
    assert.equal((await post()).status, 401);
    await send(host, "Mira", "start");
    await settled(host);
    assert.equal((await post(readFileSync(join(cwd, "token"), "utf8"))).status, 403);
    assert.equal(git(cwd, "diff", "--cached", "--name-only"), "");
    const token = await humanToken(server);
    assert.equal((await post(token, JSON.stringify({ action: "stage", path: "file.txt" }))).status, 400);
    assert.equal((await post(token)).status, 200);
    assert.equal(git(cwd, "diff", "--cached", "--name-only"), "file.txt");
    assert.equal((await post(token)).status, 400);
  } finally {
    await server.close();
    await host.stop();
  }
});

test("Git routes reject stale or absent targets even for worktrees with identical HEAD, branch and index", async () => {
  const a = repo();
  const b = tempDir("apple-pi-linked-");
  git(a, "switch", "--detach", "--quiet");
  git(a, "worktree", "add", "--quiet", "--detach", b);
  const nested = join(a, "nested #1");
  mkdirSync(nested);
  writeFileSync(join(a, "file.txt"), "in A\n");
  writeFileSync(join(b, "file.txt"), "in B\n");
  const host = await startHost(tempDir("apple-pi-git-state-"), b, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const headers = { authorization: `Bearer ${await humanToken(server)}`, "content-type": "application/json" };
  const api = `${server.url}api/workspace/`;
  const root = encodeURIComponent(nested);
  const other = encodeURIComponent(b);
  const changes = await fetch(`${api}changes?root=${root}&source=unstaged`, { headers });
  assert.equal(changes.status, 200);
  const { mutationState: expected } = await changes.json();
  const otherState = await snapshot(b);
  assert.notEqual(expected.root, otherState.root);
  assert.equal(expected.head, otherState.head);
  assert.equal(expected.currentBranch, otherState.currentBranch);
  assert.equal(git(a, "ls-files", "--stage"), git(b, "ls-files", "--stage"));
  const patch = await fetch(`${api}changes/patch?root=${root}&source=unstaged&file=file.txt`, {
    method: "POST",
    headers,
  });
  assert.equal(patch.status, 200);
  const capture = await patch.json();
  assert.match(capture.text, /\+in A/);
  const attribution = (target: string) =>
    fetch(`${api}changes/attribution?root=${target}&revision=${capture.revision}`, { headers });
  assert.equal((await attribution(root)).status, 200);
  assert.equal((await attribution(other)).status, 400);
  const body = JSON.stringify({ action: "stage", source: "unstaged", path: "file.txt", expected });
  const stage = (query: string) => fetch(`${api}git/mutate${query}`, { method: "POST", headers, body });
  const nonRepo = encodeURIComponent(tempDir("apple-pi-non-repo-"));
  assert.equal((await fetch(`${api}history?root=${nonRepo}`, { headers })).status, 400);
  for (const query of ["", "?root=", "?root=.", `?root=${other}`, `?root=${nonRepo}`]) {
    assert.equal((await stage(query)).status, 400, query);
  }
  renameSync(nested, join(a, "moved"));
  assert.equal((await stage(`?root=${root}`)).status, 400);
  assert.equal(git(a, "diff", "--cached", "--name-only"), "");
  assert.equal(git(b, "diff", "--cached", "--name-only"), "");
});

test("a replacement checkout with matching branch, HEAD and index contents cannot receive a pending action", async () => {
  const original = repo();
  const parent = tempDir("apple-pi-replacement-");
  const checkout = join(parent, "checkout");
  const clone = () => {
    git(parent, "clone", "--quiet", original, checkout);
    writeFileSync(join(checkout, "file.txt"), "edited\n");
  };
  clone();
  const expected = await snapshot(checkout);
  renameSync(checkout, join(parent, "old"));
  clone();
  await assert.rejects(
    act(checkout, { action: "stage", path: "file.txt", source: "unstaged" }, expected),
    /changed since/,
  );
  assert.equal(git(checkout, "diff", "--cached", "--name-only"), "");
});
