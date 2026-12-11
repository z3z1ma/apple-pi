import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, openTask, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const fields = [{ id: "why", label: "Reason", kind: "text" }];
const historyTitle = (id: number) => `Historical decision ${String(id).padStart(2, "0")}`;

async function fixture() {
  const host = await startHost(
    tempDir("task-decisions-state-"),
    tempDir("task-decisions-work-"),
    scriptedProvider({ Mira: [] }).faux,
  );
  await host.call(null, "task_create", { title: "First decision task" });
  await host.call(null, "task_create", { title: "Other decision task" });
  for (let id = 1; id <= 21; id++) {
    await host.call("Mira", "elicit", { task: 1, title: historyTitle(id), fields });
    await host.call(null, "elicitation_answer", { id, answer: { why: `Recorded answer ${id}` } });
  }
  await host.call("Mira", "elicit", { task: 1, title: "Live decision", fields });
  await host.call("Mira", "elicit", { task: 2, title: "Other task history", fields });
  await host.call(null, "elicitation_cancel", { id: 23 });
  return host;
}

test("task history pages only its own settled rows, reads details on demand, and follows live settlement", async () => {
  const host = await fixture();
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const requests: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/decisions")) requests.push(url);
  });
  await page.goto(server.launch());
  await openTask(page, "First decision task");
  await page.getByRole("heading", { name: "Messages", exact: true }).waitFor();
  assert.equal(requests.length, 0, "the conversation does not fetch settled decisions");
  await page.getByRole("tab", { name: "Decisions", exact: true }).click();
  await page.waitForURL(/\?part=decisions$/);
  await page.reload();
  const region = page.getByRole("region", { name: "Elicitations" });
  await region.getByText("1–20 of 21 settled", { exact: true }).waitFor();
  const cards = region.locator(".collaborative-decision");
  assert.equal(await cards.count(), 21);
  assert.match(await cards.first().innerText(), /Live decision/);
  assert.equal(await region.getByText(historyTitle(1), { exact: true }).count(), 0);
  assert.equal(await region.getByText("Other task history", { exact: true }).count(), 0);
  assert.ok(
    requests.every((url) => url.pathname === "/api/decisions"),
    "closed rows never fetch details",
  );

  const older = region.getByRole("button", { name: "Older", exact: true });
  await older.focus();
  await page.keyboard.press("Enter");
  await region.getByText("21–21 of 21 settled", { exact: true }).waitFor();
  assert.equal(
    await older.evaluate((button) => document.activeElement === button),
    true,
    "paging keeps keyboard focus",
  );
  const oldest = cards.filter({ hasText: historyTitle(1) });
  await oldest.getByRole("button", { name: /Show details|View deliberation/ }).click();
  await region.getByText("Recorded answer 1", { exact: true }).waitFor();
  assert.ok(requests.some((url) => url.pathname === "/api/decisions/elicitation/1"));
  assert.ok(requests.some((url) => url.searchParams.get("offset") === "20" && url.searchParams.get("task") === "1"));

  await openTask(page, "Other decision task");
  await page.getByRole("tab", { name: "Decisions", exact: true }).click();
  await region.getByText("Other task history", { exact: true }).waitFor();
  assert.equal(await region.getByText(historyTitle(1), { exact: true }).count(), 0);
  assert.equal(await region.getByText("Live decision", { exact: true }).count(), 0);
  await openTask(page, "First decision task");
  await page.getByRole("tab", { name: "Decisions", exact: true }).click();
  await region.getByText("1–20 of 21 settled", { exact: true }).waitFor();
  const live = cards.filter({ hasText: "Live decision" });
  await live.getByRole("button", { name: "Review & decide" }).click();
  await live.getByRole("textbox", { name: "Reason", exact: true }).fill("Settled while open");
  await live.getByRole("button", { name: "Submit answer" }).click();
  assert.equal(await page.locator("dialog.sheet[open]").count(), 0, "task answers without opening a sheet");
  await region.getByText("1–20 of 22 settled", { exact: true }).waitFor();
  const settled = cards.filter({ hasText: "Live decision" });
  assert.equal(await settled.count(), 1);
  await settled.getByText("Settled while open", { exact: true }).waitFor();
  assert.equal(
    await settled.getByRole("button", { name: "Hide details" }).count(),
    1,
    "settlement keeps the open card",
  );
  assert.ok(
    requests
      .filter((url) => url.pathname === "/api/decisions")
      .every((url) => {
        const q = url.searchParams;
        return q.has("task") && q.get("status") === "settled" && Number(q.get("limit")) === 20;
      }),
  );
});
