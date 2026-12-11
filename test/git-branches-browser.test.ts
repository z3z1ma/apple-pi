import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repo() {
  const cwd = tempDir("apple-pi-branches-");
  git(cwd, "init", "--quiet", "--initial-branch=main");
  git(cwd, "config", "user.email", "test@example.test");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "commit.gpgsign", "false");
  writeFileSync(join(cwd, "note.txt"), "first\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "--quiet", "-m", "First note");
  const first = git(cwd, "rev-parse", "HEAD");
  git(cwd, "branch", "sibling");
  git(cwd, "tag", "v1");
  writeFileSync(join(cwd, "note.txt"), "latest\n");
  git(cwd, "commit", "-aqm", "Latest note");
  return { cwd, first };
}

test("branch management targets the picked ref, confirms mutations and refuses unsafe checkout", async () => {
  const { cwd, first } = repo();
  const dirty = join(cwd, "untracked.txt");
  const host = await startHost(tempDir("apple-pi-branches-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 1000 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  const workspace = page.getByRole("region", { name: "Workspace Git changes" });
  const operations = workspace.getByRole("region", { name: "Branch operations" });
  const refs = workspace.getByRole("tree", { name: "Branches and tags" });
  const history = workspace.getByRole("listbox", { name: "Commit history" });
  const filter = workspace.getByRole("searchbox", { name: "Filter Git references" });
  const fresh = operations.getByRole("button", { name: "+ New branch…", exact: true });
  const action = (name: string) => operations.getByRole("button", { name, exact: true });
  const refresh = () => workspace.getByRole("button", { name: "Refresh changes" }).click();

  // Working copy selection defaults to HEAD; the operation can be cancelled without writing Git.
  await fresh.click();
  await operations.getByText(/HEAD ·/).waitFor();
  await action("Cancel").click();
  await history.getByRole("option", { name: /First note/ }).click();
  await fresh.click();
  const create = operations.getByRole("form", { name: "Create branch" });
  await create.getByLabel("Branch name").fill("topic/new");
  await create.getByRole("button", { name: "Create branch" }).click();
  await operations.getByText("Created topic/new without checking it out.").waitFor();
  assert.equal(git(cwd, "rev-parse", "topic/new"), first);
  assert.equal(git(cwd, "branch", "--show-current"), "main");

  // A tag and two local branches all point at the same commit. Never infer which ref to mutate.
  await filter.fill("v1");
  await refs.getByRole("treeitem", { name: /v1/ }).click();
  assert.equal(await action("Rename…").count(), 0);
  await filter.clear();
  await refs.getByRole("treeitem", { name: /topic\/new/ }).click();
  await action("Rename…").click();
  const rename = operations.getByRole("form", { name: "Rename branch" });
  await rename.getByLabel("Branch name").fill("topic/renamed");
  await rename.getByRole("button", { name: "Rename branch" }).click();
  await operations.getByText("Renamed topic/new to topic/renamed.").waitFor();
  assert.equal(git(cwd, "rev-parse", "topic/renamed"), first);
  assert.equal(git(cwd, "rev-parse", "sibling"), first);
  assert.equal(git(cwd, "rev-parse", "v1"), first);

  await refs.getByRole("treeitem", { name: /topic\/renamed/ }).click();
  await action("Checkout…").click();
  // An external change after reading must be refused by the backend, not overwritten.
  writeFileSync(dirty, "external work\n");
  await action("Checkout branch").click();
  await operations.getByRole("alert").waitFor();
  assert.match(await operations.getByRole("alert").innerText(), /clean|untracked|changed/i);
  assert.equal(git(cwd, "branch", "--show-current"), "main");
  await operations.getByText("Checkout requires a clean working tree.").waitFor();
  assert.equal(await action("Checkout…").isDisabled(), true);
  rmSync(dirty);
  await refresh();
  await action("Checkout…").click();
  await action("Checkout branch").click();
  await operations.getByText("Checked out topic/renamed.").waitFor();
  assert.equal(git(cwd, "branch", "--show-current"), "topic/renamed");
  await refs.getByRole("treeitem", { name: /topic\/renamed.*HEAD/ }).waitFor();
  assert.equal(await action("Delete…").isDisabled(), true);

  await refs.getByRole("treeitem", { name: /main/ }).click();
  await action("Checkout…").click();
  await action("Checkout branch").click();
  await operations.getByText("Checked out main.").waitFor();
  await refs.getByRole("treeitem", { name: /main.*HEAD/ }).waitFor();
  await refs.getByRole("treeitem", { name: /topic\/renamed/ }).click();
  await action("Delete…").click();
  await action("Cancel").click();
  assert.equal(git(cwd, "rev-parse", "topic/renamed"), first);
  await action("Delete…").click();
  await action("Delete branch").click();
  await operations.getByText("Deleted topic/renamed.").waitFor();
  await refs.getByRole("treeitem", { name: /topic\/renamed/ }).waitFor({ state: "detached" });
  assert.equal(git(cwd, "branch", "--list", "topic/renamed"), "");
  assert.equal(git(cwd, "status", "--porcelain"), "");
});
