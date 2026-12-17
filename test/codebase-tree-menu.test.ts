import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Locator } from "playwright-core";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

function focused(locator: Locator) {
  return until(
    () => locator.evaluate((element) => (element.getRootNode() as Document | ShadowRoot).activeElement === element),
    "focus returned to the expected control",
  );
}

test("Codebase explorer menus act on the targeted row without changing the active file on open", async () => {
  const cwd = tempDir("codebase-tree-menu-work-");
  mkdirSync(join(cwd, "folder"));
  writeFileSync(join(cwd, "folder", "nested.txt"), "Nested file\n");
  writeFileSync(join(cwd, "one.txt"), "File one\n");
  writeFileSync(join(cwd, "two.txt"), "File two\n");
  const host = await startHost(tempDir("codebase-tree-menu-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Codebase", exact: true }).click();
  const reads: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/codebase/entries") reads.push(url.searchParams.get("path") ?? "");
  });
  const tree = page.locator(".codebase-tree");
  const item = (path: string) => tree.locator(`[data-type="item"][data-item-path="${path}"]`);
  const one = item("one.txt");
  const folder = item("folder/");
  const two = item("two.txt");
  const pane = page.getByRole("tabpanel", { name: "one.txt" });
  const menu = tree.getByRole("menu");
  const action = (name: string) => menu.getByRole("menuitem", { name, exact: true });
  const copied = (text: string) =>
    until(async () => (await page.evaluate(() => navigator.clipboard.readText())) === text, `copied ${text}`);
  await one.click();
  const editor = pane.getByRole("textbox", { name: "one.txt" });
  await editor.click();
  await two.click({ button: "right" });
  await focused(action("Open file"));
  assert.equal(await one.getAttribute("aria-selected"), "true");
  assert.equal(await two.getAttribute("aria-selected"), "false");
  await pane.waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await until(
    () => page.evaluate(() => !!document.activeElement?.closest(".codebase-editor")),
    "pointer dismissal returns focus to the previous editor",
  );

  await folder.click({ button: "right" });
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), [
    "Expand folder",
    "Ask about folder…",
    "Copy relative path",
    "Copy absolute path",
  ]);
  assert.ok(!reads.includes("folder"), "opening the menu does not expand a lazy folder");
  await action("Copy relative path").click();
  await copied("folder");
  await pane.waitFor();
  assert.ok(!reads.includes("folder"));
  await folder.click({ button: "right" });
  await action("Expand folder").click();
  await item("folder/nested.txt").waitFor();
  await folder.click({ button: "right" });
  await action("Collapse folder").click();
  await item("folder/nested.txt").waitFor({ state: "hidden" });
  await pane.waitFor();

  await two.focus();
  await page.keyboard.press("Shift+F10");
  await focused(action("Open file"));
  await page.keyboard.press("End");
  await focused(action("Copy absolute path"));
  await page.keyboard.press("ArrowDown");
  await focused(action("Open file"));
  await page.keyboard.press("ArrowUp");
  await focused(action("Copy absolute path"));
  await page.keyboard.press("Enter");
  await copied(join(host.cwd, "two.txt"));
  await focused(two);
  await pane.waitFor();

  await page.keyboard.press("Shift+F10");
  await page.keyboard.press("Tab");
  await menu.waitFor({ state: "hidden" });
  assert.equal(await two.evaluate((element) => element.matches(":focus")), false, "Tab exits the tree menu");

  await two.focus();
  await page.keyboard.press("Shift+F10");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const tabs = page.getByRole("tablist", { name: "Open files" });
  const tab = (name: string) => tabs.getByRole("tab", { name, exact: true });
  await page.getByRole("tabpanel", { name: "two.txt" }).waitFor();
  await one.click();
  await pane.waitFor();
  await tab("two.txt").waitFor(); // The preview for one.txt did not replace the pinned tab.
});
