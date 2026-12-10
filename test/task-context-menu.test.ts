import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("task row context menu opens the task or files and uses the existing lifecycle controls", async () => {
  const host = await startHost(tempDir("task-menu-state-"), tempDir("task-menu-work-"), scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Contextual work", body: "Review the task" });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await page.goto(server.launch());
  await page.locator('nav [data-place="tasks"]').click();
  const row = page.locator('.task-line[data-id="1"] > .t');
  const menu = page.locator(".task-context-menu:popover-open");
  async function open() {
    await row.click({ button: "right" });
    await menu.waitFor();
    assert.equal(await menu.getAttribute("data-context-menu"), "true");
    assert.equal(new URL(page.url()).pathname, "/tasks");
  }
  await open();
  await menu.getByRole("menuitem", { name: "Copy reference" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "task:1");
  await open();
  await menu.getByRole("menuitem", { name: "Set ready" }).click();
  await page.locator('.task-line[data-id="1"][data-status="ready"]').waitFor();
  await open();
  await menu.getByRole("menuitem", { name: "Close task…" }).click();
  const dialog = page.locator(".task-close-dialog[open]");
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Keep ready" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(host.store.task(1)?.status, "ready");
  await open();
  await menu.getByRole("menuitem", { name: "Close task…" }).click();
  await dialog.getByLabel("Completion outcome").selectOption("success");
  await dialog.getByLabel("Outcome", { exact: true }).fill("Reviewed successfully");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(host.store.task(1)?.status, "closed");
  await page.locator(".ended .fold").click();
  await open();
  await menu.getByRole("menuitem", { name: "Set draft" }).click();
  await page.locator('.task-line[data-id="1"][data-status="draft"]').waitFor();
  await open();
  await menu.getByRole("menuitem", { name: "Open files" }).click();
  await page.locator(".task-files").waitFor();
  assert.equal(new URL(page.url()).pathname, "/task/1");
  await page.keyboard.press("Escape");
  await row.waitFor();
  await open();
  await menu.getByRole("menuitem", { name: "Open task" }).click();
  await page.locator(".task-bar h1", { hasText: "Contextual work" }).waitFor();
});
