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
    const list = page.locator(".task-list article");
    await list.first().getByText("Finding 52", { exact: true }).waitFor();
    assert.equal(await list.count(), 50);
    await list.last().getByText("Finding 3", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Older observations" }).click();
    await list.last().getByText("First observation", { exact: true }).waitFor();
    assert.equal(await list.count(), 52);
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
