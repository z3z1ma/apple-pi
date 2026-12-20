import assert from "node:assert/strict";
import { test } from "node:test";
import { say, send, settled } from "./harness.ts";
import { network } from "./network-fixture.ts";

test("dropping on an owned row attaches only there; send and next crosses machines in both directions", async (t) => {
  // A reply that arrives before navigation can legitimately be read in the old frame.
  const switched = Promise.withResolvers<void>();
  t.after(() => switched.resolve());
  const { local, remote, page, frame, row } = await network(t, {
    local: [say("Laptop reply"), say("Local sent")],
    followUp: async (messages) => {
      await switched.promise;
      return say("Follow-up received")(messages);
    },
  });
  await send(local.host, "Mira", "Initial local question");
  const here = page.locator('nav button.trajectory[data-name="Mira"]:not([data-address])');
  await here.click();
  await page.locator(".log").getByText("Laptop record").waitFor();
  const localDraft = page.locator("form.composer textarea");
  await localDraft.fill("Keep this local");
  await page.locator(row).evaluate((element) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["remote only"], "note.txt", { type: "text/plain" }));
    for (const type of ["dragover", "drop"])
      element.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
  });
  await frame.locator(".composer-attachment").getByText("note.txt").waitFor();
  const draft = frame.locator("form.composer textarea");
  await draft.fill("Read this note");
  await send(local.host, "Mira", "Another question");
  await page.getByRole("button", { name: "Next unread agent" }).waitFor();
  await frame.getByRole("button", { name: "Send and next" }).waitFor();
  await draft.press("Control+Enter");
  await page.locator(".log").getByText("Laptop reply").waitFor();
  await page.locator("form.composer textarea:focus").waitFor();
  assert.equal(await localDraft.inputValue(), "Keep this local");
  assert.equal(await page.locator(".composer-attachment").count(), 0);
  switched.resolve();
  await settled(remote.host);
  await page.locator(`${row}[data-fresh=true]`).waitFor();
  await localDraft.press("Meta+Enter");
  await frame.locator(".log").getByText("Follow-up received").waitFor();
  await frame.locator("form.composer textarea:focus").waitFor();
  assert.equal(await draft.inputValue(), "");
  assert.equal(await frame.locator(".composer-attachment").count(), 0);
});

test("a narrow rail opens on f and a remote split never pins the local namesake", async (t) => {
  const { local, remote, page, frame, row, id } = await network(t);
  await send(local.host, "Mira", "Initial local question");
  const here = page.locator('nav button.trajectory[data-name="Mira"]:not([data-address])');
  await here.click();
  await page.locator(".log").getByText("Laptop record").waitFor();
  await page.locator(row).click({ modifiers: ["Shift"] });
  const log = page.frameLocator(".panel iframe[data-network-split]").locator(".log");
  await log.getByText("Devbox record").waitFor();
  await log.press("p");
  await page.locator(`[data-pinned=true] > ${row}`).waitFor();
  assert.ok(remote.host.store.agentPins([id]).get(id));
  assert.equal(local.host.state().trajectories.find((a) => a.name === "Mira")!.pinned, null);
  await page.goBack();
  await page.locator(row).click();
  await frame.locator(".log").getByText("Devbox record").waitFor();
  await page.setViewportSize({ width: 430, height: 850 });
  await frame.locator(".log").press("f");
  const search = page.locator('#drawer:popover-open input[aria-label="Filter agents"]:focus');
  await search.waitFor();
  await search.press("Escape");
  await page.keyboard.press("Escape");
  await frame.locator(".log").press("t");
  await page.waitForURL((url) => url.searchParams.get("remote") === "/tasks");
});

test("a disappearing peer keeps inert last-known rows, not live actions or an unread destination", async (t) => {
  const { page, remote, row, frame } = await network(t);
  await page.locator(row).click();
  await frame.locator(".log").getByText("Devbox record").waitFor();
  const draft = frame.locator("form.composer textarea");
  await draft.fill("Remember this on retry");
  let missing = true;
  await page.route("**/api/network", async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    await route.fulfill({ response, json: missing ? { ...snapshot, peers: [] } : snapshot });
  });
  const offline = page.getByText("devbox is unavailable.");
  await offline.waitFor();
  await send(remote.host, "Mira", "Reply while offline");
  await settled(remote.host);
  await page
    .locator(row)
    .getByText(/last known:/)
    .waitFor();
  await page.locator(row).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy link" }).waitFor();
  assert.equal(await page.getByRole("menuitem", { name: /^Pin/ }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Next unread agent" }).count(), 0);
  await page.keyboard.press("Escape");
  missing = false;
  await offline.getByRole("button", { name: "Retry" }).click();
  await frame.locator(".log").getByText("Follow-up received").waitFor();
  assert.equal(await draft.inputValue(), "Remember this on retry");
});

test("directory stalls leave a live owned workspace intact and expose local diagnostics", async (t) => {
  const { page, frame, row } = await network(t);
  await page.locator(row).click();
  await frame.locator(".log").getByText("Devbox record").waitFor();
  const draft = frame.locator("form.composer textarea");
  await draft.fill("Keep the workspace open");
  await page.route("**/api/network", (route) => route.fulfill({ status: 503 }));
  const status = page.getByRole("button", { name: "Network diagnostics for devbox · Degraded" });
  await status.click();
  const report = page.getByRole("dialog", { name: "Network diagnostics" });
  await report.getByText(/Connected since/).waitFor();
  await report.getByText("Host performance", { exact: true }).click();
  await report.getByRole("button", { name: "Update performance" }).waitFor();
  await report.getByRole("button", { name: "Close" }).click();
  assert.equal(await draft.inputValue(), "Keep the workspace open");
  assert.ok(await page.locator(row).isVisible());
  await page.unroute("**/api/network");
  await page.getByRole("button", { name: "Directory unavailable · Retry" }).click();
  await page.getByRole("button", { name: "Network diagnostics for devbox · Healthy" }).waitFor();
});
