import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";
import type { Locator, Page } from "playwright-core";

async function menuItems(menu: Locator) {
  await menu.waitFor();
  const items = menu.getByRole("menuitem");
  for (const item of await items.all()) assert.ok((await item.locator("small").innerText()).trim());
  return items.allTextContents();
}

async function closeMenu(page: Page, menu: Locator) {
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
}

async function rightClick(page: Page, target: Locator, menu: Locator, edge = false) {
  await target.scrollIntoViewIfNeeded();
  const rect = (await target.boundingBox())!;
  const x = Math.round(rect.x + (edge ? rect.width - 4 : rect.width / 2));
  const y = Math.round(rect.y + rect.height / 2);
  await page.mouse.click(x, y, { button: "right" });
  await menu.waitFor();
  await page.waitForFunction(
    ({ x, y }) => {
      const open = document.querySelector<HTMLElement>("[data-context-menu]:popover-open");
      if (!open) return false;
      const box = open.getBoundingClientRect();
      return (
        Math.abs(box.x - Math.max(4, Math.min(x, innerWidth - box.width - 4))) <= 5 &&
        Math.abs(box.y - Math.max(4, Math.min(y, innerHeight - box.height - 4))) <= 5
      );
    },
    { x, y },
    { timeout: 2000 },
  );
  assert.equal(await menu.getAttribute("data-context-menu"), "true");
  const location = (await menu.boundingBox())!;
  const viewport = page.viewportSize()!;
  assert.ok(location.x >= 0 && location.y >= 0);
  assert.ok(location.x + location.width <= viewport.width + 1);
  assert.ok(location.y + location.height <= viewport.height + 1);
  assert.ok(Math.abs(location.x - Math.min(x, viewport.width - location.width - 4)) <= 5);
  assert.ok(Math.abs(location.y - Math.min(y, viewport.height - location.height - 4)) <= 5);
}

test("right click opens the same conversation and agent rail menus as their More buttons", async () => {
  const { faux } = scriptedProvider({ Mira: [say("First answer."), say("Second answer.")] });
  const host = await startHost(tempDir("menu-state-"), tempDir("menu-work-"), faux);
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "First question.");
  await settled(host);
  await send(host, "Mira", "Second question.");
  await settled(host);
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  const row = page.locator('nav button.trajectory[data-name="Mira"]');
  await row.click();
  const log = page.locator(".log");
  const first = log.locator("article.entry", { hasText: "First answer." });
  const second = log.locator("article.entry", { hasText: "Second answer." });
  const entryMenu = page.locator("#entry-menu:popover-open");
  await first.hover();
  await first.getByRole("button", { name: "More actions" }).click();
  const ordinary = await menuItems(entryMenu);
  assert.ok(ordinary.some((item) => item.includes("Rewind to here")));
  const label = await entryMenu.locator(".label").innerText();
  await closeMenu(page, entryMenu);
  const prose = first.locator(".said p", { hasText: "First answer." });
  const quoteMenu = page.locator(".quote-tools:popover-open");
  // Clicking a word must not select it or open the text-selection toolbar.
  await prose.click({ button: "right", position: { x: 10, y: 8 } });
  await entryMenu.waitFor();
  assert.equal(await page.evaluate(() => getSelection()?.toString()), "");
  await quoteMenu.waitFor({ state: "hidden" });
  await closeMenu(page, entryMenu);
  // A deliberate selection still offers the Side-Thread toolbar. Secondary click
  // over that highlight opens selection actions, not the entry-wide menu.
  await prose.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
  });
  await quoteMenu.getByRole("button", { name: "Side-Thread" }).waitFor();
  const selected = page.locator(".evidence-menu:popover-open");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await prose.click({ button: "right", position: { x: 10, y: 8 } });
  await selected.waitFor();
  await quoteMenu.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => getSelection()?.toString()), "First answer.");
  assert.equal(await entryMenu.count(), 0);
  assert.ok((await menuItems(selected)).some((item) => item.includes("Side-Thread")));
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await selected.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "First answer.");
  assert.equal(await page.evaluate(() => getSelection()?.toString()), "First answer.");
  await first.focus();
  await page.keyboard.press("Shift+F10");
  await selected.waitFor();
  await closeMenu(page, selected);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await rightClick(page, first.locator(".bd"), entryMenu);
  assert.deepEqual(await menuItems(entryMenu), ordinary);
  assert.equal(await entryMenu.locator(".label").innerText(), label);
  await rightClick(page, second.locator(".bd"), entryMenu, true);
  assert.notEqual(await entryMenu.locator(".label").innerText(), label);
  await closeMenu(page, entryMenu);
  await second.hover();
  await second.getByRole("button", { name: "More actions" }).click();
  await entryMenu.waitFor();
  assert.equal(await entryMenu.getAttribute("data-context-menu"), null);
  await closeMenu(page, entryMenu);

  const railMenu = page.locator(`nav #more-${host.store.trajectory("Mira")!.id}:popover-open`);
  await row.hover();
  await page.getByRole("button", { name: "More for Mira" }).click();
  const agentOptions = await menuItems(railMenu);
  assert.ok(agentOptions.some((item) => item.includes("Archive")));
  await closeMenu(page, railMenu);
  await rightClick(page, row, railMenu);
  assert.deepEqual(await menuItems(railMenu), agentOptions);
  await railMenu.getByRole("menuitem", { name: /Pin/ }).click();
  await railMenu.waitFor({ state: "hidden" });
  await row.hover();
  await page.getByRole("button", { name: "More for Mira" }).click();
  await railMenu.getByRole("menuitem", { name: /Unpin/ }).waitFor();
  assert.equal(await railMenu.getAttribute("data-context-menu"), null);
});
