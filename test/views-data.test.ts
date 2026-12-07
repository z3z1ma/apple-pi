import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

test("a workspace dashboard lists commands from SQL, sorts them, shows the selected one's detail and opens its entry", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "echo zebra" }), call("bash", { command: "echo apple; exit 2" }), call("bash", { command: "echo mango" }), call("start", { name: "Sol", message: "Join." }), say("Done.")],
    Sol: [say("Here.")],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "create_task", { goal: "Watch the workspace", path: dir });
  mkdirSync(join(dir, "instruments"), { recursive: true });
  copyFileSync(join(import.meta.dirname, "fixtures", "views", "dashboard.json"), join(dir, "instruments", "dashboard.json"));
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await send(host, "Mira", "Run the three checks.");
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await page.locator("nav button.task", { hasText: "Watch the workspace" }).click();
    await page.locator(".instruments button", { hasText: "dashboard.json" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const table = canvas.locator(".view-table");
    const commands = () => table.locator("tbody tr td:nth-child(2)").allInnerTexts();

    await table.locator("tbody tr").nth(2).waitFor();
    assert.deepEqual(await commands(), ["echo mango", "echo apple; exit 2", "echo zebra"], "rows come from SQL in its order");
    assert.equal(await table.locator("tbody tr", { hasText: "echo apple" }).locator('.state-word[data-tone="failed"]').innerText(), "exit 2");
    await canvas.locator(".view-list li", { hasText: "Sol" }).waitFor();
    await canvas.locator(".board-column", { hasText: "draft" }).locator(".card", { hasText: "Watch the workspace" }).waitFor();
    assert.equal(await canvas.locator(".timeline .lane", { hasText: "Mira" }).locator(".span").count(), 3);

    await table.getByRole("button", { name: "command" }).click();
    assert.deepEqual(await commands(), ["echo apple; exit 2", "echo mango", "echo zebra"], "a column head sorts");
    await table.getByRole("button", { name: "command" }).click();
    assert.deepEqual(await commands(), ["echo zebra", "echo mango", "echo apple; exit 2"], "again, descending");
    await table.locator("input[type=search]").fill("apple");
    assert.deepEqual(await commands(), ["echo apple; exit 2"], "the filter narrows rows");
    await table.locator("input[type=search]").fill("");

    assert.equal(await canvas.getByText("No command selected.").count(), 1);
    const row = table.locator("tbody tr", { hasText: "echo mango" });
    await row.click();
    assert.equal(await row.getAttribute("aria-selected"), "true");
    await canvas.locator(".view-md code", { hasText: "echo mango" }).waitFor();
    await canvas.locator(".view-facts div", { hasText: /^state\s*exit 0$/ }).waitFor();
    assert.equal(await canvas.getByText("No command selected.").count(), 0);
    assert.match(page.url(), /dashboard\.json/, "a first click only selects");

    const entry = rows(stateDir, "SELECT e.id FROM commands c JOIN entries e ON e.trajectory_id = c.trajectory_id AND e.role = 'assistant', json_each(e.entry, '$.message.content') b WHERE json_extract(b.value, '$.id') = c.call_id AND c.command = 'echo mango'")[0][0];
    await row.click();
    await page.waitForURL(new RegExp(`Mira.*${entry}`), { timeout: 5000 });
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
