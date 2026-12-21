import assert from "node:assert/strict";
import { test } from "node:test";
import { call, launchBrowser, say, scriptedProvider, send, serve, startHost, tempDir, until } from "./harness.ts";

test("Supervisor opens on the workspace, links investigations to steering and can commission another review", async () => {
  const message = "Replay the lost response and count charges.";
  const widget = { root: "a", elements: { a: { type: "Markdown", props: { text: "**One order, two charges.**" } } } };
  const { faux, requests } = scriptedProvider({
    Mira: [say("The order ID stays the same."), say("I reproduced two charges.")],
    Supervisor: [
      say(`Hold the checkout release.\n\n\`\`\`view\n${JSON.stringify(widget)}\n\`\`\``),
      call("send", { to: ["Mira"], message, wake: true }),
      say("Mira checked orders but not payments."),
      say("Rechecking the payment flow."),
    ],
  });
  const host = await startHost(tempDir("reviews-"), tempDir("work-"), faux, undefined, true);
  host.review();
  const done = () => host.store.trajectory("Supervisor")?.state === "idle";
  await until(() => requests.Supervisor?.length && done(), "workspace report");
  await send(host, "Mira", "Check the retry.");
  await until(() => requests.Supervisor?.length === 3 && done(), "agent report");
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  await page.locator('.go-to [title="Supervisor"]').click();
  await page.waitForURL(/\/supervisor$/);
  const reading = page.locator(".sv-reading");
  await reading.locator(".inline-view").getByText("One order, two charges.").waitFor();
  assert.equal(await page.locator('.go-to [title="Observations"]').count(), 0);
  const history = page.locator(".sv-history");
  const search = history.getByRole("searchbox", { name: "Search reviews" });
  await search.fill("Mira replay");
  await history.locator(".count").filter({ hasText: /^1$/ }).waitFor();
  await history.locator(".sv-row").click();
  await page.waitForURL(/\/supervisor\/[^/]+$/);
  await reading.getByText("Mira checked orders but not payments.").waitFor();
  await page.reload();
  await reading.getByText(/Steering \(1\)/).click();
  await reading.getByText(message, { exact: true }).waitFor();
  await reading.getByRole("button", { name: /Mira.*Delivered/ }).click();
  await page.waitForURL(/\/agent\/[^?]+\?entry=/);
  await page
    .locator(".log")
    .getByText(/Replay the lost response/)
    .first()
    .waitFor();
  await page.goBack();
  await reading.getByText("Record", { exact: true }).click();
  await reading
    .getByText(/\bsend\b/)
    .first()
    .waitFor();
  await page
    .locator(".sv-strip")
    .getByRole("button", { name: /Workspace/ })
    .click();
  await reading.getByText("Hold the checkout release.").waitFor();
  assert.equal(requests.Supervisor!.length, 3, "browsing never starts a review");
  await page.getByRole("button", { name: "New review" }).click();
  const dialog = page.getByRole("dialog", { name: "New review" });
  await dialog.getByText(/billable work/).waitFor();
  await dialog.getByRole("button", { name: "Review workspace" }).click();
  await history.getByText(/Rechecking the payment flow/).click();
  await reading.getByText("Rechecking the payment flow.").waitFor();
  assert.equal(requests.Supervisor!.length, 4);
  await page.setViewportSize({ width: 390, height: 844 });
  await reading.waitFor();
  assert.ok(await page.locator(".supervisor-page").evaluate((el) => el.scrollWidth <= el.clientWidth));
  // A previously started host accepts the URL but ignores the new view parameter.
  await page.route("**/api/supervisor?*", (route) => route.fulfill({ json: { reviews: [], hasMore: false } }));
  await page.reload();
  await page
    .getByRole("alert")
    .filter({ hasText: /Restart the host and reload/ })
    .waitFor();
});
