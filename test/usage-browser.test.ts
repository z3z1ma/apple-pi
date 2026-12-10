import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

test("the spend meter opens recorded usage, changes grouping and period, and refreshes explicitly", async () => {
  const host = await startHost(
    tempDir("usage-browser-"),
    tempDir("usage-work-"),
    scriptedProvider({ Mira: [say("one"), say("two")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  await send(host, "Mira", "first");
  await settled(host);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: /Spend.*usage history/ }).click();
  const dialog = page.getByRole("dialog", { name: "Usage history" });
  await dialog.getByRole("rowheader", { name: "Mira", exact: true }).waitFor();
  const row = dialog.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Mira", exact: true }) });
  assert.equal(await row.getByRole("cell").nth(1).innerText(), "1");
  await dialog.getByLabel("Group by").selectOption("task");
  await dialog.getByRole("rowheader", { name: "No task", exact: true }).waitFor();
  await dialog.getByLabel("Period").selectOption("all");
  await dialog.getByLabel("Group by").selectOption("model");
  await dialog.getByRole("columnheader", { name: "Model", exact: true }).waitFor();
  assert.equal(await dialog.getByRole("rowheader", { name: "No task", exact: true }).count(), 0);
  await dialog.getByLabel("Group by").selectOption("agent");
  await row.waitFor();
  await send(host, "Mira", "second");
  await settled(host);
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await until(
    async () => (await row.count()) > 0 && (await row.getByRole("cell").nth(1).innerText()) === "2",
    "refreshed response count",
  );
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
});
