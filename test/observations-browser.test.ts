import assert from "node:assert/strict";
import { test } from "node:test";
import { call, launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

test("the observation rail page reads older pages and opens exact record references", async () => {
  const { faux } = scriptedProvider({
    Mira: [call("observe", { body: "First observation", subject: "task:1" }), say("See observation:1.")],
  });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "create_task", { title: "Findings" });
    await send(host, "Mira", "Observe.");
    await settled(host);
    const row = host.store.observations(undefined, 1)[0];
    for (let i = 2; i <= 52; i++)
      await host.call(null, "observe", { body: `Finding ${i}`, ...(i === 52 ? { refs: ["observation:1"] } : {}) });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.getByRole("button", { name: "Observations", exact: true }).click();
    await page.waitForURL(/\/observations$/);
    const list = page.locator(".observations-list article");
    await list.first().getByText("Finding 52", { exact: true }).waitFor();
    assert.equal(await list.count(), 50);
    assert.ok((await page.locator(".observation-day").count()) >= 1);
    assert.equal(await page.locator(".observation-count").textContent(), "50 loaded · newest first");
    await list.last().getByText("Finding 3", { exact: true }).waitFor();
    const head = page.getByRole("heading", { name: "Observations", exact: true });
    const headBeforeScroll = await head.boundingBox();
    const older = page.getByRole("button", { name: "Older observations" });
    await older.scrollIntoViewIfNeeded();
    assert.deepEqual(await head.boundingBox(), headBeforeScroll, "pagination scrolls entries, not the place header");
    await older.click();
    await list.last().getByText("First observation", { exact: true }).waitFor();
    assert.equal(await list.count(), 52);
    assert.ok((await page.locator(".observation-day").count()) >= 1);
    assert.equal(await list.last().locator("details").getAttribute("open"), null);
    await list.last().getByText("Provenance", { exact: true }).click();
    await list.last().locator("details[open]").waitFor();
    assert.equal(await page.getByRole("button", { name: "Older observations" }).count(), 0);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await list.last().getByText("Finding 3", { exact: true }).waitFor();
    assert.equal(await list.count(), 50);

    const ref = list.first().locator('[data-ref="observation:1"]');
    await ref.hover();
    await page.locator(".ref-preview:popover-open").getByText("First observation", { exact: true }).waitFor();
    await ref.click();
    await page.waitForURL(/\/observations\/1$/);
    await list.getByText("First observation", { exact: true }).waitFor();
    assert.equal(await list.count(), 1);
    await page.getByRole("heading", { name: "Observation #1" }).waitFor();
    await list.locator("details[open]").waitFor();
    await list.getByRole("button", { name: "task:1", exact: true }).first().waitFor();
    await page.setViewportSize({ width: 850, height: 900 });
    assert.ok(await page.locator(".observations-page").evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.ok(row);
    const entry = list.locator(`[data-ref="entry:${row.author_id}/${row.source_entry_id}"]`);
    await entry.click();
    await page.waitForURL(/\/agent\/Mira\?entry=/);
    const reply = page.locator('.log [data-ref="observation:1"]').last();
    await reply.click();
    await page.waitForURL(/\/observations\/1$/);
    await page.getByRole("button", { name: "All observations" }).click();
    await page.waitForURL(/\/observations$/);
    await page.locator('.go-to [data-place="tasks"]').click();
    await page.waitForURL(/\/tasks$/);
    await page.getByText("Findings", { exact: true }).click();
    await page.waitForURL(/\/task\/1$/);
    await page.locator('.task-links [data-ref="observation:1"]').click();
    await page.waitForURL(/\/observations\/1$/);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
