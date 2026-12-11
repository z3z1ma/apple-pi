import assert from "node:assert/strict";
import { test } from "node:test";
import { type Locator } from "playwright-core";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

async function insideViewport(layer: Locator) {
  const geometry = await layer.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return {
      left: box.left,
      top: box.top,
      right: box.right,
      bottom: box.bottom,
      width: innerWidth,
      height: innerHeight,
      overflowing: el.scrollWidth > el.clientWidth + 1,
    };
  });
  assert.ok(
    geometry.left >= 0 && geometry.top >= 0 && geometry.right <= geometry.width && geometry.bottom <= geometry.height,
    JSON.stringify(geometry),
  );
  assert.equal(geometry.overflowing, false, "floating layer needs no horizontal scroll");
}

test("settings and the palette retain usable fields and actions at short, narrow viewport sizes", async () => {
  const host = await startHost(tempDir("dialog-state-"), tempDir("dialog-work-"), scriptedProvider({ Mira: [] }).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.waitFor();
  await page.setViewportSize({ width: 320, height: 350 });
  await insideViewport(settings);
  const done = settings.getByRole("button", { name: "Done", exact: true });
  const before = await done.boundingBox();
  await settings.getByRole("heading", { name: "Desktop notifications" }).scrollIntoViewIfNeeded();
  assert.deepEqual(await done.boundingBox(), before, "scrolling settings keeps Done in place");
  await settings.getByLabel("Theme", { exact: true }).selectOption("dark");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await done.click();
  await settings.waitFor({ state: "hidden" });

  await page.locator(".hostbar .do-anything").click();
  const palette = page.locator("dialog.palette[open]");
  await palette.waitFor();
  await insideViewport(palette);
  await palette.getByRole("combobox").fill("settings");
  await palette.locator('[aria-selected="true"]', { hasText: "Settings" }).waitFor();
  await page.keyboard.press("Enter");
  await settings.waitFor();
  await insideViewport(settings);
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "hidden" });
});
