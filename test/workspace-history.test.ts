import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { emptyTreeBase, type WorkspaceHistory } from "../src/core/workspace-changes.ts";
import { captureWorkspacePatch, listWorkspaceChanges, workspaceHistory } from "../src/workspace-changes.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trimEnd();
function repo() {
  const cwd = tempDir("apple-pi-history-");
  git(cwd, "init", "--quiet", "-b", "main");
  git(cwd, "config", "user.name", "Test Author");
  git(cwd, "config", "user.email", "test@example.test");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "tag.gpgsign", "false");
  return cwd;
}
function commit(cwd: string, file: string, text: string, subject: string, body?: string) {
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", file);
  git(cwd, "commit", "--quiet", "-m", subject, ...(body ? ["-m", body] : []));
  return git(cwd, "rev-parse", "HEAD");
}

test("history returns actual parents, peeled commit references, metadata and worktree groups without mutating Git", async () => {
  const cwd = repo();
  const root = commit(cwd, "base", "root\n", "Root title", "First paragraph.\n\nSecond paragraph.");
  git(cwd, "checkout", "--quiet", "-b", "feature");
  const feature = commit(cwd, "feature", "branch\n", "Feature");
  git(cwd, "checkout", "--quiet", "main");
  const main = commit(cwd, "main", "main\n", "Main");
  git(cwd, "merge", "--quiet", "--no-ff", "feature", "-m", "Merge");
  const merge = git(cwd, "rev-parse", "HEAD");
  git(cwd, "tag", "lightweight", root);
  git(cwd, "tag", "-a", "release", feature, "-m", "Release");
  git(cwd, "tag", "noncommit", "HEAD^{tree}");
  git(cwd, "update-ref", "refs/remotes/upstream/main", main);
  git(cwd, "symbolic-ref", "refs/remotes/upstream/HEAD", "refs/remotes/upstream/main");
  writeFileSync(join(cwd, "base"), "staged\n");
  git(cwd, "add", "base");
  writeFileSync(join(cwd, "base"), "working\n");
  writeFileSync(join(cwd, "untracked"), "new\n");
  const status = git(cwd, "status", "--porcelain");
  const index = readFileSync(join(cwd, ".git/index"));
  const history = await workspaceHistory(cwd);
  assert.equal(history.head, merge);
  assert.equal(history.currentBranch, "main");
  assert.equal(history.shallow, false);
  assert.equal(history.truncated, false);
  assert.equal(history.refsTruncated, false);
  assert.deepEqual(history.workingTree, { staged: 1, unstaged: 1, untracked: 1 });
  assert.equal(history.commits.length, 4);
  assert.deepEqual(history.commits[0]!.parents, [main, feature]);
  assert.equal(history.commits.at(-1)!.id, root);
  assert.deepEqual(history.commits.at(-1)!.parents, []);
  assert.equal(history.commits.at(-1)!.subject, "Root title");
  assert.equal(history.commits.at(-1)!.body, "First paragraph.\n\nSecond paragraph.");
  assert.equal(history.commits.at(-1)!.author, "Test Author");
  assert.ok(Number.isFinite(Date.parse(history.commits.at(-1)!.date)));
  assert.deepEqual(
    history.refs.map((r) => [r.name, r.kind, r.shortName, r.commit]),
    [
      ["refs/heads/feature", "local", "feature", feature],
      ["refs/heads/main", "local", "main", merge],
      ["refs/remotes/upstream/HEAD", "remote", "upstream/HEAD", main],
      ["refs/remotes/upstream/main", "remote", "upstream/main", main],
      ["refs/tags/lightweight", "tag", "lightweight", root],
      ["refs/tags/release", "tag", "release", feature],
    ],
  );
  assert.equal(history.refs[2]!.symbolicTarget, "refs/remotes/upstream/main");
  const scoped = await workspaceHistory(cwd, "refs/tags/release");
  assert.equal(scoped.scope, feature);
  assert.deepEqual(
    scoped.commits.map((c) => c.id),
    [feature, root],
  );
  assert.equal(scoped.head, merge);
  assert.deepEqual(readFileSync(join(cwd, ".git/index")), index);
  assert.equal(git(cwd, "status", "--porcelain"), status);
});

test("unborn and detached HEAD states remain distinct; root comparisons are explicit, pinned and retained", async () => {
  const cwd = repo();
  const shared = tempDir("apple-pi-root-patches-");
  writeFileSync(join(cwd, "new"), "unborn\n");
  git(cwd, "add", "new");
  const unborn = await workspaceHistory(cwd);
  assert.equal(unborn.head, null);
  assert.equal(unborn.currentBranch, "main");
  assert.deepEqual(unborn.commits, []);
  assert.deepEqual(unborn.workingTree, { staged: 1, unstaged: 0, untracked: 0 });
  git(cwd, "commit", "--quiet", "-m", "Initial");
  const root = git(cwd, "rev-parse", "HEAD");
  const listed = await listWorkspaceChanges(cwd, "revisions", { base: emptyTreeBase, target: "HEAD" });
  assert.deepEqual(listed.revisions, { base: emptyTreeBase, target: root });
  assert.deepEqual(listed.files, [{ path: "new", status: "A" }]);
  git(cwd, "checkout", "--quiet", "--detach");
  const detached = commit(cwd, "new", "later\n", "Detached");
  const history = await workspaceHistory(cwd);
  assert.equal(history.head, detached);
  assert.equal(history.currentBranch, null);
  assert.deepEqual(
    history.commits.map((c) => c.id),
    [detached, root],
  );
  const patch = await captureWorkspacePatch(cwd, shared, "revisions", "new", listed.revisions);
  assert.match(patch.text, /From empty tree\nTo commit: [a-f0-9]+\n/);
  assert.match(patch.text, /\+unborn/);
  assert.doesNotMatch(patch.text, /\+later/);
  assert.equal(readFileSync(patch.path, "utf8"), patch.text);
  assert.equal(patch.revision, `sha256:${createHash("sha256").update(patch.text).digest("hex")}`);
  await assert.rejects(
    listWorkspaceChanges(cwd, "revisions", { base: emptyTreeBase, target: detached }),
    /Only a root commit/,
  );
  await assert.rejects(
    captureWorkspacePatch(cwd, shared, "revisions", "new", { base: emptyTreeBase, target: "HEAD" }),
    /resolved commit OIDs/,
  );
  await assert.rejects(listWorkspaceChanges(cwd, "revisions", { base: "", target: root }), /nonempty/);
});

