import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, serve, settled, startHost, tempDir } from "./harness.ts";

test("chat web links open outside the record and retain the native copy-link menu", async () => {
  const url = "https://example.invalid/a%2Fb?x=1&y=2#section";
  const text = `See [**the report**](${url}) or ${url}.\n\nReferences:\n- ${url}`;
  const host = await startHost(
    tempDir("links-state-"),
    tempDir("links-work-"),
    scriptedProvider({ Mira: [say(text)] }).faux,
  );
  await host.call(null, "send", { to: ["Mira"], message: "Report?" });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.context().route("https://example.invalid/**", (route) => route.fulfill({ body: "Report" }));
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const message = page.locator("article.entry .said").filter({ hasText: "the report" });
  const attached = message.locator(".refs a");
  await attached.waitFor();
  assert.equal(await message.locator(`a[href="${url}"]`).count(), 3);
  const original = page.url();
  for (const target of [message.locator("a strong"), attached]) {
    await target.hover();
    assert.equal(await page.locator(".ref-preview:popover-open").count(), 0);
    const native = await target.evaluate((el) =>
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
    );
    assert.ok(native);
    assert.equal(await page.locator('[role="menu"]:popover-open').count(), 0);
    const [tab] = await Promise.all([page.waitForEvent("popup"), target.click()]);
    assert.equal(tab.url(), url);
    assert.equal(await tab.evaluate(() => window.opener), null);
    await tab.close();
  }
  // WebKit routes window.open directly to the desktop new-window handler.
  // Stand in for that handoff and verify it happens once, on activation only.
  await page.addInitScript({
    content: readFileSync(new URL("../src-tauri/src/web-links.js", import.meta.url), "utf8"),
  });
  await page.addInitScript(() => {
    window.open = (href) => {
      document.body.dataset.opened = (document.body.dataset.opened ?? "") + href;
      return null;
    };
  });
  await page.reload();
  for (const activate of [() => message.locator("a strong").click(), () => attached.press("Enter")]) {
    await attached.hover();
    assert.equal(await page.locator("body").getAttribute("data-opened"), null);
    await activate();
    assert.equal(await page.locator("body").getAttribute("data-opened"), url);
    await page.evaluate(() => delete document.body.dataset.opened);
  }
  assert.equal(page.url(), original);
  await page.goto(new URL("/?panel=route:/agent/Mira", original).href);
  const split = page.frameLocator("iframe.workspace-pane");
  await split.locator("article.entry .said a strong").click();
  assert.equal(await split.locator("body").getAttribute("data-opened"), url);
});
