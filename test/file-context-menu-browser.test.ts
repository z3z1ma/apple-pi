import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, openTask, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

const viewSource = JSON.stringify({ root: "text", elements: { text: { type: "Text", props: { text: "A view" } } } });

test("task files and views offer their existing open, copy and attach actions on right click", async () => {
  const work = tempDir("file-menu-work-");
  const host = await startHost(tempDir("file-menu-state-"), work, scriptedProvider({}).faux);
  const dir = join(work, "task");
  await host.call(null, "create_task", { title: "Files and views", path: dir });
  mkdirSync(join(dir, "notes"));
  writeFileSync(join(dir, "notes", "detail.txt"), "A file");
  mkdirSync(join(dir, "instruments"), { recursive: true });
  writeFileSync(join(dir, "instruments", "board.json"), viewSource);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await page.goto(server.launch());
  await openTask(page, "Files and views");
  await page.getByRole("tab", { name: "Files" }).click();
  const menu = page.locator(".file-menu:popover-open");
  await page.locator(".file-row", { hasText: "notes/" }).click({ button: "right" });
  assert.equal(await menu.getByRole("menuitem").count(), 1);
  assert.equal(
    await menu.getByRole("menuitem", { name: "Open folder" }).locator("small").innerText(),
    "Browse this folder",
  );
  await menu.getByRole("menuitem", { name: "Open folder" }).click();
  const file = page.locator(".file-row", { hasText: "detail.txt" });
  await file.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Copy reference" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `file:${dir}/notes/detail.txt`);
  await file.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Open file" }).click();
  await page.locator(".panel .file-view", { hasText: "A file" }).waitFor();
  await page.getByRole("button", { name: "Close the side panel" }).click();
  const tab = page.getByRole("tab", { name: "Board" });
  await tab.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Copy reference" }).click();
  assert.match(
    await page.evaluate(() => navigator.clipboard.readText()),
    /\/instruments\/board\.json@sha256:[a-f0-9]+$/,
  );
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  await tab.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Attach this revision" }).click();
  await page.locator(`.composer .refs-row button.ref[data-ref="${copied}"]`).waitFor();
  await tab.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Open view" }).click();
  await page.locator(".view-page .view-info").waitFor();
  await page.locator(".view-info").click({ button: "right" });
  await page.locator(".view-info-layer:popover-open button", { hasText: "this revision" }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".view-info-layer:popover-open").waitFor({ state: "hidden" });
  await page.locator(".view-info").click();
  assert.equal(await page.locator(".view-info-layer:popover-open").getAttribute("data-context-menu"), null);
});

test("workspace view context menu pins the same view as its normal pin control", async () => {
  const state = tempDir("place-menu-state-");
  const work = tempDir("place-menu-work-");
  const host = await startHost(state, work, scriptedProvider({}).faux);
  const views = join(host.sharedRoot, "instruments");
  mkdirSync(views, { recursive: true });
  const path = join(views, "board.json");
  writeFileSync(path, viewSource);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  const row = page.locator(".place-row:visible", { hasText: "Board" });
  await row.click({ button: "right" });
  const menu = page.locator(".file-menu:popover-open");
  await menu.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await until(() => host.state().views.some((v) => v.path === path && v.pinned), "pinned view");
  await row.getByRole("button", { name: "Unpin Board" }).waitFor();
  await row.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Unpin", exact: true }).click();
  await row.getByRole("button", { name: "Pin Board" }).waitFor();
});
