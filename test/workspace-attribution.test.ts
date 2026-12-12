import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { WorkspaceAttribution } from "../src/core/workspace-attribution.ts";
import { workspaceAttribution } from "../src/workspace-attribution.ts";
import { captureWorkspacePatch } from "../src/workspace-changes.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const sha = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
function repo() {
  const cwd = realpathSync(tempDir("apple-pi-attribution-"));
  git(cwd, "init", "--quiet");
  git(cwd, "config", "user.email", "human@example.test");
  git(cwd, "config", "user.name", "Human Git User");
  git(cwd, "config", "commit.gpgsign", "false");
  writeFileSync(join(cwd, "src.txt"), "base\ncontext\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "-m", "base");
  return cwd;
}
const params = (revision: string, extra: Record<string, string> = {}) => new URLSearchParams({ revision, ...extra });

function evidenceOf(result: WorkspaceAttribution, name: string) {
  return result.candidates.find((candidate) => candidate.agentName === name)!.evidence[0]!;
}
function assertRecommended(
  result: WorkspaceAttribution,
  name: string,
  kind: "evidence" | "fallback",
  ambiguous = false,
) {
  assert.ok(result.recommended);
  assert.equal(result.recommended.agentName, name);
  assert.equal(result.recommended.kind, kind);
  assert.equal(result.recommended.ambiguous, ambiguous);
  assert.ok(result.recommended.entry, "pins a committed context cut");
}
test("working-tree attribution reports recorded context separately from possible edits and exact revision links", async () => {
  const cwd = repo();
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: `printf 'changed\\ncontext\\n' > src.txt` }), say("Modified file")],
    Kit: [call("bash", { command: "cat src.txt" }), say("Read file")],
    Robin: [call("bash", { command: "printf %s src.txt.bak" }), say("Unrelated")],
  });
  const host = await startHost(tempDir("apple-pi-state-"), cwd, faux);
  await send(host, "Mira", "Make a change");
  await settled(host);
  await host.call(null, "start", { name: "Kit", message: "Inspect" });
  await settled(host);
  await host.call(null, "start", { name: "Robin", message: "Inspect backup" });
  await settled(host);
  const patch = await captureWorkspacePatch(cwd, host.sharedRoot, "unstaged", "src.txt");
  const inspect = () =>
    workspaceAttribution(host, host.cwd, params(patch.revision, { side: "new", from: "1", to: "1" }));
  let result = await inspect();
  assert.equal(result.scope, "file");
  assert.deepEqual(result.gitAuthors, []);
  assert.deepEqual(
    result.candidates.map((a) => [a.agentName, a.evidence[0]!.kind]),
    [
      ["Mira", "write-command"],
      ["Kit", "path-command"],
    ],
  );
  for (const candidate of result.candidates) {
    const ref = candidate.evidence[0]!.ref;
    assert.match(ref, /^entry:/);
    assert.ok(host.entries(candidate.agentId).some((row) => row.entry.id === ref.split("/")[1]));
    assert.equal(candidate.entry, undefined);
  }
  assertRecommended(result, "Mira", "evidence");
  assert.ok(host.entries(result.recommended!.agentId).some((row) => row.entry.id === result.recommended!.entry));
  // An agent can attest a revision without being its author: exact revision evidence, not exact authorship.
  await host.call("Kit", "link", {
    from: "trajectory:Kit",
    relation: "read",
    to: `file:${join(cwd, "src.txt")}@${sha("changed\ncontext\n")}`,
  });
  result = await inspect();
  assertRecommended(result, "Mira", "evidence");
  assert.equal(evidenceOf(result, "Kit").kind, "revision-link");
  assert.match(evidenceOf(result, "Kit").reason, /read, not written/);
  writeFileSync(join(cwd, "src.txt"), "new bytes\n");
  result = await inspect();
  assertRecommended(result, "Mira", "evidence");
  assert.equal(
    evidenceOf(result, "Kit").kind,
    "revision-link",
    "reconstructed whole-file digest survives current bytes moving",
  );
  await host.call("Kit", "link", {
    from: "trajectory:Kit",
    relation: "cites",
    to: `file:${patch.path}@${patch.revision}`,
  });
  result = await inspect();
  assert.equal(evidenceOf(result, "Kit").kind, "revision-link", "retained patch references survive worktree movement");
  const humanClaim = await host.call(null, "link", {
    from: "trajectory:Robin",
    relation: "authored",
    to: `file:${patch.path}@${patch.revision}`,
  });
  result = await inspect();
  const claim = result.candidates.find((candidate) => candidate.agentName === "Robin");
  assert.equal(claim!.evidence[0]!.ref, humanClaim.ref);
  assert.match(claim!.evidence[0]!.reason, /authorship assertion, not a verified write/);
  assertRecommended(result, "Robin", "evidence");
  await host.call(null, "link", {
    from: "trajectory:Kit",
    relation: "authored",
    to: `file:${patch.path}@${patch.revision}`,
  });
  const tied = await inspect();
  assertRecommended(tied, "Kit", "evidence", true);
  assert.match(tied.recommended!.reason, /Several agents share/);
  assert.deepEqual((await inspect()).recommended, tied.recommended);
  await assert.rejects(workspaceAttribution(host, host.cwd, params("sha256:abc")), /exact retained patch/);
  writeFileSync(patch.path, patch.text + "tamper");
  await assert.rejects(inspect(), /does not match its bytes/);
});

