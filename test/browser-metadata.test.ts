import assert from "node:assert/strict";
import { test } from "node:test";
import { Chrome } from "../src/browser-chrome.ts";
import { BrowserTab } from "../src/browser-tab.ts";
import { createBrowsers } from "../src/browser-tabs.ts";
import { tempDir } from "./harness.ts";

test("URL bursts update viewers immediately but publish only the latest host metadata each interval", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(Chrome.prototype, "open", async () => ({
    send: async () => ({}),
    on: () => () => {},
    close: async () => {},
  }));
  const bind = t.mock.method(BrowserTab.prototype, "bind");
  const state = tempDir("browser-metadata-");
  const published: string[] = [];
  const tabs = createBrowsers(
    state,
    () => published.push(tabs.list()[0]?.url ?? "closed"),
    () => ({ id: "Mira" }),
  );
  const { id } = await tabs.open();
  const tab = bind.mock.calls[0]!.this as BrowserTab;
  const seen: string[] = [];
  tab.attach("viewer", (event) => {
    if (event.type === "status") seen.push(event.url);
  });
  const url = (i: number) => `https://example.test/#${i}`;
  for (let i = 0; i < 20; i++) tab.update("Page", url(i));
  assert.equal(seen.at(-1), url(19));
  assert.deepEqual(published, ["about:blank", url(0)]);
  t.mock.timers.tick(200);
  assert.equal(published.at(-1), url(19));
  tab.update("Page", url(20));
  tab.update("Final", url(20));
  t.mock.timers.tick(200);
  assert.deepEqual(published, ["about:blank", url(0), url(19), url(20)]);
  assert.equal(tabs.list()[0]?.title, "Final");

  tab.update("Final", url(21));
  await tabs.agent("Mira", { action: "take", id });
  assert.equal(published.at(-1), url(21), "handoff publishes pending metadata immediately");
  tab.update("Final", url(22));
  await tabs.agent("Mira", { action: "close", id });
  assert.equal(published.at(-1), "closed");
  t.mock.timers.tick(1000);
  assert.equal(published.length, 6, "no stale trailing notifications after close");
  await tabs.stop();
});