test("history never turns a shallow boundary into a root commit", async () => {
  const cwd = repo();
  const root = commit(cwd, "file", "root\n", "Root");
  const tip = commit(cwd, "file", "tip\n", "Tip");
  const shallowCwd = tempDir("apple-pi-shallow-history-");
  git(cwd, "clone", "--quiet", "--depth=1", `file://${cwd}`, shallowCwd);
  const shallow = await workspaceHistory(shallowCwd);
  assert.equal(shallow.shallow, true);
  assert.equal(shallow.head, tip);
  assert.equal(shallow.commits.length, 1);
  assert.deepEqual(shallow.commits[0]!.parents, [root]);
  await assert.rejects(
    listWorkspaceChanges(shallowCwd, "revisions", { base: emptyTreeBase, target: tip }),
    /Only a root commit/,
  );
});

test("bounded history can be scoped to older refs; truncation leaves explicit parent links", async () => {
  const cwd = repo();
  // Import a long deterministic history in one Git invocation, rather than spawning hundreds of commits.
  const commands = Array.from({ length: 205 }, (_, i) => {
    const message = `Commit ${i}\n`;
    return `commit refs/heads/main\nmark :${i + 1}\ncommitter Test <test@example.test> ${i + 1} +0000\ndata ${Buffer.byteLength(message)}\n${message}\n`;
  });
  execFileSync("git", ["fast-import", "--quiet"], { cwd, input: commands.join("") + "done\n" });
  const older = git(cwd, "rev-parse", "HEAD~200");
  git(cwd, "tag", "older", older);
  const history = await workspaceHistory(cwd);
  assert.equal(history.truncated, true);
  assert.equal(history.commits.length, 200);
  assert.equal(history.commits[0]!.id, history.head);
  assert.deepEqual(history.commits.at(-1)!.parents, [older]);
  assert.ok(!history.commits.some((commit) => commit.id === older));
  const scoped = await workspaceHistory(cwd, "refs/tags/older");
  assert.equal(scoped.scope, older);
  assert.equal(scoped.truncated, false);
  assert.equal(scoped.commits.length, 5);
  await assert.rejects(workspaceHistory(cwd, "--all"), /Git read failed/);
});

test("reference caps do not silently hide the current HEAD, and linked worktrees have their own branch and status", async () => {
  const cwd = repo();
  const tip = commit(cwd, "file", "main\n", "Main");
  const refs = Array.from({ length: 1001 }, (_, i) => `create refs/heads/b-${String(i).padStart(4, "0")} ${tip}\n`);
  execFileSync("git", ["update-ref", "--stdin"], { cwd, input: refs.join("") });
  const worktree = tempDir("apple-pi-history-linked-");
  git(cwd, "worktree", "add", "--quiet", "-b", "linked", worktree);
  const linked = commit(worktree, "file", "linked\n", "Linked");
  writeFileSync(join(worktree, "untracked"), "new\n");
  const history = await workspaceHistory(worktree);
  assert.equal(history.refs.length, 1000);
  assert.equal(history.refsTruncated, true);
  assert.equal(history.currentBranch, "linked");
  assert.equal(history.head, linked);
  assert.deepEqual(
    history.commits.map((commit) => commit.id),
    [linked, tip],
  );
  assert.deepEqual(history.workingTree, { staged: 0, unstaged: 0, untracked: 1 });
  assert.equal(git(cwd, "rev-parse", "HEAD"), tip);
});

test("history endpoint is an explicit authenticated human read", async () => {
  const cwd = repo();
  const tip = commit(cwd, "file", "history\n", "Tip");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: 'printf %s "$APPLE_PI_TOKEN" > token' }), say("Ready")],
  });
  const host = await startHost(tempDir("apple-pi-history-host-"), cwd, faux);
  const server = await serve(host, 0, () => {});
  try {
    const url = `${server.url}api/workspace/history?root=${encodeURIComponent(cwd)}`;
    const headers = { authorization: `Bearer ${await humanToken(server)}` };
    assert.equal((await fetch(url)).status, 401);
    await send(host, "Mira", "start");
    await settled(host);
    const agentAuth = { authorization: `Bearer ${readFileSync(join(cwd, "token"), "utf8")}` };
    assert.equal((await fetch(url, { headers: agentAuth })).status, 403);
    const response = await fetch(`${url}&ref=HEAD`, { headers });
    assert.equal(response.status, 200);
    const history: WorkspaceHistory = await response.json();
    assert.equal(history.head, tip);
    assert.equal(history.scope, tip);
    assert.equal((await fetch(`${url}&ref=--all`, { headers })).status, 400);
  } finally {
    await server.close();
    await host.stop();
  }
});
