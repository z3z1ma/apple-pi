import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

const geometryTolerance = 2;

async function checkFullHeight(page: Page) {
  await until(
    () =>
      page.evaluate((tolerance) => {
        const main = document.querySelector<HTMLElement>('.main[data-place="codebase"]');
        if (!main) return false;
        const files = main.querySelector("file-tree-container")?.getBoundingClientRect();
        const code = main.querySelector(".codebase-editor")?.getBoundingClientRect();
        const footer = main.querySelector(".codebase-buffer-foot")?.getBoundingClientRect();
        if (!files || !code || !footer) return false;
        const frame = main.getBoundingClientRect();
        return [
          files.width > 0,
          files.right <= code.left + tolerance,
          Math.abs(files.bottom - frame.bottom) <= tolerance,
          code.height > 0,
          Math.abs(code.bottom - footer.top) <= tolerance,
          Math.abs(footer.bottom - frame.bottom) <= tolerance,
          main.scrollWidth <= main.clientWidth + tolerance,
        ].every(Boolean);
      }, geometryTolerance),
    "the tree and editor reach the bottom (including the editor's status footer), without a composer track",
  );
}

async function checkLineHit(editor: Locator, line: Locator) {
  await editor.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await checkHit(line, "the last scrolled line is reachable with the composer closed", 5);
}

async function checkHit(locator: Locator, description: string, offset?: number) {
  await until(
    () =>
      locator.evaluate((element, x) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        const root = element.getRootNode() as Document | ShadowRoot;
        return element.contains(root.elementFromPoint(left + (x ?? width / 2), top + height / 2));
      }, offset),
    description,
  );
}

async function checkReadingColumn(page: Page) {
  await until(
    () =>
      page.evaluate((tolerance) => {
        const body = document.querySelector(".body")?.getBoundingClientRect();
        const score = document.querySelector(".app > .score")?.getBoundingClientRect();
        const panel = document.querySelector(".body > .panel")?.getBoundingClientRect();
        const rail = document.querySelector('nav[aria-label="Places"]')?.getBoundingClientRect();
        if (!body || !score || !panel || !rail) return false;
        return [
          rail.width > 0,
          Math.abs(rail.right - panel.left) <= tolerance,
          Math.abs(body.top - score.bottom) <= tolerance,
          Math.abs(panel.top - body.top) <= tolerance,
          Math.abs(panel.bottom - body.bottom) <= tolerance,
          Math.abs(rail.bottom - body.bottom) <= tolerance,
          Math.abs(panel.right - body.right) <= tolerance,
        ].every(Boolean);
      }, geometryTolerance),
    "the retained panel fills the reading column next to the rail, below the actual host chrome",
  );
}

async function dragLauncher(page: Page, launcher: Locator) {
  const before = (await launcher.boundingBox())!;
  const x = before.x + before.width / 2;
  const y = before.y + before.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 340, y - 140, { steps: 8 });
  await page.mouse.up();
  await until(async () => {
    const after = await launcher.boundingBox();
    return Boolean(after && after.x < before.x - 250 && after.y < before.y - 90);
  }, "dragging relocates the launcher instead of pinning the composer");
}

