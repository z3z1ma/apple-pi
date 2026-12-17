import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

const viewSource = JSON.stringify({
  root: "text",
  elements: { text: { type: "Text", props: { text: "Side instrument content" } } },
});

async function choosePaletteLine(page: Page, query: string, id: string) {
  await page.keyboard.press("Meta+k");
  await page.getByRole("combobox", { name: "Go to or do" }).fill(query);
  await page.locator(`dialog.palette [data-line="${id}"]`).click();
}

test("a side fork leaves the source open; side tabs keep their addresses through navigation, reload, and reopen", async () => {
  const work = tempDir("side-work-");
  const host = await startHost(
    tempDir("side-state-"),
    work,
    scriptedProvider({ Mira: [say("Source answer.")], Sol: [say("Fork answer."), say("Updated side answer.")] }).faux,
  );
  const dir = join(work, "task");
  await host.call(null, "task_create", { title: "Files", path: dir });
  const file = join(dir, "notes.txt");
  writeFileSync(file, "Side file content");
  const viewDir = join(host.sharedRoot, "instruments");
  mkdirSync(viewDir, { recursive: true });
  const viewPath = join(viewDir, "board.json");
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  await send(host, "Mira", "Original question.");
  await settled(host);
  writeFileSync(viewPath, viewSource);
  await until(() => host.state().views.some((view) => view.path === viewPath), "instrument available");
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const main = page.locator(".main");
  const right = page.frameLocator("iframe.workspace-pane");
  const parent = main.locator("article.entry", { hasText: "Source answer." });
  await parent.focus();
  await parent.locator(".fork-here").click();
  const fork = page.locator("#fork-form:popover-open");
  await fork.getByRole("textbox", { name: "Name of the new agent" }).fill("Sol");
  await fork.getByRole("textbox", { name: "First message" }).fill("What alternate approach would you take?");
  await fork.getByRole("button", { name: "Fork beside" }).click();
  const side = page.locator(".panel");
  await right.locator("article.entry", { hasText: "Fork answer." }).waitFor();
  await right.locator("article.entry", { hasText: "What alternate approach would you take?" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/agent/Mira");
  await parent.waitFor();
  await send(host, "Sol", "Continue in the side view.");
  await right.locator("article.entry", { hasText: "Updated side answer." }).waitFor();

  const screenshotDir = process.env.APPLE_PI_PANEL_SCREENSHOTS;
  if (screenshotDir) {
    mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, "panel-agent-light.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: join(screenshotDir, "panel-agent-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
  }
  const add = side.getByRole("button", { name: "Open in split" });
  const chat = right.locator("form.composer textarea");
  await chat.fill("Draft in the fork");
  await chat.press("F6");
  await side.locator('[role="tab"][aria-selected="true"]:focus').waitFor();
  assert.equal(await main.locator("form.composer textarea").inputValue(), "");
  await parent.focus();
  await choosePaletteLine(page, file, "file");
  await side.locator(".file-view", { hasText: "Side file content" }).waitFor();
  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, "panel-file-light.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: join(screenshotDir, "panel-file-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
  }
  await add.click();
  await page.getByRole("combobox", { name: "Split right" }).fill("Board");
  await page.locator(`dialog.palette [data-line="view:${viewPath}"]`).click();
  await right.getByText("Side instrument content").waitFor();
  assert.equal(
    await page.locator("html[data-view-page]").count(),
    0,
    "a side instrument cannot alter the main composer",
  );
  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, "panel-light.png") });
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 844 });
  const tabbar = side.locator(".side-tabbar");
  const tablist = side.getByRole("tablist");
  const selected = tablist.getByRole("tab", { selected: true });
  assert.equal(await selected.textContent(), "Board");
  const selectedBounds = await selected.boundingBox();
  const listBounds = await tablist.boundingBox();
  assert.ok(
    selectedBounds &&
      listBounds &&
      selectedBounds.x >= listBounds.x - 1 &&
      selectedBounds.x + selectedBounds.width <= listBounds.x + listBounds.width + 1,
  );
  assert.ok(await tabbar.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert.ok(await right.locator(".main").evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert.ok((await add.boundingBox())!.width >= 44);
  if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "panel-mobile-dark.png") });
  await selected.focus();
  await selected.press("ArrowLeft");
  await side.locator(".file-view", { hasText: "Side file content" }).waitFor();
  await selected.press("ArrowRight");
  await right.getByText("Side instrument content").waitFor();
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  const tabs = side.getByRole("tab");
  assert.deepEqual(await tabs.allTextContents(), ["Sol", "notes.txt", "Board"]);
  await page.reload();
  await right.getByText("Side instrument content").waitFor();
  assert.deepEqual(await tabs.allTextContents(), ["Sol", "notes.txt", "Board"]);
  await side.getByRole("tab", { name: "Sol" }).click();
  await right.locator("article.entry", { hasText: "Updated side answer." }).waitFor();
  assert.equal(await chat.inputValue(), "Draft in the fork");
  await side.getByRole("button", { name: "Close notes.txt tab" }).click();
  assert.deepEqual(await tabs.allTextContents(), ["Sol", "Board"]);
  await side.getByRole("button", { name: "Reopen closed tab" }).click();
  await side.locator(".file-view", { hasText: "Side file content" }).waitFor();
  assert.deepEqual(await tabs.allTextContents(), ["Sol", "notes.txt", "Board"]);
  await page.getByRole("link", { name: "Nucleus", exact: true }).click();
  assert.equal(new URL(page.url()).pathname, "/");
  await side.locator(".file-view", { hasText: "Side file content" }).waitFor();
  assert.deepEqual(await tabs.allTextContents(), ["Sol", "notes.txt", "Board"]);
  await side.getByRole("button", { name: "Close Sol tab" }).click();
  await side.getByRole("button", { name: "Close Board tab" }).click();
  await side.getByRole("button", { name: "Close notes.txt tab" }).click();
  await side.waitFor({ state: "detached" });
  await choosePaletteLine(page, "reopen closed tab", "side-reopen");
  await side.locator(".file-view", { hasText: "Side file content" }).waitFor();
});

