import assert from "node:assert/strict";
import { test } from "node:test";
import { network } from "./network-fixture.ts";

test("remote snooze preserves unread, can be undone and breaks for a pending decision", async (t) => {
  const { page, row, remote, id } = await network(t);
  const snoozed = page.locator(`${row}[data-fresh=true][data-snoozed=true]`);
  const awake = page.locator(`${row}[data-fresh=true][data-snoozed=false]`);
  async function snooze() {
    await awake.click({ button: "right" });
    await page.getByRole("menuitem", { name: /Snooze for an hour/ }).click();
    await snoozed.waitFor();
  }
  await snooze();
  const undo = page.locator(".presentation-undo", { hasText: "devbox" });
  await undo.getByRole("button", { name: "Undo", exact: true }).click();
  await awake.waitFor();
  await snooze();
  await page.reload();
  await snoozed.waitFor();
  await remote.host.call("Mira", "elicit", {
    title: "Deploy now?",
    fields: [{ id: "now", kind: "boolean", label: "Deploy" }],
  });
  await awake.waitFor();
  await page.waitForFunction(
    (key) => !(key in JSON.parse(localStorage.getItem("apple-pi-network:devbox:apple-pi-snooze")!)),
    id,
  );
  assert.equal(await page.evaluate(() => localStorage.getItem("apple-pi-snooze")), null);
});

test("leave, restore and read receipts travel both ways between the rail and an owned workspace", async (t) => {
  const { page, frame, row, id, remote } = await network(t);
  const agent = page.locator(row);
  const leave = async () => {
    await agent.click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Leave/ }).click();
    await agent.waitFor({ state: "detached" });
  };
  await page.locator(`${row}[data-fresh=true]`).waitFor();
  await leave();
  const undo = page.locator(".presentation-undo", { hasText: "devbox" });
  await undo.getByRole("button", { name: "Undo", exact: true }).click();
  await page.locator(`${row}[data-fresh=true]`).click();
  await frame.locator(".log").getByText("Devbox record").waitFor();
  await page.locator(`${row}[data-fresh=false]`).waitFor();
  const read = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? "{}"),
    "apple-pi-network:devbox:apple-pi-read",
  );
  assert.equal(read[id], remote.host.state().trajectories.find((t) => t.id === id)!.written);
  await leave();
  await frame.getByRole("button", { name: "Manage agent" }).click();
  await frame.locator(".manage-agent-menu").getByRole("button", { name: "Restore" }).click();
  await agent.waitFor();
  const local = await page.evaluate(() =>
    ["apple-pi-seen", "apple-pi-read", "apple-pi-done"].map((key) => JSON.parse(localStorage.getItem(key) ?? "{}")),
  );
  for (const marks of local) assert.ok(!Object.hasOwn(marks, id));
});

test("automatic leave on a peer keeps unread entries and a manual restore survives aging", async (t) => {
  const { page, row } = await network(t);
  const unread = page.locator(`${row}[data-fresh=true]`);
  await unread.waitFor();
  const later = async (hours: number) => {
    await page.clock.setFixedTime(new Date(Date.now() + hours * 3600_000));
    await page.evaluate(() => dispatchEvent(new Event("focus")));
  };
  await later(9);
  await unread.waitFor({ state: "detached" });
  const filter = page.getByRole("searchbox", { name: "Filter agents" });
  await filter.fill("devbox on leave");
  await unread.waitFor();
  await page.getByRole("button", { name: "Restore Mira on devbox" }).click();
  await unread.waitFor({ state: "detached" });
  await filter.fill("");
  await later(24);
  await unread.waitFor();
});

test("native notification ignores existing peer requests and opens a fresh request on its machine", async (t) => {
  const { page, frame, remote } = await network(t);
  const ask = (message: string) => remote.host.call("Mira", "send", { request: "human", message });
  await ask("Previous remote question");
  await page.addInitScript(() => {
    Object.defineProperty(document, "hasFocus", { value: () => false });
    const bridge = {
      postMessage(command: string) {
        if (command !== "status")
          document.documentElement.dataset.alerts = (document.documentElement.dataset.alerts ?? "") + command;
        return Promise.resolve("granted");
      },
    };
    Object.defineProperty(window, "webkit", { value: { messageHandlers: { applePiNotifications: bridge } } });
  });
  await page.reload();
  await page.waitForFunction(() => document.title === "(1) Apple Pi");
  await ask("Fresh remote question");
  const token = await page.locator("html[data-alerts]").getAttribute("data-alerts");
  assert.match(token ?? "", /^[a-f0-9-]{36}$/);
  await page.evaluate((detail) => dispatchEvent(new CustomEvent("apple-pi-notification", { detail })), token);
  await frame
    .getByRole("dialog", { name: "Needs you" })
    .getByRole("heading", { name: "Fresh remote question" })
    .waitFor();
});

test("deferring a peer decision keeps same-number local decisions active", async (t) => {
  const { page, frame, remote, local } = await network(t);
  const fields = [{ id: "now", kind: "boolean", label: "Deploy" }];
  await remote.host.call("Mira", "elicit", { title: "Remote release", fields });
  const peer = page.locator("nav .need", { hasText: "Remote release" });
  await peer.click();
  await local.host.call("Mira", "elicit", { title: "Local release", fields });
  const sheet = frame.getByRole("dialog", { name: "Needs you" });
  await sheet.getByRole("button", { name: "Defer", exact: true }).click();
  await peer.getByText(/Deferred/).waitFor();
  await page
    .locator("nav .need")
    .first()
    .getByText(/Local release/)
    .waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("apple-pi-deferred")), null);
  assert.equal(remote.host.store.elicitations.get(1).status, "pending");
  assert.equal(local.host.store.elicitations.get(1).status, "pending");
});