test("Codebase floats a movable composer without reserving space in its reading surfaces", async () => {
  const cwd = tempDir("codebase-layout-work-");
  mkdirSync(join(cwd, "src"));
  const lines = Array.from({ length: 96 }, (_, i) => `export const entry${i} = ${i};`);
  writeFileSync(join(cwd, "src", "catalog.ts"), `${lines.join("\n")}\n`);
  const { faux } = scriptedProvider({ Mira: [say("Ready to review.")], Kit: [say("Standing by.")] });
  const host = await startHost(tempDir("codebase-layout-state-"), cwd, faux);
  await send(host, "Mira", "Ready to review?");
  await host.call(null, "spawn", { name: "Kit", message: "Stand by." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Codebase", exact: true }).click();
  const code = page.getByRole("region", { name: "Codebase", exact: true });
  await code.locator('[data-item-path="src/"]').click();
  await code.locator('[data-item-path="src/catalog.ts"]').click();
  const editor = code.locator(".codebase-editor");
  const textbox = code.getByRole("textbox", { name: "src/catalog.ts" });
  const firstLine = editor.locator('[data-line="1"]');
  const lastLine = editor.locator(`[data-line="${lines.length}"]`);
  const body = page.locator('.body[data-place="codebase"]');
  const launcher = body.getByRole("button", { name: "Open composer", exact: true });
  const composer = body.locator('form[aria-label="Codebase composer"]');
  const draft = composer.locator("textarea");
  const hide = body.getByRole("button", { name: "Hide composer", exact: true });
  await firstLine.waitFor();
  await launcher.waitFor();
  assert.equal(await launcher.getAttribute("aria-expanded"), "false");
  await draft.waitFor({ state: "hidden" });
  const [frame, initial] = await Promise.all([body.boundingBox(), launcher.boundingBox()]);
  assert.ok(frame && initial);
  const rightGap = frame.x + frame.width - initial.x - initial.width;
  const bottomGap = frame.y + frame.height - initial.y - initial.height;
  assert.ok(rightGap >= 0 && rightGap < 48, "launcher starts inside the body's right edge");
  assert.ok(bottomGap >= 0 && bottomGap < 48, "launcher starts inside the body's bottom edge");
  await checkFullHeight(page);
  await checkLineHit(editor, lastLine);

  await page.getByRole("button", { name: "Fold the rail" }).click();
  const rail = page.getByRole("navigation", { name: "Places", exact: true });
  const float = body.locator(".codebase-composer-float");
  await until(async () => {
    const [a, b] = await Promise.all([rail.boundingBox(), float.boundingBox()]);
    return !!a && !!b && Math.abs(a.x + a.width - b.x) < geometryTolerance;
  }, "the floating compose area starts at the folded rail's actual edge");
  await page.getByRole("button", { name: "Open the rail" }).click();

  await textbox.focus();
  await launcher.hover();
  await draft.waitFor();
  assert.equal(await launcher.getAttribute("aria-expanded"), "true");
  assert.equal(
    await textbox.evaluate((element) => element.matches(":focus")),
    true,
    "hover leaves focus in the editor",
  );
  await checkFullHeight(page);
  await page.locator(".hostbar").hover();
  await draft.waitFor({ state: "hidden" });

  await dragLauncher(page, launcher);
  await page.locator(".hostbar").hover();
  await draft.waitFor({ state: "hidden" });
  await launcher.hover();
  await draft.waitFor();
  await launcher.click();
  await page.locator(".hostbar").hover();
  await body.getByRole("button", { name: "Collapse composer", exact: true }).waitFor();
  await until(
    () => draft.evaluate((element) => element === document.activeElement),
    "click pins the preview and focuses its textarea",
  );
  const before = (await draft.boundingBox())!.height;
  const message =
    "Please review the catalog.\n\nCheck duplicate entries.\nCheck ordering.\nCheck missing values.\nThanks.";
  await draft.fill(message);
  await until(
    async () => ((await draft.boundingBox())?.height ?? 0) > before,
    "the floating textarea grows with its draft",
  );
  await checkFullHeight(page);
  await draft.press("Escape");
  await draft.waitFor({ state: "hidden" });
  await checkLineHit(editor, lastLine);
  assert.equal(
    await launcher.evaluate((element) => element === document.activeElement),
    true,
    "Escape returns focus to the launcher",
  );
  await page.keyboard.press("Enter");
  await draft.waitFor();
  await until(
    () => draft.evaluate((element) => element === document.activeElement),
    "keyboard activation focuses the draft",
  );
  assert.equal(await draft.inputValue(), message, "Escape hid but did not discard the draft");
  await hide.click();
  await draft.waitFor({ state: "hidden" });

  await code.getByRole("button", { name: "Choose chat beside editor" }).click();
  await code.getByRole("option", { name: "Mira", exact: true }).click();
  const side = page.getByRole("complementary", { name: "Side panel" });
  const reading = side
    .frameLocator("iframe.workspace-pane")
    .locator(".log")
    .getByText("Ready to review.", { exact: true });
  await reading.waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await checkFullHeight(page);

  // At intermediate width the panel retains the rail, but takes the reading
  // column instead of sharing it with the editor. The composer floats over either.
  await page.setViewportSize({ width: 800, height: 900 });
  await code.waitFor({ state: "hidden" });
  await checkReadingColumn(page);
  // Restore the launcher to its corner so the moved popup does not cover the reply.
  await launcher.press("Alt+Home");
  await launcher.click();
  await draft.waitFor();
  assert.equal(await draft.inputValue(), "", "Mira has a separate draft from unpaired Codebase");
  const pairedMessage = "Mira, what do you think of the catalog?";
  await draft.fill(pairedMessage);
  await checkReadingColumn(page);
  await reading.click({ trial: true }); // Hit-test through the iframe and the outer composer overlay.
  await checkHit(draft, "the composer is reachable over the reading surface");
  await side.getByRole("button", { name: "Return to code" }).click();
  await side.waitFor({ state: "hidden" });
  await firstLine.waitFor();
  await draft.waitFor();
  assert.equal(await draft.inputValue(), pairedMessage);
  await code.getByRole("button", { name: "Return to side panel" }).click();
  await reading.waitFor();
  await draft.waitFor();
  assert.equal(await draft.inputValue(), pairedMessage);
  await checkReadingColumn(page);
});
