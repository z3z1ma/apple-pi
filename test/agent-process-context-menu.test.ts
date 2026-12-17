import assert from "node:assert/strict";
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

test("agent cards and machine processes reuse the existing actions in pointer menus", async () => {
  const { faux } = scriptedProvider({
    Mira: [call("monitor", { command: "sleep 60" }), say("Monitoring."), say("Cancelled.")],
  });
  const host = await startHost(tempDir("process-menu-state-"), tempDir("process-menu-work-"), faux);
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "Start a monitor");
  await settled(host);
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launchAt("/floor"));
  const desk = page.locator('.desk[data-name="Mira"]');
  await desk.click({ button: "right" });
  const agentMenu = page.locator(".agent-context-menu:popover-open");
  await agentMenu.getByRole("menuitem", { name: "Write to Mira" }).waitFor();
  await agentMenu.getByRole("menuitem", { name: /^Pin\b/ }).click();
  await desk.click({ button: "right" });
  await agentMenu.getByRole("menuitem", { name: /^Unpin\b/ }).waitFor();
  await page.keyboard.press("Escape");
  await agentMenu.waitFor({ state: "hidden" });
  const rail = page.locator('nav button.trajectory[data-name="Mira"]');
  await rail.hover();
  const card = page.locator(".agent-card:popover-open");
  await card.waitFor();
  assert.ok(await card.getByRole("button", { name: "Leave", exact: true }).isDisabled());
  await card.locator(".card-h").click({ button: "right" });
  await agentMenu.getByRole("menuitem", { name: "Write to Mira" }).click();
  await page.waitForURL(/\/agent\/Mira/);
  const command = page.locator(".machine .proc.command", { hasText: "sleep 60" });
  await command.click({ button: "right" });
  const processMenu = page.locator(".process-menu:popover-open");
  await processMenu.getByRole("menuitem", { name: "Cancel command" }).click();
  await until(() => host.state().commands.length === 0, "monitor cancelled");
  await page.getByRole("button", { name: "Open terminal or browser" }).click();
  await page.getByRole("menuitem", { name: "Open terminal", exact: true }).click();
  await page.waitForURL(/\/terminal\//);
  const terminal = page.locator(".machine .proc.terminal");
  await terminal.click({ button: "right" });
  await processMenu.getByRole("menuitem", { name: "Hang up" }).click();
  const confirm = page.locator("dialog.confirm[open]");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  assert.equal(host.state().terminals.length, 1);
  await terminal.click({ button: "right" });
  await processMenu.getByRole("menuitem", { name: "Hang up" }).click();
  await confirm.getByRole("button", { name: "Hang up" }).click();
  await until(() => host.state().terminals.length === 0, "terminal hung up");
});
