// node --test test/workspace-git-sync.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { workspaceHistory } from "../src/workspace-changes.ts";
import { mutateWorkspaceGit } from "../src/workspace-git-mutations.ts";

const remote = "team";
const branch = "release/main";
const upstream = { remote, branch };
const fetch = { action: "fetch", remote };
const pull = { action: "pull", ...upstream };
const push = { action: "push", ...upstream };
const publish = { action: "publish", remote };
const track = { action: "track", ...upstream };

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "workspace-git-sync-"));
  // Keep real Git (including the backend's subprocesses) away from user config,
  // URL rewrites, credentials, signing, and global hooks. All remotes are local.
  const env = process.env;
  process.env = { ...env, HOME: dir, XDG_CONFIG_HOME: dir };
  t.after(() => {
    process.env = env;
    rmSync(dir, { recursive: true, force: true });
  });
  const isolated = { HOME: dir, XDG_CONFIG_HOME: dir, PATH: env.PATH, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" };
  const at =
    (cwd: string) =>
    (...args: string[]) =>
      execFileSync("git", args, { cwd, env: isolated, encoding: "utf8", stdio: "pipe" }).trim();
  const git = at(dir);
  writeFileSync(
    join(dir, ".gitconfig"),
    `[user]
    name = Test
    email = test@example.invalid
[protocol]
    allow = never
[protocol "file"]
    allow = always
`,
  );
  const bare = join(dir, "team.git");
  const root = join(dir, "work");
  git("init", "--bare", "-b", branch, bare);
  git("init", "-b", branch, root);
  const local = at(root);
  local("remote", "add", remote, bare);
  local("commit", "--allow-empty", "-m", "base");
  async function read() {
    const { mutationState: expected, sync } = await workspaceHistory(root);
    assert.ok(expected && sync);
    assert.ok(sync.token);
    return { expected, ...sync };
  }
  async function act(action: object, state?: Awaited<ReturnType<typeof read>>) {
    const { expected, token } = state ?? (await read());
    return mutateWorkspaceGit(root, { expected, token, ...action });
  }
  function clone() {
    const peer = join(dir, "peer");
    git("clone", bare, peer);
    return at(peer);
  }
  return { root, local, bare, server: at(bare), read, act, clone };
}

test("publish sets upstream; push sends just the current branch to its configured destination", async (t) => {
  const { local, server, read, act } = fixture(t);
  const initial = await read();
  assert.deepEqual(initial.remotes, [remote]);
  assert.equal(initial.upstream, null);
  await act(publish);
  assert.equal(server("rev-parse", branch), initial.expected.head);
  assert.deepEqual((await read()).upstream, { ...upstream, ahead: 0, behind: 0 });
  local("branch", "-m", "local-name");
  local("commit", "--allow-empty", "-m", "next");
  local("config", "remote.team.push", "HEAD:refs/heads/unrelated");
  local("config", "push.followTags", "true");
  local("tag", "-a", "private", "-m", "local tag");
  assert.deepEqual((await read()).upstream, { ...upstream, ahead: 1, behind: 0 });
  await act(push);
  assert.equal(
    server("for-each-ref", "--format=%(refname) %(objectname)"),
    `refs/heads/${branch} ${local("rev-parse", "HEAD")}`,
  );
});

test("fetch reports behind without moving HEAD or importing tags; pull fast-forwards a clean checkout", async (t) => {
  const { local, clone, read, act } = fixture(t);
  local("push", "-u", remote, branch);
  const peer = clone();
  peer("commit", "--allow-empty", "-m", "other");
  peer("tag", "peer-tag");
  peer("push", "--tags", "origin", branch);
  const before = await read();
  await act(fetch, before);
  assert.equal(local("tag"), "");
  const fetched = await read();
  assert.deepEqual(fetched.expected, before.expected);
  assert.deepEqual(fetched.upstream, { ...upstream, ahead: 0, behind: 1 });
  await assert.rejects(act(pull, before), /refresh/i);
  const result = await act(pull);
  assert.equal(result.mutationState?.head, peer("rev-parse", "HEAD"));
  assert.equal(local("rev-parse", "HEAD"), peer("rev-parse", "HEAD"));
});

test("only explicit prune removes stale tracking refs; gone upstream is not reported as synchronized", async (t) => {
  const { local, server, read, act } = fixture(t);
  local("push", "-u", remote, branch);
  local("tag", "local-tag");
  local("config", "fetch.prune", "true");
  local("config", "fetch.pruneTags", "true");
  server("update-ref", "-d", `refs/heads/${branch}`);
  await act(fetch);
  assert.deepEqual((await read()).upstream, { ...upstream, ahead: 0, behind: 0 });
  await act({ ...fetch, prune: true });
  assert.deepEqual((await read()).upstream, { ...upstream, ahead: null, behind: null });
  assert.equal(local("tag"), "local-tag");
});

