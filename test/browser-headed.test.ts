import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Chrome, type ChromePage } from "../src/browser-chrome.ts";

// Chrome acknowledges a bounds change before AppKit finishes its animation.
async function checkBackground(page: ChromePage, popupProfile?: string) {
  if (process.platform !== "darwin") return;
  for (let i = 0; i < 40; i++) {
    if ((await page.send("Browser.getWindowForTarget")).bounds.windowState === "minimized") return;
    await delay(50);
  }
  if (!popupProfile) assert.fail("Chrome window was not minimized");
  // AppKit can hide the entire app while CDP still reports a normal popup.
  // Query only this test profile's Chrome, identified by its host-pid lock.
  const pid = Number(readlinkSync(join(popupProfile, "SingletonLock")).split("-").at(-1));
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  const script = `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid}).hidden`;
  const hidden = execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], {
    encoding: "utf8",
    timeout: 3000,
  });
  assert.equal(hidden.trim(), "true", "Popup was neither minimized nor hidden by AppKit");
}

async function liveFrames(...pages: ChromePage[]) {
  // Cold Xvfb startup can consume the paint check before the first frame.
  // Only probe our virtual display: a minimized native window need not
  // service a screenshot request. Neither probe counts as a cast frame.
  if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    const clip = { x: 0, y: 0, width: 1, height: 1, scale: 1 };
    await Promise.all(pages.map((page) => page.send("Page.captureScreenshot", { clip })));
  }
  await Promise.all(pages.map(checkCast));
}

async function checkCast(page: ChromePage) {
  const seen = new Set<string>();
  const off = page.on("Page.screencastFrame", ({ data, sessionId }) => {
    seen.add(data);
    void page.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  try {
    await page.send("Page.startScreencast", { format: "jpeg", maxWidth: 300, maxHeight: 200 });
    for (let i = 0; i < 80 && seen.size < 2; i++) {
      // Chrome can coalesce paints and sample every other update. Move a hard
      // edge across the page so no two sampled positions look the same.
      await page.send("Runtime.evaluate", {
        expression: `document.body.style.background='linear-gradient(to right, red ${i}%, blue ${i}%)'`,
      });
      await delay(50);
    }
    assert.ok(seen.size >= 2, `expected live background painting, got ${seen.size} distinct screencast frames`);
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
    await checkBackground(first);
    await liveFrames(first, second);
    const opened = await first.send("Runtime.evaluate", {
      expression: `!!window.open('about:blank')`,
      userGesture: true,
    });
    assert.equal(opened.result.value, true);
    const child = await popup.promise;
    await checkBackground(child, dir);
    const opener = await child.send("Runtime.evaluate", { expression: "!!window.opener" });
    assert.equal(opener.result.value, true);
    await liveFrames(child);
    await child.close();
    await liveFrames(first);
  },
);
