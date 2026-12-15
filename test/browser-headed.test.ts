import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Chrome, type ChromePage } from "../src/browser-chrome.ts";

// Chrome acknowledges a bounds change before AppKit finishes its animation.
async function checkMinimized(page: ChromePage) {
  if (process.platform !== "darwin") return;
  for (let i = 0; i < 40; i++) {
    if ((await page.send("Browser.getWindowForTarget")).bounds.windowState === "minimized") return;
    await delay(50);
  }
  assert.fail("Chrome window was not minimized");
}

async function liveFrames(page: ChromePage) {
  const seen = new Set<string>();
  const off = page.on("Page.screencastFrame", ({ data, sessionId }) => {
    seen.add(data);
    void page.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  try {
    await page.send("Page.startScreencast", { format: "jpeg", maxWidth: 300, maxHeight: 200 });
    for (let i = 0; i < 80 && seen.size < 2; i++) {
      await page.send("Runtime.evaluate", { expression: `document.body.style.background='${i % 2 ? "red" : "blue"}'` });
      await delay(50);
    }
    assert.ok(seen.size >= 2, "background page must keep painting, not just deliver a stale first frame");
  } finally {
    off();
    await page.send("Page.stopScreencast");
  }
}

test(
  "headed Chrome shares a background window, streams simultaneous tabs and keeps site popups",
  { timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pi-headed-"));
    const popup = Promise.withResolvers<ChromePage>();
    const chrome = new Chrome(dir, {
      popup: popup.resolve,
      closed: () => {},
      changed: () => {},
      crashed: () => assert.fail("Chrome exited"),
    });
    t.after(async () => {
      await chrome.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const [first, second] = await Promise.all([chrome.open(), chrome.open()]);
    const version = await first.send("Browser.getVersion");
    assert.doesNotMatch(version.userAgent, /HeadlessChrome/);
    const window = await first.send("Browser.getWindowForTarget");
    assert.equal((await second.send("Browser.getWindowForTarget")).windowId, window.windowId);
    await checkMinimized(first);
    await Promise.all([liveFrames(first), liveFrames(second)]);
    const opened = await first.send("Runtime.evaluate", {
      expression: `!!window.open('about:blank')`,
      userGesture: true,
    });
    assert.equal(opened.result.value, true);
    const child = await popup.promise;
    await checkMinimized(child);
    const opener = await child.send("Runtime.evaluate", { expression: "!!window.opener" });
    assert.equal(opener.result.value, true);
    await liveFrames(child);
    await child.close();
    await liveFrames(first);
  },
);