test("track binds an existing remote branch without pushing; publish cannot advance an existing branch", async (t) => {
  const { local, server, read, act } = fixture(t);
  local("push", remote, branch);
  const base = server("rev-parse", branch);
  local("commit", "--allow-empty", "-m", "local only");
  await assert.rejects(act(publish), /push|exist/i);
  assert.equal((await read()).upstream, null);
  await assert.rejects(act({ ...track, branch: "missing" }), /fetch|missing/i);
  await act(track);
  assert.deepEqual((await read()).upstream, { ...upstream, ahead: 1, behind: 0 });
  await assert.rejects(act(track), /upstream/i);
  await assert.rejects(act(publish), /upstream/i);
  assert.equal(server("rev-parse", branch), base);
});

test("pull refuses untracked files and divergence; push never force-updates a divergent remote", async (t) => {
  const { root, local, server, clone, read, act } = fixture(t);
  local("push", "-u", remote, branch);
  const peer = clone();
  peer("commit", "--allow-empty", "-m", "remote only");
  peer("push");
  const file = join(root, "notes");
  writeFileSync(file, "keep");
  await assert.rejects(act(pull), /clean|untracked/i);
  assert.equal(readFileSync(file, "utf8"), "keep");
  rmSync(file);
  local("commit", "--allow-empty", "-m", "local only");
  const head = local("rev-parse", "HEAD");
  await assert.rejects(act(pull), /fast-forward/i);
  assert.deepEqual((await read()).upstream, { ...upstream, ahead: 1, behind: 1 });
  await assert.rejects(act(push), /push/i);
  assert.equal(local("rev-parse", "HEAD"), head);
  assert.equal(server("rev-parse", branch), peer("rev-parse", "HEAD"));
});

test("rejects arbitrary destinations, extra options, stale HEAD and changed remote configuration", async (t) => {
  const { root, local, bare, server, act, read } = fixture(t);
  local("push", "-u", remote, branch);
  const state = await read();
  await assert.rejects(mutateWorkspaceGit(root, { ...fetch, expected: state.expected }), /invalid/i);
  await assert.rejects(act({ ...push, force: true }, state), /invalid/i);
  await assert.rejects(act({ ...fetch, remote: bare }, state), /remote|invalid/i);
  await assert.rejects(act({ ...push, branch: "other" }, state), /upstream/i);
  await assert.rejects(act({ ...pull, branch: "other" }, state), /upstream/i);
  local("commit", "--allow-empty", "-m", "move HEAD");
  await assert.rejects(act(push, state), /refresh/i);
  const updated = await read();
  local("remote", "set-url", remote, `${bare}/`);
  await assert.rejects(act(push, updated), /refresh/i);
  assert.equal(server("rev-parse", branch), state.expected.head);
  assert.equal(server("for-each-ref", "--format=%(refname)"), `refs/heads/${branch}`);
});

test("remote failures keep transport diagnostics and private URLs out of history and errors", async (t) => {
  const { local, bare, read, act } = fixture(t);
  const privatePath = `${bare}/private-missing-repository`;
  local("remote", "set-url", remote, privatePath);
  const state = await read();
  assert.ok(!JSON.stringify(state).includes(privatePath));
  await assert.rejects(act(fetch, state), (error: Error) => {
    assert.doesNotMatch(error.message, /private-missing-repository/);
    return true;
  });
});

test("rejects mirrors, multiple push URLs and fetch mappings outside the tracking namespace", async (t) => {
  const { local, bare, server, act } = fixture(t);
  local("config", "remote.team.mirror", "true");
  await assert.rejects(act(publish), /mirror/i);
  local("config", "--unset", "remote.team.mirror");
  local("config", "--add", "remote.team.pushurl", bare);
  local("config", "--add", "remote.team.pushurl", `${bare}/`);
  await assert.rejects(act(publish), /ambiguous|multiple/i);
  local("config", "--unset-all", "remote.team.pushurl");
  local("config", "remote.team.fetch", "+refs/heads/*:refs/heads/*");
  await assert.rejects(act(fetch), /mapping/i);
  assert.equal(server("for-each-ref"), "");
});

test("a fast-forward pull does not replace an ignored local file with an incoming tracked file", async (t) => {
  const { root, local, clone, act, read } = fixture(t);
  local("push", "-u", remote, branch);
  const peer = clone();
  writeFileSync(join(peer("rev-parse", "--show-toplevel"), "settings"), "upstream");
  peer("add", "settings");
  peer("commit", "-m", "track settings");
  peer("push");
  writeFileSync(join(root, ".git", "info", "exclude"), "/settings\n");
  const file = join(root, "settings");
  writeFileSync(file, "local");
  assert.equal(local("status", "--porcelain"), "");
  const before = await read();
  await assert.rejects(act(pull, before), /ignored|fast-forward/i);
  assert.equal(readFileSync(file, "utf8"), "local");
  assert.deepEqual((await read()).expected, before.expected);
});

test("publish reports partial success without setting upstream if checkout changes during push", async (t) => {
  const { root, local, server, read, act } = fixture(t);
  local("branch", "other");
  writeFileSync(join(root, ".git", "hooks", "pre-push"), "#!/bin/sh\ngit symbolic-ref HEAD refs/heads/other\n", {
    mode: 0o755,
  });
  const before = await read();
  await assert.rejects(act(publish, before), /push succeeded.*upstream/i);
  assert.equal(server("rev-parse", branch), before.expected.head);
  assert.equal(local("branch", "--show-current"), "other");
  assert.equal(local("for-each-ref", "--format=%(upstream)", "refs/heads"), "");
});
