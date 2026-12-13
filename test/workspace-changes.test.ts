import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { captureWorkspacePatch, listWorkspaceChanges } from "../src/workspace-changes.ts";
import type { WorkspacePatch } from "../src/core/workspace-changes.ts";
import { humanToken, launchBrowser, openTask, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
function repo() {
  const cwd = tempDir("apple-pi-git-");
  const shared = tempDir("apple-pi-shared-");
  git(cwd, "init", "--quiet");
  git(cwd, "config", "user.email", "test@example.test");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "commit.gpgsign", "false");
  writeFileSync(join(cwd, "two sides.txt"), "committed\n");
  writeFileSync(join(cwd, ".gitignore"), "ignored.txt\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "-m", "base");
  writeFileSync(join(cwd, "two sides.txt"), "staged\n");
  git(cwd, "add", "two sides.txt");
  writeFileSync(join(cwd, "two sides.txt"), "working\n");
  writeFileSync(join(cwd, "new [file].txt"), "untracked\n");
  writeFileSync(join(cwd, "ignored.txt"), "ignored\n");
  return { cwd, shared };
}

function exact(patch: WorkspacePatch) {
  assert.equal(readFileSync(patch.path, "utf8"), patch.text);
  assert.equal(patch.revision, `sha256:${createHash("sha256").update(patch.text).digest("hex")}`);
}

test("workspace changes distinguish HEAD/index, index/worktree and untracked literal paths; snapshots retain exact bytes after the worktree moves", async () => {
  const { cwd, shared } = repo();
  const before = git(cwd, "status", "--porcelain");
  const index = readFileSync(join(cwd, ".git/index"));
  const staged = await listWorkspaceChanges(cwd, "staged");
  assert.deepEqual(staged.files, [{ path: "two sides.txt", status: "M" }]);
  assert.equal(staged.truncated, false);
  assert.deepEqual((await listWorkspaceChanges(cwd, "unstaged")).files, staged.files);
  assert.deepEqual((await listWorkspaceChanges(cwd, "untracked")).files, [{ path: "new [file].txt", status: "?" }]);
  const fromHead = await captureWorkspacePatch(cwd, shared, "staged", "two sides.txt");
  const fromIndex = await captureWorkspacePatch(cwd, shared, "unstaged", "two sides.txt");
  const newFile = await captureWorkspacePatch(cwd, shared, "untracked", "new [file].txt");
  assert.match(fromHead.text, /-committed\n\+staged/);
  assert.match(fromIndex.text, /-staged\n\+working/);
  assert.match(newFile.text, /\+untracked/);
  for (const patch of [fromHead, fromIndex, newFile]) exact(patch);
  assert.notEqual(fromHead.path, fromIndex.path);
  assert.equal((await captureWorkspacePatch(cwd, shared, "unstaged", "two sides.txt")).path, fromIndex.path);
  assert.deepEqual(readFileSync(join(cwd, ".git/index")), index, "inspection never updates the index");
  assert.equal(git(cwd, "status", "--porcelain"), before);
  writeFileSync(join(cwd, "two sides.txt"), "later\n");
  const later = await captureWorkspacePatch(cwd, shared, "unstaged", "two sides.txt");
  assert.notEqual(later.path, fromIndex.path);
  assert.match(later.text, /\+later/);
  exact(fromIndex);
});

test("explicit revision comparisons pin the two resolved commits; moving HEAD cannot alter a selected patch", async () => {
  const { cwd, shared } = repo();
  const base = git(cwd, "rev-parse", "HEAD").trim();
  git(cwd, "commit", "--quiet", "-m", "second");
  const target = git(cwd, "rev-parse", "HEAD").trim();
  const listed = await listWorkspaceChanges(cwd, "revisions", { base: "HEAD~1", target: "HEAD" });
  assert.deepEqual(listed.revisions, { base, target });
  assert.deepEqual(listed.files, [{ path: "two sides.txt", status: "M" }]);
  git(cwd, "add", "two sides.txt");
  git(cwd, "commit", "--quiet", "-m", "third");
  const pinned = await captureWorkspacePatch(cwd, shared, "revisions", "two sides.txt", listed.revisions);
  exact(pinned);
  assert.match(pinned.text, /-committed\n\+staged/);
  assert.ok(pinned.text.includes(`From commit: ${base}\nTo commit: ${target}`));
  assert.doesNotMatch(pinned.text, /\+working/);
  await assert.rejects(
    captureWorkspacePatch(cwd, shared, "revisions", "two sides.txt", { base: "HEAD~1", target: "HEAD" }),
    /resolved commit OIDs/,
  );
  await assert.rejects(listWorkspaceChanges(cwd, "revisions", { base: "--help", target: "HEAD" }), /Git read failed/);
});

test("bounded Git reads report binary, unsupported and over-limit paths without pretending to show a text diff", async () => {
  const { cwd, shared } = repo();
  writeFileSync(join(cwd, "binary.bin"), Buffer.from([0, 1, 2, 255]));
  assert.match((await captureWorkspacePatch(cwd, shared, "untracked", "binary.bin")).text, /Binary files.*differ/);
  writeFileSync(join(cwd, "huge.txt"), "x".repeat(270000));
  await assert.rejects(captureWorkspacePatch(cwd, shared, "untracked", "huge.txt"), /size limit/);
  writeFileSync(join(cwd, "long.txt"), "x".repeat(5000));
  await assert.rejects(captureWorkspacePatch(cwd, shared, "untracked", "long.txt"), /line-length limit/);
  symlinkSync(join(cwd, "ignored.txt"), join(cwd, "new-link"));
  await assert.rejects(captureWorkspacePatch(cwd, shared, "untracked", "new-link"), /regular, in-repository/);
  await assert.rejects(captureWorkspacePatch(cwd, shared, "untracked", "../outside"), /repository-relative/);
  await assert.rejects(captureWorkspacePatch(cwd, shared, "untracked", "ignored.txt"), /no longer changed/);
  await assert.rejects(listWorkspaceChanges(shared, "unstaged"), /Git read failed/);
  const dir = join(cwd, "many");
  mkdirSync(dir);
  for (let i = 0; i < 1001; i++) writeFileSync(join(dir, `${i}`), "");
  const list = await listWorkspaceChanges(cwd, "untracked");
  assert.equal(list.truncated, true);
  assert.equal(list.files.length, 1000);
});

test("workspace changes HTTP routes restrict reads to the human and serve retained patch evidence through the existing file endpoint", async () => {
  const { cwd } = repo();
  const host = await startHost(tempDir("apple-pi-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const headers = { authorization: `Bearer ${await humanToken(server)}` };
  const url = `${server.url}api/workspace/changes`;
  assert.equal((await fetch(`${url}?source=unstaged`)).status, 401);
  assert.equal((await fetch(`${url}?root=${encodeURIComponent(cwd)}&source=other`, { headers })).status, 400);
  const response = await fetch(
    `${url}/patch?${new URLSearchParams({ root: cwd, source: "unstaged", file: "two sides.txt" })}`,
    {
      method: "POST",
      headers,
    },
  );
  assert.equal(response.status, 200);
  const patch: WorkspacePatch = await response.json();
  const file = await fetch(`${server.url}api/file?${new URLSearchParams({ path: patch.path })}`, { headers });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("x-revision"), patch.revision);
  assert.equal(await file.text(), patch.text);
});

test("the workspace inspector reviews a captured patch and attaches its exact line reference without sending or staging", async () => {
  const { cwd } = repo();
  const host = await startHost(tempDir("apple-pi-state-"), cwd, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Review the changes" });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 1000 } });
  await page.goto(server.launch());
  await openTask(page, "Review the changes");
  await page.goto(`${server.url}task/1?panel=changes%3A&tab=changes%3A`);
  const pane = page.frameLocator("iframe.workspace-pane");
  const inspector = pane.getByRole("region", { name: "Workspace Git changes" });
  await inspector
    .getByRole("tree", { name: "Unstaged paths" })
    .getByRole("treeitem", { name: /two sides.txt/ })
    .click();
  const diff = inspector.getByRole("figure");
  await diff.getByText("working", { exact: true }).waitFor();
  await diff.getByRole("button", { name: "new line 1" }).click();
  await diff.getByRole("button", { name: /^Comment/ }).click();
  await diff.getByRole("textbox", { name: /Your comment on/ }).fill("Consider keeping the old value.");
  await diff.getByRole("button", { name: /^Save/ }).click();
  await inspector.getByRole("button", { name: "Draft change review" }).click();
  const ref = await pane.locator(".composer .refs-row .ref").first().getAttribute("data-ref");
  const place = /^file:(.*\/workspace-diffs\/[a-f0-9]{64}\.patch)@(sha256:[a-f0-9]{64})#L(\d+)-L(\d+)$/.exec(ref ?? "");
  assert.ok(place);
  const captured = readFileSync(place[1]!, "utf8");
  assert.equal(`sha256:${createHash("sha256").update(captured).digest("hex")}`, place[2]);
  assert.deepEqual(captured.split("\n").slice(Number(place[3]) - 1, Number(place[4])), ["+working"]);
  assert.equal(host.store.taskMessages(1).length, 0, "a review draft has not sent anything");
  assert.ok((await pane.locator(".composer textarea").inputValue()).includes("Consider keeping the old value."));
  assert.equal(await page.locator(".composer textarea").inputValue(), "", "the task draft remains separate");
  await inspector.getByRole("button", { name: "Back to History and files" }).click();
  await inspector
    .getByRole("tree", { name: "Staged paths", exact: true })
    .getByRole("treeitem", { name: /two sides.txt/ })
    .click();
  await diff.getByText("staged", { exact: true }).waitFor();
  assert.equal(await diff.getByText("working", { exact: true }).count(), 0);
  assert.equal(git(cwd, "diff", "--cached", "--", "two sides.txt").includes("+staged"), true);
  git(cwd, "commit", "--quiet", "-m", "second");
  const base = git(cwd, "rev-parse", "HEAD~1").trim();
  const target = git(cwd, "rev-parse", "HEAD").trim();
  await inspector.getByRole("button", { name: "Compare…", exact: true }).click();
  await inspector.getByRole("button", { name: "Compare revisions" }).click();
  await inspector.getByText(base, { exact: true }).waitFor();
  await inspector.getByText(target, { exact: true }).waitFor();
  await inspector
    .getByRole("tree", { name: "Changed file tree" })
    .getByRole("treeitem", { name: /two sides.txt/ })
    .click();
  await diff.getByText("committed", { exact: true }).waitFor();
  await diff.getByText("staged", { exact: true }).waitFor();
});

test("workspace change browsing filters paths, steps through diffs, and refreshes the selected snapshot", async () => {
  const { cwd } = repo();
  mkdirSync(join(cwd, "notes"));
  writeFileSync(join(cwd, "notes/first.txt"), "first note\n");
  writeFileSync(join(cwd, "notes/second.txt"), "second note\n");
  const host = await startHost(tempDir("apple-pi-state-"), cwd, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Browse changes" });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 2000, height: 1000 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).waitFor();
  await page.goto(`${server.url}task/1?panel=changes%3A&tab=changes%3A`);
  // Switch from the default equal split to the compact width before exercising narrow layout.
  await page.getByRole("button", { name: "Even split" }).click();
  const inspector = page.frameLocator("iframe.workspace-pane").getByRole("region", { name: "Workspace Git changes" });
  const filter = inspector.getByRole("searchbox", { name: "Filter working tree paths" });
  await filter.fill("NOTES/");
  const files = inspector.getByRole("tree", { name: "Untracked paths" });
  const first = files.getByRole("treeitem", { name: /notes\/first.txt/ });
  await first.waitFor();
  assert.equal(await files.getByRole("treeitem", { name: /^Untracked:/ }).count(), 2);
  await first.click();
  const diff = inspector.getByRole("figure");
  await diff.getByText("first note", { exact: true }).waitFor();
  assert.equal(await files.isVisible(), false, "narrow panes collapse the picker to reveal the diff");
  assert.ok(await inspector.getByRole("button", { name: "Previous changed file" }).isDisabled());
  await inspector.getByRole("button", { name: "Next changed file" }).click();
  await diff.getByText("second note", { exact: true }).waitFor();
  assert.ok(await inspector.getByRole("button", { name: "Next changed file" }).isDisabled());
  writeFileSync(join(cwd, "notes/second.txt"), "updated note\n");
  await inspector.getByRole("button", { name: "Refresh changes" }).click();
  await diff.getByText("updated note", { exact: true }).waitFor();
  await inspector.getByRole("heading", { name: "notes/second.txt", exact: true }).waitFor();
  await page.getByRole("button", { name: "Even split" }).click();
  await filter.waitFor();
  assert.equal(await filter.inputValue(), "NOTES/");
  assert.equal(await files.getByRole("treeitem", { name: /notes\/second.txt/ }).getAttribute("aria-selected"), "true");
  await inspector.getByRole("button", { name: "Refresh changes" }).click();
  await filter.waitFor();
  assert.equal(await filter.inputValue(), "NOTES/", "refresh preserves an open file picker");
  await diff.getByText("updated note", { exact: true }).waitFor();
  await filter.fill("nothing matches");
  await inspector.getByText("No matching paths.").first().waitFor();
  assert.equal(
    await diff.getByText("updated note", { exact: true }).count(),
    1,
    "filtering never silently changes the inspected patch",
  );
});

test("the dedicated Git workspace connects refs and commit history to pinned diffs, with expandable review and working-tree browsing", async () => {
  const { cwd } = repo();
  const base = git(cwd, "rev-parse", "HEAD").trim();
  git(cwd, "branch", "base-branch");
  git(cwd, "tag", "v1");
  mkdirSync(join(cwd, "notes"));
  writeFileSync(join(cwd, "notes/committed.txt"), "committed note\n");
  git(cwd, "add", "notes/committed.txt");
  git(cwd, "commit", "--quiet", "-m", "second commit");
  writeFileSync(join(cwd, "notes/third.txt"), "third note\n");
  const before = git(cwd, "status", "--porcelain");
  const host = await startHost(tempDir("apple-pi-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 1000 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  const workspace = page.getByRole("region", { name: "Workspace Git changes" });
  const history = workspace.getByRole("listbox", { name: "Commit history" });
  await history.getByRole("option", { name: /second commit/ }).waitFor();
  const refs = workspace.getByRole("tree", { name: "Branches and tags" });
  await refs.getByRole("treeitem", { name: /base-branch/ }).click();
  assert.equal(await history.locator(`[data-commit="${base}"]`).getAttribute("aria-selected"), "true");
  await workspace.getByText("Initial commit", { exact: true }).waitFor();
  const files = workspace.getByRole("tree", { name: "Changed file tree" });
  await files.getByRole("treeitem", { name: /two sides.txt/ }).click();
  const diff = workspace.getByRole("figure");
  await diff.getByText("committed", { exact: true }).waitFor();
  assert.equal(await diff.getByText("staged", { exact: true }).count(), 0);
  assert.equal(await history.isVisible(), false, "selecting a file gives the diff the full central height immediately");
  assert.equal(await files.isVisible(), true, "other files stay reachable in review mode");
  await workspace.getByRole("button", { name: "Expand diff" }).click();
  assert.equal(await files.isVisible(), false);
  await diff.getByRole("radio", { name: "Split" }).click();
  await workspace.getByRole("button", { name: "Show files" }).click();
  assert.equal(await files.isVisible(), true);
  await workspace.getByRole("button", { name: /History/ }).click();
  assert.equal(await history.isVisible(), true);
  await history.getByRole("option", { name: /second commit/ }).click();
  const folder = files.getByRole("treeitem", { name: "notes/", exact: true });
  const note = files.getByRole("treeitem", { name: /committed.txt/ });
  await note.waitFor();
  assert.equal(await folder.getAttribute("aria-expanded"), "true");
  assert.equal(await note.getAttribute("aria-level"), "2");
  await folder.locator(".tree-chevron").click();
  assert.equal(await note.count(), 0);
  const filter = workspace.getByRole("searchbox", { name: "Filter changed paths" });
  await filter.fill("committed.txt");
  await note.waitFor();
  await filter.fill("");
  await files.getByRole("treeitem", { name: /two sides.txt/ }).click();
  await diff.getByText("staged", { exact: true }).waitFor();
  await workspace.getByRole("button", { name: "Compare…", exact: true }).click();
  await workspace.getByRole("button", { name: "Compare revisions", exact: true }).click();
  await note.click();
  await diff.getByText("committed note", { exact: true }).waitFor();
  await workspace.getByRole("button", { name: "Working tree", exact: true }).click();
  const untracked = workspace.getByRole("tree", { name: "Untracked paths" });
  await untracked.getByRole("treeitem", { name: /Untracked: notes\/third.txt/ }).click();
  await diff.getByText("third note", { exact: true }).waitFor();
  writeFileSync(join(cwd, "notes/third.txt"), "fresh note\n");
  await workspace.getByRole("button", { name: "Refresh changes" }).click();
  await diff.getByText("fresh note", { exact: true }).waitFor();
  await workspace.getByRole("button", { name: /History/ }).click();
  await page.setViewportSize({ width: 480, height: 900 });
  await untracked.getByRole("treeitem", { name: /Untracked: new \[file\].txt/ }).click();
  await diff.getByText("untracked", { exact: true }).waitFor();
  await workspace.getByRole("button", { name: /History/ }).waitFor();
  assert.equal(await history.isVisible(), false);
  assert.equal(git(cwd, "status", "--porcelain"), before);
});

test("a merge in the Git workspace can be compared against either parent", async () => {
  const { cwd } = repo();
  const branch = git(cwd, "branch", "--show-current").trim();
  const base = git(cwd, "rev-parse", "HEAD").trim();
  git(cwd, "commit", "--quiet", "-m", "main change");
  writeFileSync(join(cwd, "two sides.txt"), "staged\n");
  git(cwd, "checkout", "-q", "-b", "feature", base);
  writeFileSync(join(cwd, "feature.txt"), "feature\n");
  git(cwd, "add", "feature.txt");
  git(cwd, "commit", "--quiet", "-m", "feature change");
  const feature = git(cwd, "rev-parse", "HEAD").trim();
  git(cwd, "checkout", "-q", branch);
  git(cwd, "merge", "--no-ff", "--quiet", "-m", "merge feature", "feature");
  const host = await startHost(tempDir("apple-pi-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 1000 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  const workspace = page.getByRole("region", { name: "Workspace Git changes" });
  await workspace.getByRole("option", { name: /merge feature/ }).click();
  const files = workspace.getByRole("tree", { name: "Changed file tree" });
  await files.getByRole("treeitem", { name: /feature.txt/ }).click();
  const diff = workspace.getByRole("figure");
  await diff.getByText("feature", { exact: true }).waitFor();
  await workspace.getByRole("button", { name: feature.slice(0, 8), exact: true }).click();
  await files.getByRole("treeitem", { name: /two sides.txt/ }).click();
  await diff.getByText("staged", { exact: true }).waitFor();
  await diff.getByText("committed", { exact: true }).waitFor();
  assert.equal(await files.getByRole("treeitem", { name: /feature.txt/ }).count(), 0);
  assert.equal(
    await workspace.getByRole("button", { name: feature.slice(0, 8), exact: true }).getAttribute("aria-pressed"),
    "true",
  );
});

test("narrow Git review devotes the entire workbench body to a long patch, with filtered navigation and usable scrolling", async () => {
  const { cwd } = repo();
  mkdirSync(join(cwd, "notes"));
  writeFileSync(join(cwd, "notes/first.txt"), Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
  writeFileSync(join(cwd, "notes/second.txt"), "another note\n");
  const host = await startHost(tempDir("apple-pi-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 900 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  await page.setViewportSize({ width: 480, height: 900 });
  const workspace = page.getByRole("region", { name: "Workspace Git changes" });
  const filter = workspace.getByRole("searchbox", { name: "Filter working tree paths" });
  await filter.fill("notes/");
  await workspace.getByRole("treeitem", { name: "Untracked: notes/first.txt", exact: true }).click();
  const diff = workspace.getByRole("figure", { name: "Changes in notes/first.txt" });
  const header = workspace.locator(".git-diff-title");
  const heading = header.getByRole("heading", { name: "notes/first.txt", exact: true });
  const back = header.getByRole("button", { name: "Back to History and files" });
  assert.equal(await heading.textContent(), "first.txt", "lead with the filename while retaining the full path");
  assert.equal(await heading.getAttribute("title"), "notes/first.txt");
  await back.getByText("Files", { exact: true }).waitFor();
  await workspace.locator(".git-back-history:focus").waitFor();
  const scroll = diff.locator(".d-captured-scroll");
  await scroll.waitFor();
  const pane = await workspace.locator(".git-diff-pane").boundingBox();
  const body = await workspace.locator(".git-workspace-body").boundingBox();
  assert.ok(pane && body);
  assert.ok(Math.abs(pane.height - body.height) < 2 && Math.abs(pane.width - body.width) < 2);
  assert.ok(pane.y >= 0 && pane.y + pane.height <= 900);
  const geometry = await scroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return { top: el.scrollTop, max: el.scrollHeight - el.clientHeight, height: el.clientHeight };
  });
  assert.ok(geometry.max > 0 && geometry.height > 100 && Math.abs(geometry.top - geometry.max) < 2);
  assert.ok(await workspace.getByRole("button", { name: "Previous changed file" }).isDisabled());
  await workspace.getByRole("button", { name: "Next changed file" }).click();
  await workspace.getByRole("figure", { name: "Changes in notes/second.txt" }).waitFor();
  assert.ok(await workspace.getByRole("button", { name: "Next changed file" }).isDisabled());
  await back.press("Enter");
  const visibleTree = workspace.getByRole("tree", { name: "Untracked paths" });
  await visibleTree.and(workspace.locator(":focus")).waitFor();
  assert.equal(await filter.inputValue(), "notes/");
  assert.equal(await workspace.getByRole("treeitem", { name: "Untracked: new [file].txt", exact: true }).count(), 0);

  const panes = workspace.getByRole("group", { name: "Git panes" });
  const references = workspace.getByRole("navigation", { name: "Git references" });
  const history = workspace.getByRole("listbox", { name: "Commit history" });
  await panes.getByRole("button", { name: "References" }).click();
  await references.waitFor();
  assert.equal(await filter.isVisible(), false);
  assert.equal(await history.isVisible(), false);
  await panes.getByRole("button", { name: "History" }).click();
  await history.waitFor();
  assert.equal(await references.isVisible(), false);
  await panes.getByRole("button", { name: "Details" }).click();
  await filter.waitFor();
  assert.equal(await filter.inputValue(), "notes/", "switching panes retains the working-tree filter");
  await panes.getByRole("button", { name: "History" }).click();
  await history.getByRole("option", { name: /base/ }).press("Enter");
  await workspace.getByRole("tree", { name: "Changed file tree" }).waitFor();
  assert.equal(await history.isVisible(), false, "choosing a commit opens its details on a narrow workbench");
  assert.equal(await panes.getByRole("button", { name: "Details" }).getAttribute("aria-pressed"), "true");
});