test("pinned Git blame matches retained line contents and separates Git authors from agent identities", async () => {
  const cwd = repo();
  const host = await startHost(tempDir("apple-pi-state-"), cwd, scriptedProvider({}).faux);
  const base = git(cwd, "rev-parse", "HEAD");
  writeFileSync(join(cwd, "src.txt"), "changed\ncontext\n");
  git(cwd, "add", "src.txt");
  git(cwd, "commit", "--quiet", "--author=Other Author <other@example.test>", "-m", "change");
  const target = git(cwd, "rev-parse", "HEAD");
  const patch = await captureWorkspacePatch(cwd, host.sharedRoot, "revisions", "src.txt", { base, target });
  writeFileSync(join(cwd, "src.txt"), "different\n");
  const result = await workspaceAttribution(
    host,
    host.cwd,
    params(patch.revision, { side: "new", from: "1", to: "2" }),
  );
  assert.equal(result.scope, "lines", JSON.stringify(result));
  assert.deepEqual(
    result.gitAuthors.map(({ commit, name, lines }) => ({ commit, name, lines })),
    [
      { commit: target, name: "Other Author", lines: [{ from: 1, to: 1 }] },
      { commit: base, name: "Human Git User", lines: [{ from: 2, to: 2 }] },
    ],
  );
  assert.equal(result.status, "no-match");
  assert.deepEqual(result.candidates, []);
  assert.equal(result.recommended, null);
  const fallback = await workspaceAttribution(
    host,
    host.cwd,
    params(patch.revision, { side: "new", from: "3", to: "3" }),
  );
  assert.equal(fallback.scope, "file");
  assert.deepEqual(
    fallback.gitAuthors.map((a) => a.commit),
    [target],
  );
  assert.equal(fallback.gitAuthors[0]?.lines, undefined);
});

test("attribution HTTP route is human-only and returns explicit no-match", async () => {
  const cwd = repo();
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: 'printf %s "$APPLE_PI_TOKEN" > token' }), say("Ready")],
  });
  const host = await startHost(tempDir("apple-pi-state-"), cwd, faux);
  const server = await serve(host, 0, () => {});
  writeFileSync(join(cwd, "src.txt"), "different\n");
  const patch = await captureWorkspacePatch(cwd, host.sharedRoot, "unstaged", "src.txt");
  const url = `${server.url}api/workspace/changes/attribution?root=${encodeURIComponent(cwd)}&${params(patch.revision)}`;
  assert.equal((await fetch(url)).status, 401);
  await send(host, "Mira", "Start");
  await settled(host);
  const read = (token: string) => fetch(url, { headers: { authorization: `Bearer ${token}` } });
  assert.equal((await read(readFileSync(join(cwd, "token"), "utf8"))).status, 403);
  const response = await read(await humanToken(server));
  assert.equal(response.status, 200);
  const result = (await response.json()) as WorkspaceAttribution;
  assert.equal(result.revision, patch.revision);
  assert.equal(result.status, "no-match");
  assert.deepEqual(result.candidates, []);
  assertRecommended(result, "Mira", "fallback");
  assert.match(result.recommended!.reason, /contextual fallback, not an author match/);
});

