import assert from "node:assert/strict";
import { test } from "node:test";
import type { Score } from "../src/ui/api.ts";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

function crowdedScore(count: number): Score {
  const to = Date.now(),
    from = to - 86400_000;
  const agents = Array.from({ length: count }, (_, i) => ({
    id: `id${i}`,
    name: `Lane${i}`,
    parent_id: null,
    started_by: null,
    created_at: new Date(from).toISOString(),
  }));
  const entries = agents.map(({ name }, i) => ({ lane: name, seq: 1, id: `e${i}`, at: from + 3600_000 + i }));
  return {
    from,
    to,
    first: from,
    last: to,
    working: false,
    agents,
    entries,
    edges: [],
    marks: entries.map((entry) => ({
      lane: entry.lane,
      at: entry.at,
      kind: "fail",
      label: "failed",
      fact: `failure on ${entry.lane}`,
      count: 1,
      entry,
    })),
    runs: entries.map(({ lane, at }) => ({ lane, kind: "work", from: at, to: at + 1000, words: "working", count: 1 })),
  };
}

test("Time windows names, labels and drawing together; navigation and picking keep global coordinates", async (t) => {
  const host = await startHost(tempDir("time-window-"), tempDir("time-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const score = crowdedScore(1000);
    await page.route("**/api/score?*", (route) => route.fulfill({ json: score }));
    const url = new URL(server.launch());
    url.pathname = "/timeline";
    await page.goto(url.href);
    const time = page.locator(".time-full");
    const lanes = time.locator(".time-svg");
    const lane = (i: number) => time.locator(`.time-name[title="Lane${i}"]`);
    await lane(0).waitFor();
    const counts = () =>
      time.evaluate((el) => ({
        names: el.querySelectorAll(".time-name").length,
        rows: el.querySelectorAll(".t-lane").length,
        labels: el.querySelectorAll(".t-label").length,
        canvas: el.querySelector(".time-svg")!.getBoundingClientRect().height,
        total: el.getBoundingClientRect().height,
      }));
    const top = await counts();
    t.diagnostic(JSON.stringify(top));
    assert.ok(top.rows > 5 && top.rows < 80 && top.canvas < 2400 && top.total > 30000);
    assert.equal(top.rows, top.names);
    assert.equal(top.rows, top.labels);
    await lanes.focus();
    await page.keyboard.press("ArrowLeft");
    await lane(999).waitFor();
    await time.locator('.time-tip[data-entry="e999"]').waitFor();
    assert.equal(await lane(999).getAttribute("aria-posinset"), "1000");
    assert.equal(await lane(999).getAttribute("aria-setsize"), "1001");
    assert.equal(await lane(0).count(), 0);
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.searchParams.get("at") === "Lane999/e999");
    await time.evaluate((el) => {
      const view = el.closest(".view")!;
      view.scrollTop = view.scrollHeight / 2;
    });
    await lane(505).waitFor();
    const middle = await counts();
    t.diagnostic(JSON.stringify(middle));
    assert.equal(middle.rows, middle.names);
    assert.equal(middle.rows, middle.labels);
    assert.ok(middle.rows < 80 && middle.canvas < 2400);
    const mark = lanes.locator('.t-fail[data-entry="e505"]');
    const nameBox = (await lane(505).boundingBox())!,
      markBox = (await mark.boundingBox())!;
    assert.ok(Math.abs(nameBox.y + nameBox.height / 2 - markBox.y - markBox.height / 2) < 1);
    // Let the virtualized viewport settle and verify the pointer resolves the intended lane before pressing.
    await mark.hover();
    await time.locator('.time-tip[data-entry="e505"]').waitFor();
    await mark.click();
    await page.waitForURL((u) => u.searchParams.get("at") === "Lane505/e505");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
