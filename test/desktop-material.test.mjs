// node --test test/desktop-material.test.mjs (installed Chrome, no host or network)
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { desktopPreferences, paletteId } from "../src/core/desktop-preferences.ts";

const entry = `
import {createRoot} from 'react-dom/client';
import './src/ui/tokens.css';
import './src/ui/base.css';
import './src/ui/rail.css';
import './src/ui/frame.css';
import './src/ui/desktop-material.css';
import {Settings,openSettings,applyTheme,setPalette} from './src/ui/settings.tsx';
import {connectPreferences} from './src/ui/preferences.ts';
window.setPalette = setPalette;
window.writes = [];
connectPreferences(window.prefs, async patch => window.writes.push(patch));
applyTheme();
createRoot(document.getElementById('root')).render(<div className="app">
  <div className="hostbar"/><nav className="rail"><div className="rail-spine">Places</div></nav>
  <button onClick={()=>openSettings()}>Settings</button><Settings/>
</div>);
`;

const key = "apple-pi-frame-opacity";

test("Mac tint previews and persists without making expanded Places translucent", async (t) => {
  const { outputFiles } = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" },
    bundle: true,
    jsx: "automatic",
    outdir: "out",
    write: false,
    loader: { ".woff2": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route("**/*", (route) =>
    route.request().isNavigationRequest()
      ? route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html data-desktop="macos"><body><div id="root"></div></body></html>',
        })
      : route.fulfill({ json: [] }),
  );
  async function launch(prefs = {}) {
    await page.goto("http://frame.test/");
    await page.evaluate((initial) => {
      localStorage.clear();
      window.prefs = initial;
    }, prefs);
    for (const file of outputFiles) {
      if (file.path.endsWith(".css")) await page.addStyleTag({ content: file.text });
      if (file.path.endsWith(".js")) await page.addScriptTag({ content: file.text });
    }
    await page.getByRole("button", { name: "Settings" }).click();
  }
  const alpha = (selector) =>
    page.locator(selector).evaluate((element) => {
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.fillStyle = getComputedStyle(element).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3];
    });
  await launch();
  const slider = page.getByRole("slider", { name: "Window frame opacity" });
  assert.equal(await slider.inputValue(), "78");
  assert.equal(await alpha(".app"), 199);
  assert.equal(await alpha(".rail-spine"), 0);
  const { x, y, width, height } = await slider.boundingBox();
  await page.mouse.move(x + width * 0.45, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width, y + height / 2, { steps: 6 });
  assert.equal(await alpha(".app"), 255);
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  await page.mouse.up();
  assert.equal(await alpha(".app"), 255);
  const saved = { [key]: 100 };
  assert.deepEqual(await page.evaluate(() => window.writes), [saved]);
  for (const invalid of [59, 101, 75.5, "90%"])
    assert.equal(desktopPreferences.safeParse({ [key]: invalid }).success, false);
  await launch(saved);
  assert.equal(await slider.inputValue(), "100");
  await page.getByRole("button", { name: "Reset window frame opacity" }).click();
  assert.equal(await slider.inputValue(), "78");
  await slider.press("Home");
  assert.equal(await alpha(".app"), 153);
  await page.locator(".rail-spine").evaluate((el) => el.setAttribute("data-labels", "true"));
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    for (const palette of paletteId.options) {
      await page.evaluate((id) => window.setPalette(id), palette);
      assert.equal(await alpha(".rail-spine"), 255, `${palette} ${colorScheme}`);
      assert.equal(await slider.isVisible(), palette !== "contrast");
    }
  }
  await page.evaluate(() => window.setPalette("apple-pi"));
  await page.emulateMedia({ contrast: "more" });
  assert.equal(await slider.isVisible(), false);
  assert.equal(await alpha(".rail-spine"), 255);
});
