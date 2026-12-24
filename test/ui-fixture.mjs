import { build } from "esbuild";
import { chromium } from "playwright-core";

export async function workspace(t, entry, reply = (route) => route.fulfill({ json: [] })) {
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
      : reply(route),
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
  }
  return { page, launch };
}
