import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

test("the spend meter opens recorded usage, changes grouping and period, and refreshes explicitly", async () => {
  const host = await startHost(
    tempDir("usage-browser-"),
    tempDir("usage-work-"),
    scriptedProvider({ Mira: [say("one"), say("two")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  await send(host, "Mira", "first");
  await settled(host);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: /Spend.*usage history/ }).click();
  const dialog = page.getByRole("dialog", { name: "Usage history" });
  await dialog.getByRole("rowheader", { name: "Mira", exact: true }).waitFor();
  const row = dialog.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Mira", exact: true }) });
  assert.equal(await row.getByRole("cell").nth(1).innerText(), "1");
  const overview = dialog.getByRole("region", { name: "Usage overview" });
  await overview.getByText("Cache read share", { exact: true }).waitFor();
  const metric = overview.getByRole("group", { name: "Chart metric" });
  const responses = metric.getByRole("button", { name: "Responses", exact: true });
  await responses.click();
  assert.equal(await responses.getAttribute("aria-pressed"), "true");
  const trend = overview.getByRole("region", { name: "Usage over time" });
  const today = trend.getByRole("button", { name: /UTC: 1 response/ });
  await today.focus();
  await today.press("Home");
  await trend.locator(".usage-time-column").first().waitFor();
  assert.equal(await trend.locator(".usage-time-column").first().getAttribute("tabindex"), "0");
  await overview.getByRole("region", { name: "Usage by agent" }).getByText("Mira", { exact: true }).waitFor();
  await dialog.getByRole("heading", { name: "Detailed breakdown" }).waitFor();
  await dialog.getByRole("heading", { name: "Coordination counts" }).waitFor();
  await dialog.getByLabel("Group by").selectOption("task");
  await dialog.getByRole("rowheader", { name: "No task", exact: true }).waitFor();
  await overview.getByRole("region", { name: "Usage by task" }).getByText("No task", { exact: true }).waitFor();
  assert.equal(await responses.getAttribute("aria-pressed"), "true", "chart metric survives regrouping");
  await dialog.getByLabel("Period").selectOption("all");
  await dialog.getByLabel("Group by").selectOption("model");
  await dialog.getByRole("columnheader", { name: "Model", exact: true }).waitFor();
  assert.equal(await dialog.getByRole("rowheader", { name: "No task", exact: true }).count(), 0);
  await dialog.getByLabel("Group by").selectOption("day");
  await dialog.getByRole("columnheader", { name: "UTC day", exact: true }).waitFor();
  await dialog.getByLabel("Group by").selectOption("agent");
  await row.waitFor();
  await send(host, "Mira", "second");
  await settled(host);
  let completeRefresh!: () => void;
  const refreshGate = new Promise<void>((resolve) => (completeRefresh = resolve));
  await page.route("**/api/usage?**", async (route) => {
    await refreshGate;
    await route.continue();
  });
  const refresh = dialog.getByRole("button", { name: "Refresh" });
  const body = dialog.locator(".usage-body");
  const scroll = await body.evaluate((el) => {
    el.scrollTop = 120;
    return el.scrollTop;
  });
  assert.ok(scroll > 0, "the snapshot is scrolled before refreshing");
  try {
    await refresh.click();
    await dialog.getByRole("status").getByText("Refreshing usage…", { exact: true }).waitFor();
    assert.equal(await refresh.evaluate((el) => document.activeElement === el), true, "refresh keeps keyboard focus");
    assert.equal(
      await row.getByRole("cell").nth(1).innerText(),
      "1",
      "the last snapshot stays visible while refreshing",
    );
    assert.equal(await body.evaluate((el) => el.scrollTop), scroll, "refresh preserves the reading position");
  } finally {
    completeRefresh();
  }
  await until(
    async () => (await row.count()) > 0 && (await row.getByRole("cell").nth(1).innerText()) === "2",
    "refreshed response count",
  );
  // The dashboard stacks on narrow screens; only the detailed table scrolls horizontally.
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await dialog.getByText("Host performance", { exact: true }).click();
  const timings = dialog.getByRole("region", { name: "Current window timings" });
  await timings.getByText("Event loop delay", { exact: true }).waitFor();
  await dialog.getByText("Model streams", { exact: true }).click();
  await dialog.getByText("max gap ms", { exact: true }).waitFor();
  assert.ok(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  const snapshot = page.waitForResponse("**/api/diagnostics/performance");
  await dialog.getByRole("button", { name: "Update performance" }).click();
  assert.equal((await snapshot).status(), 200);
  await dialog.getByText("Host performance", { exact: true }).click();
  await dialog.getByText("How usage is counted", { exact: true }).click();
  await dialog.getByText(/Recorded entries only/).waitFor();
  await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const header = await dialog.locator(".usage-header").boundingBox();
  assert.ok(header && header.y >= 0 && header.y + header.height < 844);
  assert.ok(await dialog.getByRole("button", { name: "Close" }).isVisible());
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
});

test("usage charts distinguish empty and incomplete recorded samples", async () => {
  const host = await startHost(
    tempDir("usage-empty-browser-"),
    tempDir("usage-empty-work-"),
    scriptedProvider({ Mira: [say("one")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await page.goto(server.launch());
  await page.getByRole("button", { name: /Spend.*usage history/ }).click();
  const dialog = page.getByRole("dialog", { name: "Usage history" });
  await dialog.getByText("No events recorded in this period.", { exact: true }).waitFor();
  const empty = host.store.usageHistory("7d", "agent");
  // A rebuilt client may briefly be served by a still-running host with the previous API.
  await page.route("**/api/usage?**", (route) => route.fulfill({ json: { ...empty, daily: undefined } }));
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await dialog.getByText(/Daily trends require the updated host/).waitFor();
  await page.unroute("**/api/usage?**");
  const incomplete = { ...empty.total, responses: 1, unknownCost: 1, unknownTokens: 1 };
  const day = empty.asOf.slice(0, 10);
  await page.route("**/api/usage?**", (route) =>
    route.fulfill({
      json: {
        ...empty,
        responseLimited: true,
        total: incomplete,
        daily: [{ ...incomplete, key: day, label: day }],
        rows: [{ ...incomplete, key: "one", label: "Mira" }],
      },
    }),
  );
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await dialog.getByRole("status").filter({ hasText: "Partial history" }).waitFor();
  const overview = dialog.getByRole("region", { name: "Usage overview" });
  await overview.locator(".usage-time-column[data-incomplete='true']").waitFor();
  await overview.getByText("Incomplete token records", { exact: true }).waitFor();
  assert.equal(await overview.locator(".usage-cache-meter").getAttribute("data-incomplete"), "true");
  await page.setViewportSize({ width: 320, height: 720 });
  const body = dialog.locator(".usage-body");
  assert.ok(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
});

test("the owner can inspect a provider failure recorded before opening the inspector", async () => {
  const failure = () =>
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid_request_error: private-refusal" });
  const host = await startHost(
    tempDir("incident-"),
    tempDir("incident-work-"),
    scriptedProvider({ Mira: [failure] }).faux,
  );
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "go");
  await settled(host);
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: /Spend.*usage history/ }).click();
  const dialog = page.getByRole("dialog", { name: "Usage history" });
  await dialog.getByText("Host performance", { exact: true }).click();
  await dialog
    .getByText(/Provider error · SDK gap/)
    .first()
    .click();
  await dialog
    .getByText(/At failure:/)
    .first()
    .waitFor();
  assert.doesNotMatch(await dialog.locator(".host-performance").innerText(), /Mira|private-refusal/);
});
