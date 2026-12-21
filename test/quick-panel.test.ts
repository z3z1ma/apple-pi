import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const shortcut = (page: Page) =>
  page.evaluate(() => !dispatchEvent(new Event("apple-pi-quick-panel", { cancelable: true })));

async function setup() {
  const host = await startHost(tempDir("quick-state-"), tempDir("quick-work-"), scriptedProvider({ Mira: [] }).faux);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(10000);
  return { host, server, page };
}

test("browser workspaces neither advertise nor respond to the macOS shortcut", async () => {
  const { server, page } = await setup();
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  assert.equal(await page.getByText("Global shortcut").count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(await shortcut(page), false);
  assert.equal(await page.locator("dialog.sheet[open]").count(), 0);
});

test("desktop shortcut reuses Needs you, preserves drafts, and only returns focus for explicit close", async () => {
  const { host, server, page } = await setup();
  const commands: string[] = [];
  await page.exposeFunction("quickCommand", (command: string) => {
    commands.push(command);
    if (command === "enable" && commands.filter((c) => c === "enable").length === 1) return "conflict";
    return command === "enable" ? "enabled" : "disabled";
  });
  await page.addInitScript(() => {
    const bridge = { postMessage: (window as Window & { quickCommand?: unknown }).quickCommand };
    Object.defineProperty(window, "webkit", { value: { messageHandlers: { applePiQuickPanel: bridge } } });
  });
  await host.call("Mira", "elicit", { title: "Where next?" });
  await page.goto(server.launch());
  const settings = page.getByRole("dialog", { name: "Settings" });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const toggle = settings.getByRole("checkbox", { name: /Open Needs you/ });
  await toggle.click();
  await settings.getByText(/already in use/).waitFor();
  assert.equal(await toggle.isChecked(), false);
  await toggle.click();
  await settings.locator("input:checked").and(toggle).waitFor();
  assert.equal(await shortcut(page), false, "do not cover another dialog");
  await settings.getByRole("button", { name: "Done" }).click();

  assert.equal(await shortcut(page), true);
  const sheet = page.getByRole("dialog", { name: "Needs you" });
  const answer = sheet.getByRole("textbox", { name: "Your answer", exact: true });
  await answer.fill("Not submitted");
  assert.equal(await shortcut(page), false, "another press never steps through the queue");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await answer.waitFor({ state: "detached" });
  assert.equal(host.store.elicitations.pending().length, 1);
  assert.equal(await shortcut(page), true);
  assert.equal(await answer.inputValue(), "Not submitted");
  await sheet.getByText("Ask Mira to investigate").click();
  await sheet.getByRole("button", { name: "Open Mira’s conversation" }).click();
  await sheet.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await toggle.uncheck();
  assert.deepEqual(commands, ["status", "enable", "enable", "return", "stay", "disable"]);
  assert.equal(host.store.elicitations.pending().length, 1);
});
