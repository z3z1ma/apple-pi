import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

async function checkPanelFrame(page: Page) {
  await until(
    () =>
      page.evaluate(() => {
        const body = document.querySelector(".body")?.getBoundingClientRect();
        const panel = document.querySelector(".body > .panel")?.getBoundingClientRect();
        const score = document.querySelector(".app > .score")?.getBoundingClientRect();
        const app = document.querySelector(".app")?.getBoundingClientRect();
        if (!body || !panel || !score || !app) return false;
        return [
          panel.height > 0,
          Math.abs(body.top - score.bottom) <= 2,
          Math.abs(panel.top - body.top) <= 2,
          Math.abs(panel.bottom - app.bottom) <= 2,
          Math.abs(panel.left - body.left) <= 2,
          Math.abs(panel.right - body.right) <= 2,
        ].every(Boolean);
      }),
    "the narrow side panel fills the usable height and width below the host chrome",
  );
}

async function checkPopup(popup: Locator, height: number) {
  await until(
    () =>
      popup.evaluate((surface, limit) => {
        const body = surface.closest(".body")?.getBoundingClientRect();
        const card = surface.getBoundingClientRect();
        const draft = surface.querySelector("textarea");
        if (!body || !draft || card.width <= 0 || card.height <= 0) return false;
        const { x, y, width, height } = draft.getBoundingClientRect();
        return (
          card.top >= body.top - 2 &&
          card.bottom <= Math.min(body.bottom, limit) + 2 &&
          card.left >= body.left - 2 &&
          card.right <= body.right + 2 &&
          document.elementFromPoint(x + width / 2, y + height / 2) === draft
        );
      }, height),
    `the composer is bounded by the body and its textarea is reachable at app height ${height}px`,
  );
}

