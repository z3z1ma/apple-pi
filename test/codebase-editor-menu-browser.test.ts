import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { webkit, type Locator, type Page } from "playwright-core";
import { launchBrowser, say, scriptedProvider, serve, settled, startHost, tempDir, until } from "./harness.ts";

const path = "sample.txt";
const initial = "alpha code\nbeta code\ngamma code\n";
const setup = async () => {
  const cwd = tempDir("codebase-menu-work-");
  writeFileSync(join(cwd, path), initial);
  const host = await startHost(tempDir("codebase-menu-state-"), cwd, scriptedProvider({ Mira: [say("Ready.")] }).faux);
  await host.call(null, "send", { to: ["Mira"], message: "Prepare a review." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const url = new URL(server.launch());
  url.pathname = "/files";
  url.searchParams.set("file", path);
  return { cwd, url };
};

async function textIs(line: Locator, text: string) {
  await until(async () => (await line.textContent()) === text, `editor has ${JSON.stringify(text)}`);
}

async function assertEditorFocus(page: Page) {
  await until(
    () =>
      page.evaluate(
        () => document.activeElement?.shadowRoot?.activeElement?.matches("[contenteditable=true]") ?? false,
      ),
    "focus returned to code input",
  );
}

const engines = process.env.APPLE_PI_TEST_WEBKIT ? (["chromium", "webkit"] as const) : (["chromium"] as const);

for (const engine of engines)
  test(`Codebase line actions target the selection or clicked line (${engine})`, async () => {
    const { cwd, url } = await setup();
    const browser = await (engine === "chromium" ? launchBrowser() : webkit.launch());
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.setDefaultTimeout(6000);
      await page.goto(url.href);
      const pane = page.getByRole("tabpanel", { name: path });
      const line = (number: number) => pane.locator(`.codebase-editor [data-line="${number}"]`);
      const composer = page.locator(".composer textarea");
      const text = pane.getByRole("textbox", { name: path });
      const fileRef = `file:${join(cwd, path)}@sha256:${createHash("sha256").update(initial).digest("hex")}`;
      const contexts = pane.locator(".codebase-line-menu");
      const noMenu = () => contexts.waitFor({ state: "hidden" });

      const menuForLine = (number: number) => pane.getByRole("menu", { name: `Line ${number}`, exact: true });
      const rightClick = (number: number) => line(number).click({ button: "right", position: { x: 16, y: 8 } });
      const beginLine = async (number: number) => {
        await pane.locator(`.codebase-editor [data-column-number="${number}"]`).click({ button: "right" });
        await menuForLine(number).getByRole("menuitem", { name: "Go to Line Start", exact: true }).click();
        await assertEditorFocus(page);
      };
      await text.waitFor();
      await rightClick(2);
      const lineMenu = menuForLine(2);
      await lineMenu.waitFor();
      const copy = lineMenu.getByRole("menuitem", { name: "Copy Line", exact: true });
      assert.ok(await copy.evaluate((button) => button === document.activeElement));
      await page.keyboard.press("End");
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Select Line");
      await page.keyboard.press("ArrowDown");
      assert.ok(await copy.evaluate((button) => button === document.activeElement));
      await page.keyboard.press("Escape");
      await noMenu();

      // A selection ending just before the first column of line 3 cites lines 1–2.
      await beginLine(1);
      await page.keyboard.press("Shift+ArrowDown");
      await page.keyboard.press("Shift+ArrowDown");
      const trigger = pane.getByRole("button", { name: "Selected line actions" });
      await trigger.waitFor();
      const [action, selected] = await Promise.all([trigger.boundingBox(), line(2).boundingBox()]);
      assert.ok(action && selected && action.y >= selected.y + selected.height, "line actions clear the selected text");
      await rightClick(1);
      const selectionMenu = pane.getByRole("menu", { name: "Lines 1–2", exact: true });
      await selectionMenu.waitFor();
      await page.keyboard.press("Escape");
      await noMenu();
      await assertEditorFocus(page);
      await page.keyboard.press("Shift+F10");
      await selectionMenu.waitFor();
      if (engine === "chromium") {
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await selectionMenu.getByRole("menuitem", { name: "Copy Exact Reference", exact: true }).click();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${fileRef}#L1-L2`);
        await page.keyboard.press("Shift+F10");
      }
      await selectionMenu.getByRole("menuitem", { name: "Discuss Lines", exact: true }).click();
      const chip = page.locator(`.composer .refs-row button[data-ref="${fileRef}#L1-L2"]`);
      await chip.waitFor();
      assert.ok(await composer.evaluate((input) => input === document.activeElement));
      await noMenu();

      // Explicit Cut goes through Pierre's actual editing history; draft menus hide exact citations.
      await beginLine(2);
      await page.keyboard.press("Shift+ArrowRight");
      await page.keyboard.press("Shift+ArrowRight");
      await page.keyboard.press("Shift+F10");
      await lineMenu.getByRole("menuitem", { name: "Cut Selection", exact: true }).click();
      await textIs(line(2), "ta code");
      await assertEditorFocus(page);
      await page.keyboard.press("Shift+F10");
      await lineMenu.waitFor();
      assert.equal(await lineMenu.getByRole("group", { name: "Saved reference" }).count(), 0);
      await lineMenu.getByRole("menuitem", { name: "Undo" }).click();
      await textIs(line(2), "beta code");
      assert.equal(await text.count(), 1);

      // Opening elsewhere in the selected row is still a single clicked-line action.
      await line(2).click({ button: "right", position: { x: 160, y: 8 } });
      await lineMenu.waitFor();
      assert.equal(await lineMenu.getByRole("menuitem", { name: "Cut Selection", exact: true }).count(), 0);
      await lineMenu.getByRole("menuitem", { name: "Go to Line Start", exact: true }).click();
      await assertEditorFocus(page);
      await page.keyboard.insertText("prefix ");
      await textIs(line(2), "prefix beta code");

      await diffActionsAreScoped(pane, page);

      // Native context behavior remains outside the code surface.
      await page.getByRole("button", { name: "Open composer", exact: true }).click();
      await composer.click({ button: "right" });
      await noMenu();
    } finally {
      await browser.close();
    }
  });

async function diffActionsAreScoped(pane: Locator, page: Page) {
  await pane.getByRole("button", { name: "Save", exact: true }).click();
  await pane.getByText("Saved", { exact: true }).waitFor();
  await pane.getByRole("button", { name: "Compare", exact: true }).click();
  const layer = pane.locator(".codebase-line-menu");
  const deleted = pane.locator('.codebase-editor-diff [data-line-type="change-deletion"][data-column-number="2"]');
  await deleted.click({ button: "right" });
  await layer.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  const added = pane.locator('.codebase-editor-diff [data-line-type="change-addition"][data-column-number="2"]');
  await added.click({ button: "right" });
  const lineMenu = pane.getByRole("menu", { name: "New file · Line 2", exact: true });
  await lineMenu.getByRole("menuitem", { name: "Copy Exact Reference", exact: true }).waitFor();
  assert.equal(await lineMenu.getByRole("menuitem", { name: "Cut Selection" }).count(), 0);
  await page.keyboard.press("Escape");
  await layer.waitFor({ state: "hidden" });
}
