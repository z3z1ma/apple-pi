import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { quoteShellArgument } from "../src/core/shell-quote.ts";
import { test } from "node:test";
import {
  call,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

test("a shared task across linked worktrees keeps the editor, split conversation and second session independent", async () => {
  const state = tempDir("bases-profile-");
  const a = realpathSync(tempDir("bases-a-"));
  const b = join(realpathSync(tempDir("bases-b-")), "worktree");
  git(a, "init", "-q", "-b", "main");
  writeFileSync(join(a, "notes.txt"), "original");
  git(a, "add", "notes.txt");
  git(a, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--no-gpg-sign", "-qm", "Base");
  git(a, "worktree", "add", "-q", "-b", "second", b);
  for (const [root, marker] of [
    [a, "Alpha"],
    [b, "Beta"],
  ] as const) {
    writeFileSync(join(root, "AGENTS.md"), `Rules for ${marker}`);
    mkdirSync(join(root, ".pi", "prompts"), { recursive: true });
    writeFileSync(join(root, ".pi", "prompts", "report.md"), `Report from ${marker}`);
    writeFileSync(join(root, "notes.txt"), "same edit");
  }
  const pwd = call("bash", { command: "pwd -P > here" });
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("task_create", { title: "Compare", workspace: b }),
      call("task_join", { task: 1 }),
      call("spawn", { name: "Sol", task: 1, namespace: true, message: "Where?" }),
      pwd,
      say("Checked Alpha"),
    ],
    Sol: [pwd, say("Checked Beta"), call("bash", { command: "pwd -P > resumed" }), say("Back")],
  });
  const host = await startHost(state, a, faux);
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "Compare both trees");
  await settled(host);
  for (const root of [a, b]) assert.equal(readFileSync(join(root, "here"), "utf8").trim(), root);
  assert.match(JSON.stringify(requests.Mira![0]), /Rules for Alpha/);
  assert.match(JSON.stringify(requests.Sol![0]), /Rules for Beta/);
  assert.doesNotMatch(JSON.stringify(requests.Sol![0]), /Rules for Alpha/);

  const browser = await launchBrowser();
  const page = () => browser.newPage({ viewport: { width: 2000, height: 1000 } });
  const one = await page(),
    two = await page();
  const editor = new URL(server.launch(a));
  editor.pathname = "/files";
  editor.searchParams.set("file", "notes.txt");
  await Promise.all([one.goto(editor.href), two.goto(server.launchAt("/floor", b))]);
  await one.getByRole("textbox", { name: "notes.txt" }).click();
  await one.keyboard.press("ControlOrMeta+a");
  await one.keyboard.insertText("edited in A");
  await one.locator('.agents [data-walk="Sol"]').click({ modifiers: ["Shift"] });
  const split = one.frameLocator("iframe.workspace-pane");
  await split.getByRole("button", { name: "Insert saved prompt" }).click();
  await split.locator(".prompt-library button", { hasText: "Report from Beta" }).click();
  await until(
    async () => (await split.locator("form.composer textarea").inputValue()) === "Report from Beta",
    "B prompt",
  );
  await two.getByRole("button", { name: "Git changes", exact: true }).click();
  await two.getByRole("button", { name: "Stage notes.txt", exact: true }).click();
  await two.getByRole("button", { name: "Unstage notes.txt", exact: true }).waitFor();
  await one.getByRole("button", { name: "Save", exact: true }).click();
  await until(() => readFileSync(join(a, "notes.txt"), "utf8") === "edited in A", "A saved");
  assert.equal(readFileSync(join(b, "notes.txt"), "utf8"), "same edit");
  assert.equal(git(a, "show", ":notes.txt"), "original");
  assert.equal(git(b, "show", ":notes.txt"), "same edit");
  for (const viewer of [one, two])
    assert.equal(await viewer.locator(".machine .cwd .path").getAttribute("title"), homedir());
  await two.getByRole("button", { name: "Open terminal or browser" }).click();
  await two.getByRole("menuitem", { name: "Open terminal", exact: true }).click();
  await two.locator(".xterm-rows", { hasText: /bash-\d/ }).waitFor();
  await two.locator(".xterm-helper-textarea").focus();
  const path = join(b, "terminal-path");
  await two.keyboard.type(`pwd -P > ${quoteShellArgument(path)}\n`);
  await until(
    () => existsSync(path) && readFileSync(path, "utf8").trim() === realpathSync(homedir()),
    "terminal in host home",
  );
  await Promise.all([one.close(), two.close()]);
  await server.close();
  await host.stop();

  renameSync(b, b + "-away");
  const restarted = await startHost(state, a, faux);
  const next = await serve(restarted, 0, () => {});
  await send(restarted, "Sol", "resume after restoring");
  const record = await page();
  await record.goto(next.launch(a));
  await record.locator('.agents [data-walk="Mira"]').waitFor();
  await record.locator('.agents [data-walk="Sol"]').click();
  record.setDefaultTimeout(6000);
  const retry = record.getByRole("button", { name: "Retry directory" });
  await retry.waitFor();
  assert.equal(requests.Sol!.length, 2);
  assert.equal(existsSync(join(a, "resumed")), false);
  renameSync(b + "-away", b);
  await retry.click();
  await settled(restarted);
  assert.equal(readFileSync(join(b, "resumed"), "utf8").trim(), b);
  assert.match(JSON.stringify(requests.Sol![2]), /resume after restoring/);
  assert.match(JSON.stringify(requests.Sol![2]), /Checked Beta/);
});
