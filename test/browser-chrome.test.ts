import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Chrome, type ChromePage } from "../src/browser-chrome.ts";

async function evaluate(page: ChromePage, expression: string) {
  const { result, exceptionDetails } = await page.send("Runtime.evaluate", {
    expression,
    userGesture: true,
    returnByValue: true,
  });
  assert.equal(exceptionDetails, undefined);
  return result.value;
}

test(
  "private Chrome sessions route concurrent responses, events, popups and tab closes",
  { timeout: 30_000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-chrome-"));
    const opened = Promise.withResolvers<ChromePage>();
    const closed = Promise.withResolvers<ChromePage>();
    const titled = Promise.withResolvers<ChromePage>();
    const chrome = new Chrome(dir, {
      popup: opened.resolve,
      closed: closed.resolve,
      changed: (page, title, url) => {
        if (title === "Popup 🪟" && url === "about:blank") titled.resolve(page);
      },
      crashed: () => assert.fail("unexpected Chrome exit"),
    });
    try {
      const [first, second] = await Promise.all([chrome.open(), chrome.open()]);
      const large = "🍎".repeat(90_000);
      assert.deepEqual(
        await Promise.all([
          evaluate(first, `'🍎'.repeat(90000)`),
          evaluate(second, "[innerWidth,innerHeight,confirm('Dismiss?')] "),
        ]),
        [large, [1280, 800, false]],
      );
      await evaluate(first, `window.open('about:blank', '_blank', 'noopener'); true`);
      const popup = await opened.promise;
      assert.equal(await evaluate(first, "document.visibilityState"), "visible");
      await evaluate(popup, `document.title='Popup 🪟'`);
      assert.equal(await titled.promise, popup);
      await evaluate(popup, "window.close()");
      assert.equal(await closed.promise, popup);
      await assert.rejects(popup.send("Page.enable"));
      await first.close();
      assert.equal(await evaluate(second, "1+1"), 2);
    } finally {
      await chrome.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test(
  "Chrome preserves session cookies across stops without restoring stale tabs, reconnects after exit",
  { timeout: 30_000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-chrome-"));
    const crash = Promise.withResolvers<void>();
    const chrome = new Chrome(dir, { popup: () => {}, closed: () => {}, changed: () => {}, crashed: crash.resolve });
    try {
      const tab = await chrome.open();
      const url = "https://example.test/";
      await tab.send("Network.setCookie", { url, name: "example", value: "saved" });
      await chrome.stop();
      await assert.rejects(tab.send("Page.enable"));
      const next = await chrome.open();
      const { cookies } = await next.send("Network.getCookies", { urls: [url] });
      assert.equal(cookies[0]?.value, "saved");
      assert.equal(cookies[0]?.session, true);
      const { targetInfos } = await next.send("Target.getTargets", { filter: [{ type: "page" }] });
      assert.equal(targetInfos.length, 1);
      await next.send("Browser.close").catch(() => {});
      await crash.promise;
      const reopened = await chrome.open();
      assert.equal(await evaluate(reopened, "location.href"), "about:blank");
    } finally {
      await chrome.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
