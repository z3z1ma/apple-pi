import assert from "node:assert/strict";
import { test } from "node:test";
import {
  call,
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
} from "./harness.ts";

const viewport = { width: 1440, height: 900 };

test("snooze defers unread navigation without marking read, and a request overrides it", async () => {
  const scripts = {
    Mira: [say("Report ready"), call("send", { request: "human", message: "Need your answer" }), say("Asked")],
    Sol: [say("Another report")],
  };
  const host = await startHost(tempDir("snooze-state-"), tempDir("snooze-work-"), scriptedProvider(scripts).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Report");
    await host.call(null, "start", { name: "Sol", message: "Report" });
    await settled(host);
    const page = await browser.newPage({ viewport });
    const url = new URL(server.launch());
    url.pathname = "/timeline";
    await page.clock.install();
    await page.goto(url.toString());
    const mira = page.locator('.rail button.trajectory[data-name="Mira"]');
    const menu = () => page.getByRole("button", { name: "More for Mira" }).click();
    await mira.locator(".unread").waitFor();
    const unread = await mira.locator(".unread").innerText();
    await menu();
    await page.getByRole("menuitem", { name: /Snooze for an hour/ }).click();
    await mira.and(page.locator('[data-snoozed="true"]')).waitFor();
    assert.equal(await mira.locator(".unread").innerText(), unread);
    await page.reload();
    await mira.and(page.locator('[data-snoozed="true"]')).waitFor();
    await page.clock.fastForward(60 * 60 * 1000 + 30_000);
    await mira.and(page.locator('[data-snoozed="false"]')).waitFor();
    assert.equal(await mira.locator(".unread").innerText(), unread);
    await menu();
    await page.getByRole("menuitem", { name: /Snooze until a time/ }).click();
    await page
      .getByRole("dialog", { name: "Snooze until a time" })
      .getByRole("button", { name: "Snooze", exact: true })
      .click();
    await mira.and(page.locator('[data-snoozed="true"]')).waitFor();
    await page.keyboard.press("u");
    await page.waitForURL("**/agent/Sol");
    await send(host, "Mira", "Check again");
    await settled(host);
    await mira.and(page.locator('[data-snoozed="false"]')).waitFor();
    await page.locator(".needs .need").filter({ hasText: "Mira" }).waitFor();
    await menu();
    assert.equal(await page.getByRole("menuitem", { name: /Snooze for an hour/ }).isDisabled(), true);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("rail drop attaches to an unsent addressed draft, F6 remembers controls, and archive undo restores visibility", async () => {
  const stateDir = tempDir("polish-state-");
  const host = await startHost(stateDir, tempDir("polish-work-"), scriptedProvider({ Mira: [say("Hello")] }).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Start");
    await settled(host);
    const messages = rows(stateDir, "SELECT id FROM messages").length;
    const page = await browser.newPage({ viewport });
    const url = new URL(server.launch());
    url.pathname = "/timeline";
    await page.goto(url.toString());
    const mira = page.locator('.rail button.trajectory[data-name="Mira"]');
    await mira.waitFor();
    const transfer = await page.evaluateHandle(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(["a report"], "report.txt", { type: "text/plain" }));
      return dt;
    });
    await mira.dispatchEvent("dragover", { dataTransfer: transfer });
    await mira.dispatchEvent("drop", { dataTransfer: transfer });
    await page.waitForURL("**/agent/Mira");
    await page.locator(".composer-attachment", { hasText: "report.txt" }).waitFor();
    assert.equal(rows(stateDir, "SELECT id FROM messages").length, messages);
    await page.locator("form.composer textarea").fill("Keep my draft");
    const filter = page.getByRole("searchbox", { name: "Filter agents" });
    await filter.focus();
    await page.keyboard.press("F6");
    assert.equal(await page.locator(".main .log").evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press("F6");
    assert.equal(await page.locator("form.composer textarea").evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press("F6");
    assert.equal(await filter.evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press("Shift+F6");
    assert.equal(await page.locator("form.composer textarea").evaluate((el) => el === document.activeElement), true);
    assert.equal(await page.locator("form.composer textarea").inputValue(), "Keep my draft");

    await page.getByRole("button", { name: "More for Mira" }).click();
    await page.getByRole("menuitem", { name: "Open in split" }).click();
    const panel = page.locator("aside.panel");
    await panel.waitFor();
    await page.locator("form.composer textarea").focus();
    await page.keyboard.press("F6");
    assert.equal(await panel.evaluate((el) => el.contains(document.activeElement)), true);
    await page.keyboard.press("F6");
    assert.equal(await page.locator(".rail").evaluate((el) => el.contains(document.activeElement)), true);
    await page.getByRole("button", { name: "Close Mira tab" }).click();
    await page.getByRole("button", { name: "More for Mira" }).click();
    await page.getByRole("menuitem", { name: /Archive/ }).click();
    await mira.waitFor({ state: "detached" });
    await page.locator(".presentation-undo").getByRole("button", { name: "Undo", exact: true }).click();
    await mira.waitFor();
    assert.equal(rows(stateDir, "SELECT id FROM messages").length, messages);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
