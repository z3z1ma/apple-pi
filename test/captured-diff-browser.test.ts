import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  launchBrowser,
  openTask,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

function repo() {
  const cwd = tempDir("captured-reader-");
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  git("init", "--quiet");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.test");
  git("config", "commit.gpgsign", "false");
  const old = Array.from({ length: 130 }, (_, i) => `const item${i + 1} = "before";`);
  const next = old.map((line, i) => (i < 50 || i === 100 ? line.replace("before", "after") : line));
  next[2] = `const item3 = "${"long".repeat(90)}";`;
  writeFileSync(join(cwd, "reader.ts"), old.join("\n") + "\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "Before");
  writeFileSync(join(cwd, "reader.ts"), next.join("\n") + "\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "After");
  return cwd;
}

test("a captured patch scrolls independently, keeps its toolbar and exact old-context evidence, and marks feedback sent outside tasks", async () => {
  const cwd = repo();
  const host = await startHost(
    tempDir("captured-state-"),
    cwd,
    scriptedProvider({ Mira: [say("Ready."), say("Thanks.")] }).faux,
  );
  await send(host, "Mira", "Please read this workspace.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1800, height: 900 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  const workspace = page.getByRole("region", { name: "Workspace Git changes" });
  await workspace.getByRole("listbox", { name: "Commit history" }).getByRole("option", { name: /After/ }).click();
  await workspace
    .getByRole("tree", { name: "Changed file tree" })
    .getByRole("treeitem", { name: /reader.ts/ })
    .click();
  const diff = workspace.getByRole("figure", { name: "Changes in reader.ts" });
  const scroll = diff.locator(".d-captured-scroll");
  const toolbar = diff.locator(".rv-bar");
  await scroll.waitFor();
  assert.equal(await diff.locator(".d-file-head").count(), 0, "single captured file needs no duplicate file header");
  assert.ok(await scroll.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth > el.clientWidth));
  const before = await toolbar.boundingBox();
  await scroll.evaluate((el) => {
    el.scrollTop = 500;
    el.scrollLeft = 300;
  });
  assert.deepEqual(await toolbar.boundingBox(), before, "both scroll axes leave the toolbar in place");
  await diff.getByRole("button", { name: "Next hunk" }).click();
  await diff.getByText("Hunk 1/2").waitFor();
  await diff.getByRole("button", { name: "Next hunk" }).click();
  await diff.getByText("Hunk 2/2").waitFor();
  assert.equal(await diff.getByRole("button", { name: "Next hunk" }).isDisabled(), true);
  assert.ok(await scroll.evaluate((el) => el.scrollTop > 0));
  await diff.getByRole("button", { name: "old line 53" }).click();
  await diff.getByRole("button", { name: /^Comment/ }).click();
  await diff.getByRole("textbox", { name: /Your comment on/ }).fill("Keep this context stable.");
  await diff.getByRole("button", { name: /^Save/ }).click();
  await diff.locator(".rv-mine", { hasText: "Keep this context stable." }).waitFor();
  await diff.getByRole("button", { name: "new line 53", exact: true }).click();
  await diff.getByRole("button", { name: /^Comment/ }).click();
  await diff.getByRole("textbox", { name: /Your comment on/ }).fill("This context remains unchanged.");
  await diff.getByRole("button", { name: /^Save/ }).click();
  await diff.locator(".rv-mine", { hasText: "This context remains unchanged." }).waitFor();
  await workspace.getByRole("button", { name: "Draft change review" }).click();
  const body = await page.locator(".composer textarea").inputValue();
  assert.match(body, /reader\.ts:53 \(old\)/);
  const refs = await page
    .locator(".composer .refs-row .ref")
    .evaluateAll((chips) => chips.map((c) => c.getAttribute("data-ref")!));
  const ref = refs.find((r) => /#L\d+-L\d+$/.test(r))!;
  const place = /^file:(.*\.patch)@sha256:[a-f0-9]{64}#L(\d+)-L(\d+)$/.exec(ref)!;
  assert.ok(place);
  assert.deepEqual(
    readFileSync(place[1]!, "utf8")
      .split("\n")
      .slice(Number(place[2]) - 1, Number(place[3])),
    [' const item53 = "before";'],
  );
  await host.call(null, "send", { to: ["Mira"], message: body, refs });
  await diff.locator(".rv-sent", { hasText: "Keep this context stable." }).waitFor();
  await diff.locator(".rv-sent", { hasText: "This context remains unchanged." }).waitFor();
  await until(
    async () => (await workspace.getByRole("button", { name: "Draft change review" }).count()) === 0,
    "sent review clears its draft strip",
  );
  await diff.getByRole("radio", { name: "Split" }).click();
  assert.ok((await diff.locator(".d-pair").count()) > 0);
  await until(
    async () => await scroll.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    "wrapped split fits the pane",
  );
  await diff.getByRole("radio", { name: "Unified" }).click();
  await diff.getByText("Patch evidence", { exact: true }).click();
  await diff.getByRole("button", { name: "Open exact patch" }).waitFor();
});

test("narrow side review bounds long patches and wraps without losing line selection", async () => {
  const cwd = repo();
  const host = await startHost(tempDir("captured-side-state-"), cwd, scriptedProvider({}).faux);
  await host.call(null, "create_task", { title: "Side capture" });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  await openTask(page, "Side capture");
  await page.goto(`${server.url}task/1?panel=changes%3A&tab=changes%3A`);
  // Switch from the default equal split to the compact width before exercising narrow layout.
  await page.getByRole("button", { name: "Even split" }).click();
  const workspace = page.frameLocator("iframe.workspace-pane").getByRole("region", { name: "Workspace Git changes" });
  await workspace.getByRole("button", { name: "Compare…", exact: true }).click();
  await workspace.getByRole("button", { name: "Compare revisions" }).click();
  await workspace
    .getByRole("tree", { name: "Changed file tree" })
    .getByRole("treeitem", { name: /reader.ts/ })
    .click();
  const diff = workspace.getByRole("figure");
  const scroll = diff.locator(".d-captured-scroll");
  await scroll.waitFor();
  assert.ok(await scroll.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth > el.clientWidth));
  await diff.getByRole("button", { name: "new line 3", exact: true }).click();
  await diff.getByRole("switch", { name: "wrap" }).click();
  assert.equal(
    await diff.getByRole("button", { name: "new line 3", exact: true }).getAttribute("aria-pressed"),
    "true",
  );
  await until(
    async () => await scroll.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    "wrapped side pane fits",
  );
  assert.equal(await diff.getByRole("radio", { name: "Split" }).count(), 0);
});
