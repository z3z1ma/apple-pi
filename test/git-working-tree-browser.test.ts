import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function workingTreeRepo() {
  const cwd = tempDir("apple-pi-working-tree-");
  git(cwd, "init", "--quiet", "--initial-branch=main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.test");
  git(cwd, "config", "commit.gpgsign", "false");
  writeFileSync(join(cwd, "split.txt"), "original\n");
  writeFileSync(join(cwd, "other.txt"), "original\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "-m", "Initial");
  writeFileSync(join(cwd, "split.txt"), "staged value\n");
  git(cwd, "add", "split.txt");
  writeFileSync(join(cwd, "split.txt"), "working value\n");
  writeFileSync(join(cwd, "other.txt"), "other working value\n");
  writeFileSync(join(cwd, "new [literal].txt"), "new value\n");
  writeFileSync(join(cwd, "batch-first.txt"), "first\n");
  writeFileSync(join(cwd, "batch-second.txt"), "second\n");
  return cwd;
}

test("working tree groups stage exact paths and commit only the reviewed index, retaining a refused commit draft", async () => {
  const cwd = workingTreeRepo();
  const head = git(cwd, "rev-parse", "HEAD");
  const host = await startHost(tempDir("apple-pi-working-tree-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 1000 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  const workspace = page.getByRole("region", { name: "Workspace Git changes" });
  const tree = workspace.getByRole("region", { name: "Working tree", exact: true });
  const staged = tree.getByRole("tree", { name: "Staged paths", exact: true });
  const unstaged = tree.getByRole("tree", { name: "Unstaged paths", exact: true });
  const untracked = tree.getByRole("tree", { name: "Untracked paths", exact: true });
  const editor = tree.getByRole("region", { name: "Commit staged changes" });
  const subject = editor.getByLabel("Commit subject");
  const body = editor.getByLabel("Description (optional)");
  const commit = (count: number) =>
    editor.getByRole("button", { name: `Commit ${count} staged ${count === 1 ? "path" : "paths"}` });

  await staged.getByRole("treeitem", { name: "Modified: split.txt" }).waitFor();
  await unstaged.getByRole("treeitem", { name: "Modified: split.txt" }).waitFor();
  assert.equal(await editor.getByText(/All staged paths|Hooks and signing apply/).count(), 0);
  const diff = workspace.getByRole("figure");
  await staged.getByRole("treeitem", { name: "Modified: split.txt" }).click();
  await diff.getByText("staged value", { exact: true }).waitFor();
  await unstaged.getByRole("treeitem", { name: "Modified: split.txt" }).click();
  await diff.getByText("working value", { exact: true }).waitFor();
  assert.equal(
    await staged.getByRole("treeitem", { name: "Modified: split.txt" }).getAttribute("aria-selected"),
    "false",
  );
  assert.equal(
    await unstaged.getByRole("treeitem", { name: "Modified: split.txt" }).getAttribute("aria-selected"),
    "true",
  );

  await untracked.getByRole("button", { name: "Stage new [literal].txt" }).press("Enter");
  await staged.getByRole("button", { name: "Unstage new [literal].txt" }).waitFor();
  assert.equal(git(cwd, "show", ":new [literal].txt"), "new value");
  await diff.getByText("working value", { exact: true }).waitFor();
  await staged.getByRole("button", { name: "Unstage new [literal].txt" }).click();
  await untracked.getByRole("button", { name: "Stage new [literal].txt" }).waitFor();
  assert.equal(git(cwd, "diff", "--cached", "--name-only"), "split.txt");
  assert.equal(readFileSync(join(cwd, "new [literal].txt"), "utf8"), "new value\n");

  const filter = tree.getByRole("searchbox", { name: "Filter working tree paths" });
  await filter.fill("batch-");
  await tree.getByRole("button", { name: "Stage 2 matching", exact: true }).click();
  await staged.getByRole("button", { name: "Unstage batch-first.txt" }).waitFor();
  assert.equal(git(cwd, "diff", "--cached", "--name-only"), "batch-first.txt\nbatch-second.txt\nsplit.txt");
  await tree.getByRole("button", { name: "Unstage 2 matching", exact: true }).click();
  await untracked.getByRole("button", { name: "Stage batch-first.txt" }).waitFor();
  assert.equal(git(cwd, "diff", "--cached", "--name-only"), "split.txt");
  await filter.fill("SPLIT");
  assert.equal(await staged.getByRole("treeitem", { name: "Modified: split.txt" }).count(), 1);
  assert.equal(await unstaged.getByRole("treeitem", { name: "Modified: split.txt" }).count(), 1);
  assert.equal(await unstaged.getByRole("button", { name: "Stage other.txt" }).count(), 0);
  await subject.fill("Keep the staged value");
  assert.equal(await body.count(), 0, "the optional description starts collapsed");
  await editor.getByRole("button", { name: "Add description…" }).click();
  await body.fill("Retain unstaged work for later.\nThis is an explicit commit.");
  await editor.getByRole("button", { name: "Hide description" }).click();
  await subject.press("Enter");
  assert.equal(git(cwd, "rev-parse", "HEAD"), head, "subject editing alone cannot commit");
  await until(() => commit(1).isEnabled(), "fresh mutation guard");

  // Another process stages a second path after the browser read; never commit that unexpected content.
  git(cwd, "add", "other.txt");
  await commit(1).click();
  await tree.getByRole("alert").waitFor();
  assert.equal(git(cwd, "rev-parse", "HEAD"), head);
  await until(() => commit(2).isEnabled(), "stale refusal refreshes the index summary");
  assert.equal(await subject.inputValue(), "Keep the staged value");
  await editor.getByRole("button", { name: "Show description (draft)" }).click();
  assert.match(await body.inputValue(), /Retain unstaged work/);
  await filter.clear();
  await staged.getByRole("button", { name: "Unstage other.txt" }).click();
  await until(() => commit(1).isEnabled(), "only reviewed index path remains");
  await commit(1).click();
  await tree.getByText("Commit created.").waitFor();
  assert.equal(git(cwd, "show", "HEAD:split.txt"), "staged value");
  assert.equal(git(cwd, "show", "HEAD:other.txt"), "original");
  assert.equal(
    git(cwd, "log", "-1", "--format=%B"),
    "Keep the staged value\n\nRetain unstaged work for later.\nThis is an explicit commit.",
  );
  assert.equal(readFileSync(join(cwd, "split.txt"), "utf8"), "working value\n");
  assert.equal(git(cwd, "diff", "--cached", "--name-only"), "");
  assert.equal(await subject.inputValue(), "");
  await subject.fill("Another commit");
  assert.equal(await editor.getByRole("button", { name: "Commit staged changes" }).isDisabled(), true);
  assert.equal(await editor.getByText("Stage a path to commit.").count(), 0);
  await subject.clear();
  await editor.getByRole("button", { name: "Add description…" }).click();
  assert.equal(await body.inputValue(), "");
  await unstaged.getByRole("button", { name: "Stage split.txt" }).click();
  await staged.getByRole("button", { name: "Unstage split.txt" }).waitFor();
  assert.equal(git(cwd, "show", ":split.txt"), "working value");
});

test("working tree file groups and commit controls remain reachable in desktop, short, and narrow panes", async () => {
  const cwd = workingTreeRepo();
  for (let i = 0; i < 40; i++) writeFileSync(join(cwd, `long-list-${i}.txt`), `${i}\n`);
  const host = await startHost(tempDir("apple-pi-working-tree-layout-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 1000 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  const tree = page.getByRole("region", { name: "Working tree", exact: true });
  const subject = tree.getByLabel("Commit subject");
  const commit = tree.getByRole("button", { name: "Commit 1 staged path" });
  const untracked = tree.getByRole("button", { name: "Stage new [literal].txt" });
  await subject.fill("Saved draft");
  await until(() => commit.isEnabled(), "index read complete");
  const groups = tree.locator(".git-worktree-groups");
  assert.ok(await groups.evaluate((el) => el.scrollHeight > el.clientHeight), "long file groups scroll separately");
  assert.ok(
    await tree.evaluate((el) => {
      const files = el.querySelector(".git-worktree-groups");
      const editor = el.querySelector(".git-worktree-commit");
      return !!files && !!editor && files.clientHeight > editor.clientHeight;
    }),
    "collapsed commit editor leaves the larger share of height for file groups",
  );
  for (const viewport of [
    { width: 1740, height: 1000 },
    { width: 1200, height: 740 },
    { width: 1280, height: 450 },
    { width: 540, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    await untracked.click({ trial: true });
    await commit.click({ trial: true });
    assert.equal(await subject.inputValue(), "Saved draft");
  }
  await tree.getByRole("button", { name: "Add description…" }).click();
  await tree.getByLabel("Description (optional)").fill("Expanded editor remains usable on a narrow pane.");
  await commit.click({ trial: true });
});

test("working tree folders group exact paths, reveal filtered and navigated files, and preserve staging actions", async () => {
  const cwd = workingTreeRepo();
  const alphaPath = "alpha/deep/a [literal].txt";
  const amberPath = "amber/deep/a [literal].txt";
  const siblingPath = "alpha/deep/z.txt";
  const splitPath = "nested/project/split.txt";
  for (const dir of ["alpha/deep", "amber/deep", "nested/project"]) mkdirSync(join(cwd, dir), { recursive: true });
  writeFileSync(join(cwd, alphaPath), "alpha contents\n");
  writeFileSync(join(cwd, amberPath), "amber contents\n");
  writeFileSync(join(cwd, siblingPath), "sibling contents\n");
  writeFileSync(join(cwd, splitPath), "staged nested contents\n");
  git(cwd, "add", splitPath);
  writeFileSync(join(cwd, splitPath), "working nested contents\n");
  const host = await startHost(tempDir("apple-pi-working-tree-folders-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 1000 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  const workspace = page.getByRole("region", { name: "Workspace Git changes" });
  const tree = workspace.getByRole("region", { name: "Working tree", exact: true });
  const staged = tree.getByRole("tree", { name: "Staged paths", exact: true });
  const unstaged = tree.getByRole("tree", { name: "Unstaged paths", exact: true });
  const untracked = tree.getByRole("tree", { name: "Untracked paths", exact: true });
  const alpha = untracked.getByRole("treeitem", { name: "alpha/", exact: true });
  const amber = untracked.getByRole("treeitem", { name: "amber/", exact: true });
  const alphaDeep = untracked.getByRole("treeitem", { name: "alpha/deep/", exact: true });
  const alphaFile = untracked.getByRole("treeitem", { name: `Untracked: ${alphaPath}`, exact: true });
  const amberFile = untracked.getByRole("treeitem", { name: `Untracked: ${amberPath}`, exact: true });
  const sibling = untracked.getByRole("treeitem", { name: `Untracked: ${siblingPath}`, exact: true });
  const filter = tree.getByRole("searchbox", { name: "Filter working tree paths" });

  // Directories are nested, not a folder label repeated alongside each file; all start expanded.
  await alphaFile.waitFor();
  await amberFile.waitFor();
  await sibling.waitFor();
  assert.equal(await alpha.getAttribute("aria-expanded"), "true");
  assert.equal(await alphaDeep.getAttribute("aria-level"), "2");
  assert.equal(await alphaFile.getAttribute("aria-level"), "3");
  assert.equal(await amber.getAttribute("aria-expanded"), "true");
  for (const [group, status] of [
    [staged, "Added"],
    [unstaged, "Modified"],
  ] as const) {
    await group.getByRole("treeitem", { name: "nested/project/", exact: true }).waitFor();
    await group.getByRole("treeitem", { name: `${status}: ${splitPath}`, exact: true }).waitFor();
  }
  await alphaDeep.click();
  await alphaFile.waitFor({ state: "hidden" });
  assert.equal(await amberFile.isVisible(), true, "same-named folders collapse independently");
  await alpha.locator(".tree-chevron").click();
  await alphaDeep.locator(".tree-chevron").waitFor({ state: "hidden" });

  // A basename filter opens both matching ancestors but neither loses the full path identity.
  await filter.fill("A [LITERAL].TXT");
  await alphaFile.waitFor();
  await amberFile.waitFor();
  await sibling.waitFor({ state: "hidden" });
  await untracked.getByRole("button", { name: "Stage batch-first.txt", exact: true }).waitFor({ state: "hidden" });
  await filter.clear();
  await alphaFile.waitFor({ state: "hidden" });
  await alpha.locator(".tree-chevron").click();
  await alphaDeep.locator(".tree-chevron").waitFor();
  await alphaFile.waitFor({ state: "hidden" });
  assert.equal(await amberFile.isVisible(), true, "clearing a filter restores manual folder folds");

  // Diff navigation can reach a path inside the still-collapsed alpha/deep folder.
  await amberFile.click();
  const diff = workspace.getByRole("region", { name: "Selected file diff" });
  await diff.getByText("amber contents", { exact: true }).waitFor();
  await diff.getByRole("button", { name: "Previous changed file", exact: true }).click();
  await diff.getByText("sibling contents", { exact: true }).waitFor();
  await sibling.waitFor();
  assert.equal(await sibling.getAttribute("aria-selected"), "true");
  await amber.locator(".tree-chevron").click();
  await amberFile.waitFor({ state: "hidden" });
  await diff.getByRole("button", { name: "Next changed file", exact: true }).click();
  await diff.getByText("amber contents", { exact: true }).waitFor();
  await amberFile.waitFor();
  assert.equal(await amberFile.getAttribute("aria-selected"), "true");

  // Staging a leaf with a literal bracket in its name must not stage same-named or adjacent leaves.
  await alphaFile.getByRole("button", { name: `Stage ${alphaPath}`, exact: true }).click();
  await staged.getByRole("button", { name: `Unstage ${alphaPath}`, exact: true }).waitFor();
  assert.equal(git(cwd, "show", `:${alphaPath}`), "alpha contents");
  assert.equal(git(cwd, "diff", "--cached", "--name-only"), `${alphaPath}\n${splitPath}\nsplit.txt`);
  await amberFile.waitFor();
  await sibling.waitFor();
  await staged.getByRole("button", { name: `Unstage ${alphaPath}`, exact: true }).click();
  await alphaFile.waitFor();
  await filter.fill("A [LITERAL].TXT");
  await tree.getByRole("button", { name: "Stage 2 matching", exact: true }).click();
  await staged.getByRole("button", { name: `Unstage ${amberPath}`, exact: true }).waitFor();
  assert.equal(git(cwd, "diff", "--cached", "--name-only"), `${alphaPath}\n${amberPath}\n${splitPath}\nsplit.txt`);
});

test("Git uses distinct ancestry, edit and syntax colors in both light and dark themes", async () => {
  const cwd = workingTreeRepo();
  const file = join(cwd, "reader.ts");
  writeFileSync(
    file,
    'export function label(count: number) {\n  // Title for the file list\n  const title = "Review";\n  const limit = 10;\n  return title + count;\n}\n',
  );
  git(cwd, "add", "reader.ts");
  git(cwd, "commit", "-qm", "Label the working tree");
  git(cwd, "tag", "v1.0");
  git(cwd, "branch", "release", "HEAD~1");
  git(cwd, "update-ref", "refs/remotes/origin/main", "HEAD~1");
  writeFileSync(
    file,
    'export function label(count: number) {\n  // Title for the file list\n  const title = "Changes";\n  const limit = 20;\n  return title + Math.min(count, limit);\n}\n',
  );
  git(cwd, "add", "batch-first.txt");
  const host = await startHost(tempDir("apple-pi-colors-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1450, height: 820 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  const workspace = page.locator(".git-workspace");
  const theme = async (mode: string) =>
    page.evaluate((mode) => {
      document.documentElement.dataset.theme = mode;
    }, mode);
  await workspace.locator(".git-ref[data-current]").waitFor();
  await workspace.locator('[data-marker="A"]').waitFor();
  for (const mode of ["light", "dark"]) {
    await theme(mode);
    const colors = await workspace.evaluate((el) => {
      const style = (selector: string) => getComputedStyle(el.querySelector(selector)!);
      return {
        lane: style(".git-graph-dot").stroke,
        ink: style(".git-subject").color,
        branch: style(".git-ref[data-current]").color,
        tag: style('.git-ref[data-kind="tag"]').color,
        remote: style('.git-ref[data-kind="remote"]').color,
        modified: style('[data-marker="M"]').color,
        added: style('[data-marker="A"]').color,
      };
    });
    assert.notEqual(colors.lane, colors.ink);
    assert.equal(new Set([colors.branch, colors.tag, colors.remote]).size, 3);
    assert.notEqual(colors.added, colors.modified);
  }
  await workspace.getByRole("treeitem", { name: "Modified: reader.ts" }).click();
  const diff = workspace.getByRole("figure");
  await diff.locator(".tk-k").first().waitFor();
  for (const mode of ["light", "dark"]) {
    await theme(mode);

    const colors = await diff.evaluate((el) => {
      const style = (selector: string) => getComputedStyle(el.querySelector(selector)!);
      return {
        added: style('.d-row[data-kind="+"]').backgroundColor,
        removed: style('.d-row[data-kind="-"]').backgroundColor,
        context: style('.d-row[data-kind=" "]').backgroundColor,
        keyword: style(".tk-k").color,
        number: style(".tk-n").color,
        string: style(".tk-s").color,
        plus: style(".d-add").color,
        minus: style(".d-del").color,
      };
    });
    assert.equal(new Set([colors.added, colors.removed, colors.context]).size, 3);
    assert.notEqual(colors.plus, colors.minus);
    assert.equal(new Set([colors.keyword, colors.number, colors.string]).size, 3);
  }
});

test("a pending Git action keeps its worktree when the same view switches to another checkout", async () => {
  const b = realpathSync(workingTreeRepo());
  const a = realpathSync(tempDir("apple-pi-linked-"));
  git(b, "worktree", "add", "--quiet", "-b", "linked", a);
  git(a, "commit", "--quiet", "--allow-empty", "-m", "Linked tip");
  const nested = join(a, "nested & folder");
  mkdirSync(nested);
  writeFileSync(join(a, "only-a.txt"), "only in A\n");
  const before = git(b, "ls-files", "--stage");
  const host = await startHost(tempDir("apple-pi-git-state-"), b, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 1000 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).waitFor();
  const workspace = page.getByRole("region", { name: "Workspace Git changes" });
  const open = async (root: string, repo: string) => {
    await page.evaluate(
      (path) => {
        history.pushState(null, "", path);
        dispatchEvent(new PopStateEvent("popstate"));
      },
      `/changes?${new URLSearchParams({ root })}`,
    );
    await workspace.getByText(repo, { exact: true }).waitFor();
  };
  await open(nested, a);
  await workspace.getByRole("option", { name: /Linked tip/ }).waitFor();
  const release = Promise.withResolvers<void>();
  const mutation = /\/api\/workspace\/git\/mutate\?/;
  await page.route(
    mutation,
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const pending = page.waitForRequest(mutation);
  const response = page.waitForResponse(mutation);
  await workspace.getByRole("button", { name: "Stage only-a.txt", exact: true }).click();
  assert.equal(new URL((await pending).url()).searchParams.get("root"), nested);
  await open(b, b);
  await workspace.getByRole("button", { name: "Unstage split.txt", exact: true }).waitFor();
  assert.equal(await workspace.getByText("only-a.txt", { exact: true }).count(), 0);
  release.resolve();
  assert.equal((await response).status(), 200);
  assert.equal(git(a, "diff", "--cached", "--name-only"), "only-a.txt");
  assert.equal(git(b, "ls-files", "--stage"), before);
  await open(nested, a);
  await workspace.getByRole("button", { name: "Unstage only-a.txt", exact: true }).click();
  await workspace.getByRole("button", { name: "Stage only-a.txt", exact: true }).waitFor();
  assert.equal(git(a, "diff", "--cached", "--name-only"), "");
  assert.equal(git(b, "ls-files", "--stage"), before);
  assert.equal(readFileSync(join(b, "split.txt"), "utf8"), "working value\n");
});