test("narrow Codebase floats one touch composer across files and retained side tabs", async () => {
  const cwd = tempDir("codebase-mobile-work-");
  writeFileSync(join(cwd, "README.md"), "Shared handoff\n");
  const { faux } = scriptedProvider({ Mira: [say("I can review this.")], Kit: [say("Ready when needed.")] });
  const host = await startHost(tempDir("codebase-mobile-state-"), cwd, faux);
  await send(host, "Mira", "Review with me.");
  await host.call(null, "spawn", { name: "Kit", message: "Stand by." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Agents and tasks" }).click();
  await page.getByRole("region", { name: "Go to" }).getByRole("button", { name: "Codebase", exact: true }).click();

  const code = page.getByRole("region", { name: "Codebase", exact: true });
  await code.locator('[data-item-path="README.md"]').click();
  const file = code.getByRole("tabpanel", { name: "README.md" });
  await file.getByRole("textbox", { name: "README.md" }).waitFor();
  await code.getByRole("button", { name: "Open Mira beside editor" }).click();
  const side = page.getByRole("complementary", { name: "Side panel" });
  const tabs = side.getByRole("tablist", { name: "Side views" });
  const mira = tabs.getByRole("tab", { name: "Mira" });
  const reading = side.getByText("I can review this.", { exact: true });
  const launcher = page.getByRole("button", { name: "Open composer", exact: true });
  const hide = page.getByRole("button", { name: "Hide composer", exact: true });
  const popup = page.getByRole("region", { name: "Writing panel" });
  const composer = page.locator('form[aria-label="Codebase composer"]');
  const message = composer.locator("textarea");
  const text = "Please look at this handoff.";
  await reading.waitFor();
  await code.waitFor({ state: "hidden" });
  await launcher.waitFor();
  await message.waitFor({ state: "hidden" });
  await checkPanelFrame(page);
  await launcher.tap();
  await message.waitFor();
  await until(
    () => message.evaluate((element) => element === document.activeElement),
    "tap opens and focuses the draft",
  );
  await message.fill(text);
  await composer.locator('.recipient[data-name="Mira"]').waitFor();
  // Mark the actual node, not merely its value: remounting and loading a draft
  // from storage would preserve text but lose transient state like selection.
  await message.evaluate((element) => element.setAttribute("data-test-same-draft", "yes"));
  await checkPanelFrame(page);
  await checkPopup(popup, 844);
  await until(
    () =>
      reading.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }),
    "the conversation can still be read above the open composer",
  );

  // Switch to the editor without closing any tab, then open a second side view.
  const back = side.getByRole("button", { name: "Return to code" });
  await back.click();
  await side.waitFor({ state: "hidden" });
  await file.waitFor();
  await message.waitFor();
  assert.equal(await message.inputValue(), text);
  assert.equal(await message.getAttribute("data-test-same-draft"), "yes");
  await code.getByRole("button", { name: "Changes", exact: true }).click();
  const changes = tabs.getByRole("tab", { name: /Changes/i });
  await changes.waitFor();
  await mira.waitFor();
  await checkPanelFrame(page);
  await back.click();
  await side.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Return to side panel" }).click();
  await changes.waitFor();
  assert.equal(await changes.getAttribute("aria-selected"), "true", "the active side tab was retained");
  await mira.click();
  await reading.waitFor();
  await hide.tap();
  await message.waitFor({ state: "hidden" });
  assert.equal(await message.getAttribute("data-test-same-draft"), "yes", "hiding keeps the original textarea mounted");
  await checkPanelFrame(page);

  await page.setViewportSize({ width: 320, height: 560 });
  await launcher.tap();
  await checkPopup(popup, 560);
  assert.equal(await message.inputValue(), text);
  assert.equal(await message.getAttribute("data-test-same-draft"), "yes");

  // This is the value the app uses when a software keyboard shrinks the visual viewport.
  await page.evaluate(() => document.documentElement.style.setProperty("--app-height", "280px"));
  await checkPanelFrame(page);
  await checkPopup(popup, 280);
  await message.tap();
  await page.evaluate(() => document.documentElement.style.removeProperty("--app-height"));

  // Code-only is a small-screen presentation, never a hidden desktop pane.
  await back.click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await file.waitFor();
  await side.waitFor();
  assert.equal(await back.count(), 0, "the mobile return action is not in the desktop accessibility tree");
  await message.waitFor();
  assert.equal(await message.getAttribute("data-test-same-draft"), "yes");
  assert.equal(await message.inputValue(), text);
});

test("narrow Codebase finder switches scopes and opens a result without a preview pane", async () => {
  const cwd = tempDir("codebase-mobile-finder-work-");
  writeFileSync(join(cwd, "README.md"), "Some text\n");
  const host = await startHost(tempDir("codebase-mobile-finder-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 320, height: 560 }, hasTouch: true });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Agents and tasks" }).tap();
  await page.getByRole("button", { name: "Codebase", exact: true }).tap();
  const code = page.getByRole("region", { name: "Codebase", exact: true });
  await code.getByRole("button", { name: /Search text/ }).tap();
  const content = page.getByRole("dialog", { name: "Search in Files" });
  await content.getByRole("button", { name: "File names" }).tap();
  const files = page.getByRole("dialog", { name: "Find file" });
  await page.evaluate(() => document.documentElement.style.setProperty("--app-height", "280px"));
  await files.getByRole("combobox").fill("readme");
  const result = files.getByRole("option", { name: "README.md" });
  await result.waitFor();
  assert.equal(await files.getByRole("complementary").count(), 0);
  const bounds = (await files.boundingBox())!;
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320);
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 280);
  await result.tap();
  await files.waitFor({ state: "hidden" });
  const buffer = code.getByRole("tabpanel", { name: "README.md" });
  await buffer.waitFor();
  const explorer = code.getByRole("region", { name: "Project files" });
  assert.equal(await explorer.isVisible(), false);
  await code.getByRole("tab", { name: "README.md" }).press("Delete");
  await buffer.waitFor({ state: "hidden" });
  await explorer.waitFor();
  await code.getByRole("button", { name: "File explorer" }).and(code.locator(":focus")).waitFor();
});