test("no-match recommendation favors related directory context over newer unrelated activity", async () => {
  const cwd = repo();
  mkdirSync(join(cwd, "feature"));
  writeFileSync(join(cwd, "feature", "main.txt"), "change\n");
  writeFileSync(join(cwd, "feature", "related.txt"), "related context\n");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "cat feature/related.txt" }), say("I know the feature")],
    Kit: [call("bash", { command: "cat src.txt" }), say("I know the other area")],
    Robin: [say("Outside workspace")],
  });
  const host = await startHost(tempDir("apple-pi-state-"), cwd, faux);
  await send(host, "Mira", "Inspect related file");
  await settled(host);
  await host.call(null, "start", { name: "Kit", message: "Inspect unrelated file" });
  await settled(host);
  await host.call(null, "start", { name: "Robin", cwd: tempDir("other-workspace-"), message: "Inspect elsewhere" });
  await settled(host);
  const patch = await captureWorkspacePatch(cwd, host.sharedRoot, "untracked", "feature/main.txt");
  const result = await workspaceAttribution(host, host.cwd, params(patch.revision));
  assert.equal(result.status, "no-match");
  assert.deepEqual(result.candidates, []);
  assertRecommended(result, "Mira", "fallback");
  assert.match(result.recommended!.reason, /directory/);
});

test("generated side-thread names cannot become authorship candidates or contextual fallbacks", async () => {
  const cwd = repo();
  const host = await startHost(
    tempDir("apple-pi-state-"),
    cwd,
    scriptedProvider({ Mira: [say("Original context")] }).faux,
  );
  await send(host, "Mira", "Read the workspace");
  await settled(host);
  const original = host.store.trajectory("Mira")!;
  const assistant = host
    .entries(original.id)
    .findLast((row) => row.entry.type === "message" && row.entry.message.role === "assistant")!.entry;
  const id = randomUUID();
  const sideName = `Side-${id}`;
  // Seed the same persisted identity/assistant record that a generated fork produces, without invoking the fork runner.
  host.store.addTrajectory(
    { id, name: sideName, cwd, started_by: null },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  host.store.addEntry(id, 0, {
    ...assistant,
    id: "side-record",
    parentId: null,
    timestamp: new Date(Date.now() + 1000).toISOString(),
  });
  writeFileSync(join(cwd, "src.txt"), "changed\n");
  const patch = await captureWorkspacePatch(cwd, host.sharedRoot, "unstaged", "src.txt");
  const inspect = () => workspaceAttribution(host, host.cwd, params(patch.revision));
  assertRecommended(await inspect(), "Mira", "fallback");
  await host.call(null, "link", {
    from: `trajectory:${id}`,
    relation: "authored",
    to: `file:${patch.path}@${patch.revision}`,
  });
  const withSideClaim = await inspect();
  assert.deepEqual(withSideClaim.candidates, []);
  assertRecommended(withSideClaim, "Mira", "fallback");
  host.store.retire([id]);
  const retired = await inspect();
  assert.deepEqual(retired.candidates, []);
  assertRecommended(retired, "Mira", "fallback");
  // Similar human-chosen names are not the reserved generated UUID form.
  const ordinary = randomUUID();
  host.store.addTrajectory(
    { id: ordinary, name: "Side-not-a-fork", cwd, started_by: null },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  await host.call(null, "link", {
    from: `trajectory:${ordinary}`,
    relation: "authored",
    to: `file:${patch.path}@${patch.revision}`,
  });
  assert.equal((await inspect()).recommended?.agentName, "Side-not-a-fork");
});
