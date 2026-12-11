import assert from "node:assert/strict";
import { test } from "node:test";
import { viewFile } from "./backlog.ts";
import { launchBrowser, openTask, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("the task brief, linked evidence, subtasks and paged conversation remain usable at desktop and narrow widths", async () => {
  const host = await startHost(tempDir("task-layout-state-"), tempDir("task-layout-work-"), scriptedProvider({}).faux);
  await host.call(null, "task_create", {
    title: "A research task",
    body: "# A research task\n\nInvestigate the result.\n\n- Check the record\n- Write up the findings",
  });
  await host.call(null, "task_create", { title: "Read the evidence", parent: 1 });
  await host.call(null, "link", { from: "task:1", relation: "depends-on", to: "task:2", note: "Read first." });
  for (let i = 1; i <= 52; i++) await host.call(null, "send", { task: 1, message: `Research note ${i}` });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  await openTask(page, "A research task");
  await page.locator(".task-brief").getByText("Investigate the result.").waitFor();
  assert.equal(await page.locator(".task-brief h1").count(), 0, "do not repeat the task title from task.md");
  await page.locator(".task-children").getByRole("button", { name: "Read the evidence" }).waitFor();
  const links = page.locator(".task-links");
  await links.getByText("Read first.").waitFor();
  const record = page.locator(".task-record");
  const desktop = await record.boundingBox();
  const side = await links.boundingBox();
  assert.ok(desktop && side && side.x >= desktop.x + desktop.width - 1, "links form a right rail");
  const messages = page.locator(".task-message");
  await messages.first().getByText("Research note 3", { exact: true }).waitFor();
  assert.equal(await messages.count(), 50);
  await host.call(null, "send", { task: 1, message: "Research note 53" });
  await messages.last().getByText("Research note 53", { exact: true }).waitFor();
  assert.equal(await messages.count(), 51, "live notes do not displace the first visible message");
  await page.getByRole("button", { name: "2 older · show more" }).click();
  await messages.first().getByText("Research note 1", { exact: true }).waitFor();
  assert.equal(await messages.count(), 53);

  await page.setViewportSize({ width: 420, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  assert.ok(await page.locator(".task-view").evaluate((el) => el.scrollWidth <= el.clientWidth));
  const narrow = await record.boundingBox();
  const stacked = await links.boundingBox();
  assert.ok(narrow && stacked && stacked.y >= narrow.y + narrow.height - 1, "links stack below the record");
  await page.getByRole("tab", { name: "Coordination" }).click();
  await page.waitForURL(/part=coordination/);
  await page.getByRole("heading", { name: "Execution", exact: true }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "Execution", exact: true }).waitFor();
  assert.ok(await page.locator(".task-view").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.getByRole("tab", { name: "Messages" }).click();
  await page.locator(".task-children").getByRole("button", { name: "Read the evidence" }).click();
  await page.waitForURL(/\/task\/2$/);
  await page
    .getByRole("navigation", { name: "Task hierarchy" })
    .getByRole("button", { name: "A research task" })
    .click();
  await page.waitForURL(/\/task\/1$/);
});

test("the narrow task register and tab strip keep titles and navigation reachable", async () => {
  const host = await startHost(tempDir("task-tabs-state-"), tempDir("task-tabs-work-"), scriptedProvider({}).faux);
  const title = "Find regressions in the detailed performance report for narrow panes";
  await host.call(null, "task_create", { title });
  for (let i = 1; i <= 8; i++) viewFile(host.store.task(1).dir, `evidence-view-${i}`);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 320, height: 820 } });
  await page.goto(server.launch());
  await page.getByRole("heading", { name: "Floor" }).waitFor();
  await page.evaluate(() => (history.pushState(null, "", "/tasks"), dispatchEvent(new Event("route"))));
  const row = page.locator(".task-line", { hasText: title });
  const name = row.locator(".task-name");
  await name.waitFor();
  assert.ok(
    await name.evaluate((el) => el.clientHeight > parseFloat(getComputedStyle(el).lineHeight)),
    "long titles have space for a second line",
  );
  const rowMore = row.getByRole("button", { name: "7 more task views" });
  await rowMore.focus();
  await page.keyboard.press("Enter");
  await row.getByRole("button", { name: "Evidence View 8" }).waitFor();
  await page.keyboard.press("Escape");
  await row.getByRole("button", { name: title, exact: true }).click();
  const tabs = page.getByRole("tablist", { name: "Task views" });
  const more = tabs.getByRole("button", { name: /more views/ });
  await more.waitFor();
  assert.equal(await tabs.getByRole("tab", { name: "Evidence View 8" }).count(), 0, "clipped tabs are not focus stops");
  await more.click();
  await page.getByRole("menuitem", { name: "Evidence View 8" }).click();
  const current = tabs.getByRole("tab", { name: "Evidence View 8" });
  await current.waitFor();
  assert.equal(await current.getAttribute("aria-current"), "true");
  // A wrapped tab may still have a layout box, but it must receive pointer events without scrolling the strip.
  await current.click({ trial: true });
  await tabs.getByRole("tab", { name: "Files", exact: true }).click();
  await page.waitForURL(/files=/);
  await tabs.getByRole("tab", { name: "Coordination", exact: true }).click();
  await page.getByRole("heading", { name: "Execution", exact: true }).waitFor();
  assert.ok(await page.locator(".task-view").evaluate((el) => el.scrollWidth <= el.clientWidth));
});
