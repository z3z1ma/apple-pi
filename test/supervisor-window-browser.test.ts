import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("Supervisor windows history without losing keyboard focus, selection or older search results", async () => {
  const state = tempDir("history-");
  const host = await startHost(state, tempDir("work-"), scriptedProvider({}).faux);
  const db = new DatabaseSync(join(state, "workspace.db"));
  db.exec(`WITH RECURSIVE n(id) AS (VALUES (1) UNION ALL SELECT id+1 FROM n WHERE id<300)
    INSERT INTO supervisor_reviews(id,requested,trigger,status,body)
    SELECT id,datetime('2026-01-01','+'||id||' hours'),'manual','reported','Report-'||id||'.' FROM n`);
  db.close();
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launchAt("/supervisor"));
  const list = page.locator(".sv-list");
  const rows = list.locator(".sv-row");
  await list.getByText("Report-300.").waitFor();
  assert.ok((await rows.count()) < 30);
  await rows.first().focus();
  await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await list.getByText("Load older reviews").click();
  await page
    .locator(".sv-history .count")
    .filter({ hasText: /^200\+$/ })
    .waitFor();
  assert.ok((await rows.count()) < 30);
  const search = page.getByRole("searchbox", { name: "Search reviews" });
  await search.fill("Report-1.");
  await list.getByText("Report-1.").waitFor();
  await search.press("Enter");
  await page.locator(".sv-reading").getByText("Report-1.").waitFor();
  await search.fill("");
  await list.getByText("Report-300.").waitFor();
  await rows.first().focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("Tab");
  const focused = list.locator(".sv-row:focus");
  assert.equal(await focused.count(), 1);
  assert.match(await focused.innerText(), /Report-280\./);
  await list.evaluate((el) => (el.scrollTop = 0));
  await list.getByText("Report-299.").waitFor();
  await page.keyboard.press("Tab");
  assert.equal(await focused.count(), 1);
  assert.match(await focused.innerText(), /Report-279\./);
  await page.keyboard.press("Enter");
  await page.locator(".sv-reading").getByText("Report-279.").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await list.waitFor({ state: "hidden" });
  await page.locator(".sv-toggle").click();
  await page.waitForFunction(() => {
    const viewport = document.querySelector(".sv-list")!.getBoundingClientRect();
    const row = document.querySelector('.sv-row[aria-current="true"]')!.getBoundingClientRect();
    return row.height > 0 && row.top >= viewport.top && row.bottom <= viewport.bottom;
  });
});