test("a terminal can be opened beside a record and cannot mount two controlling screens", async () => {
  const host = await startHost(
    tempDir("side-term-state-"),
    tempDir("side-term-work-"),
    scriptedProvider({ Mira: [say("Main answer.")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  await send(host, "Mira", "Keep this record visible.");
  await settled(host);
  const terminal = await host.terminals.openForHuman("side-test");
  await host.terminals.humanAction(terminal, "side-test", "release", {});
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const navTerminal = page.locator("nav .proc.terminal");
  await navTerminal.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open in split" }).click();
  const side = page.locator(".panel");
  await side.locator(".xterm-screen").waitFor();
  assert.equal(new URL(page.url()).pathname, "/agent/Mira");
  await page.locator(".main .log", { hasText: "Main answer." }).waitFor();
  await navTerminal.click();
  await page.locator(".main .xterm-screen").waitFor();
  await side.getByText("This terminal is already open in the main view.").waitFor();
  assert.equal(await page.locator(".xterm-screen").count(), 1);
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  await side.locator(".xterm-screen").waitFor();
  await side.getByRole("button", { name: `Close Terminal ${terminal.slice(0, 8)} tab` }).click();
  await side.waitFor({ state: "detached" });
  await choosePaletteLine(page, "reopen closed tab", "side-reopen");
  await side.locator(".xterm-screen").waitFor();
  assert.ok(host.state().terminals.some((t) => t.id === terminal));
});

test("Split right uses normal palette typeahead and opens full chat and Git views", async () => {
  const host = await startHost(
    tempDir("side-many-state-"),
    tempDir("side-many-work-"),
    scriptedProvider({ Mira: [say("Target record.")] }).faux,
  );
  for (let i = 0; i < 307; i++) {
    host.store.addTrajectory(
      { name: `Agent${String(i).padStart(3, "0")}`, id: randomUUID(), cwd: host.cwd, started_by: null },
      { base_seq: -1, messages: [], origin: "start", note: null },
    );
  }
  await send(host, "Mira", "Find this record.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.locator(".hostbar .host-plate").waitFor();
  await choosePaletteLine(page, "split right", "side-views");
  const side = page.locator(".panel");
  const right = page.frameLocator("iframe.workspace-pane");
  const search = page.getByRole("combobox", { name: "Split right" });
  await search.fill("agent306");
  await page.locator('[data-line="go:Agent306"]').waitFor();
  assert.equal(await page.getByLabel("File path or evidence reference").count(), 0);
  await search.fill("Mira");
  await search.press("Enter");
  await right.locator(".log article.entry", { hasText: "Target record." }).waitFor();
  await right.getByRole("textbox", { name: "Message draft" }).waitFor();
  await side.getByRole("button", { name: "Open in split" }).click();
  await search.fill("Git changes");
  await search.press("Enter");
  await right.locator(".git-workspace .git-repo-bar").waitFor();
  assert.equal(new URL(page.url()).pathname, "/");
  assert.deepEqual(await side.getByRole("tab").allTextContents(), ["Mira", "Git changes"]);
});

test("Git changes opens a dedicated main workspace from the rail, palette, or folded strip and preserves evidence tabs", async () => {
  const work = tempDir("git-navigation-work-");
  const host = await startHost(tempDir("git-navigation-state-"), work, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.locator(".hostbar .host-plate").waitFor();
  const rail = page.locator("nav.rail");
  const git = rail.getByRole("button", { name: "Git changes", exact: true });
  const main = page.locator('.main[data-place="changes"]').getByRole("region", { name: "Workspace Git changes" });
  const side = page.locator(".panel");
  await git.click();
  await main.waitFor();
  await page.waitForURL((url) => url.pathname === "/changes" && url.searchParams.get("root") === work);
  assert.equal(await git.getAttribute("aria-current"), "true");
  assert.equal(await side.count(), 0);
  await page.reload();
  await main.waitFor();
  await page.goBack();
  await page.waitForURL((url) => url.pathname === "/");

  const file = join(work, "evidence.txt");
  writeFileSync(file, "Evidence stays beside the workspace");
  const otherFile = join(work, "another.txt");
  writeFileSync(otherFile, "Other retained evidence");
  await choosePaletteLine(page, otherFile, "file");
  await side.locator(".file-view", { hasText: "Other retained evidence" }).waitFor();
  await choosePaletteLine(page, file, "file");
  await side.locator(".file-view", { hasText: "Evidence stays beside the workspace" }).waitFor();
  const tabs = side.getByRole("tab");
  assert.deepEqual(await tabs.allTextContents(), ["another.txt", "evidence.txt"]);
  const panelAddress = new URL(page.url()).searchParams.get("panel");
  await choosePaletteLine(page, "git changes", "git-changes");
  await main.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("panel"), panelAddress);
  await side.locator(".file-view", { hasText: "Evidence stays beside the workspace" }).waitFor();
  await page.reload();
  await main.waitFor();
  await side.locator(".file-view", { hasText: "Evidence stays beside the workspace" }).waitFor();
  assert.deepEqual(await tabs.allTextContents(), ["another.txt", "evidence.txt"]);

  await rail.getByRole("button", { name: "Nucleus", exact: true }).click();
  assert.match(new URL(page.url()).pathname, /^\/nucleus(?:\/[^/]+)?$/);
  await page.getByRole("button", { name: "Fold the rail" }).click();
  const strip = page.locator(".rail-strip");
  assert.equal(await strip.getByRole("button", { name: "Side views", exact: true }).count(), 0);
  const stripGit = strip.getByRole("button", { name: "Git changes", exact: true });
  await stripGit.click();
  await main.waitFor();
  assert.equal(await stripGit.getAttribute("aria-current"), "true");
  await side.locator(".file-view", { hasText: "Evidence stays beside the workspace" }).waitFor();
  await side.getByRole("tab", { name: "another.txt" }).click();
  await side.locator(".file-view", { hasText: "Other retained evidence" }).waitFor();
});

test("navigation inside the split updates only its tab, including Back and reload", async () => {
  const work = tempDir("split-route-work-");
  writeFileSync(join(work, "notes.txt"), "Workspace text");
  const host = await startHost(tempDir("split-route-state-"), work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Investigate the handoff" });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1450, height: 900 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let streams = 0;
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/events") streams++;
  });
  await page.goto(server.launchAt("/floor"));
  const rail = page.locator("nav.rail");
  const left = page.locator(".main form.composer textarea");
  await left.fill("A floor draft");
  await rail.getByRole("button", { name: "Open Tasks in split" }).click();
  const right = page.frameLocator("iframe.workspace-pane");
  const tasks = right.locator(".tasks-page");
  await tasks.locator(".task-line > .t").first().click();
  await right.locator('.main[data-place="task"]').waitFor();
  await page.waitForURL((u) => u.pathname === "/floor" && u.searchParams.get("panel") === "route:/task/1");
  assert.equal(await page.locator(".side-tab").count(), 1);
  assert.equal(await left.inputValue(), "A floor draft");
  await page.goBack();
  await tasks.waitFor();
  await page.goForward();
  await right.locator('.main[data-place="task"]').waitFor();
  await rail.getByRole("button", { name: "Open Codebase in split" }).click();
  await right.locator('[data-item-path="notes.txt"]').click();
  await right.getByRole("textbox", { name: "notes.txt" }).waitFor();
  await page.waitForURL(
    (u) => u.searchParams.get("panel") === `route:/files?${new URLSearchParams({ root: work, file: "notes.txt" })}`,
  );
  assert.equal(streams, 1, "the two panes share the host stream");
  await page.reload();
  await right.getByRole("textbox", { name: "notes.txt" }).waitFor();
  assert.equal(await left.inputValue(), "A floor draft");
  assert.deepEqual(errors, []);
});

test("the palette creates a browser, restores its deep link and reopens the live tab in a split", async () => {
  const host = await startHost(tempDir("side-web-state-"), tempDir("side-web-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1500, height: 900 } });
  await page.goto(server.launch());
  await page.locator(".machine").waitFor();
  await choosePaletteLine(page, "New browser", "new-browser");
  await page.locator("main .browser-viewport canvas[data-viewport-width]").waitFor({ state: "attached" });
  const [tab] = host.browsers.list();
  assert.ok(tab);
  assert.equal(new URL(page.url()).pathname, `/browser/${tab.id}`);
  assert.equal(await page.locator("main form.composer").count(), 0);
  await page.reload();
  await page.locator("main .browser-viewport canvas[data-viewport-width]").waitFor({ state: "attached" });
  await page.locator(".browser-view").getByRole("button", { name: "Hide", exact: true }).click();
  await choosePaletteLine(page, "split right", "side-views");
  await page.locator(`dialog.palette [data-line="browser:${tab.id}"]`).click();
  await page.locator(".panel .browser-viewport canvas[data-viewport-width]").waitFor({ state: "attached" });
  assert.equal(host.browsers.list().length, 1);
});
