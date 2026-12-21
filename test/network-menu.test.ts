import assert from "node:assert/strict";
import { test } from "node:test";
import { network, other } from "./network-fixture.ts";
import { send, settled, until } from "./harness.ts";

test("remote More, secondary click and the keyboard share one scoped menu", async (t) => {
  const { local, remote, page, row, id } = await network(t);
  await send(local.host, "Mira", "Local homonym");
  await settled(local.host);
  const agent = page.locator(row);
  const menu = page.getByRole("menu", { name: "Actions for Mira on devbox" });
  await agent.hover();
  await page.getByRole("button", { name: "More for Mira on devbox" }).click();
  await menu.getByRole("menuitem", { name: /^Pin/ }).waitFor();
  const items = menu.getByRole("menuitem");
  const options = await items.allTextContents();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await agent.click({ button: "right" });
  await menu.waitFor();
  assert.equal(await menu.getAttribute("data-context-menu"), "true");
  assert.deepEqual(await items.allTextContents(), options);
  await menu.getByRole("menuitem", { name: /^Pin/ }).click();
  const pinned = () => remote.host.state().trajectories.find((a) => a.id === id)?.pinned;
  await until(pinned, "remote pin");
  assert.ok(!local.host.state().trajectories[0]!.pinned);
  await agent.press("Shift+F10");
  await menu.getByRole("menuitem", { name: /^Unpin/ }).waitFor();
  await page.keyboard.press("ArrowDown");
  assert.match(await page.locator(":focus").innerText(), /^Unpin/);
  await page.keyboard.press("Enter");
  await until(() => !pinned(), "remote unpin");
  assert.ok(!local.host.state().trajectories[0]!.pinned);
  await agent.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /Snooze until a time/ }).click();
  const dialog = page.locator("dialog.snooze-dialog");
  await dialog.getByText("Snooze attention · Mira on devbox").waitFor();
  await dialog.getByRole("button", { name: "Snooze" }).click();
  await agent.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /Resume attention/ }).click();
  // A decision that arrived while the custom-time dialog was open must win.
  await agent.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /Snooze until a time/ }).click();
  await remote.host.call("Mira", "elicit", {
    title: "Deploy this change?",
    fields: [{ id: "go", kind: "boolean", label: "Deploy" }],
  });
  await page.locator(`${row}[data-needs=true]`).waitFor();
  await dialog.getByRole("button", { name: "Snooze" }).click();
  await dialog.getByRole("alert").waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("apple-pi-snooze")), null);
});

test("remote detach and retirement use the confirmed peer's exact reach", async (t) => {
  const { remote, local, page, row, id } = await network(t);
  await send(local.host, "Mira", "Local homonym");
  await remote.host.call("Mira", "spawn", { name: "Lyra", message: "Start" });
  await settled(remote.host);
  const child = () => remote.host.state().trajectories.find((a) => a.name === "Lyra");
  const lyra = page.locator(`[data-address="devbox/${child()!.id}"]`);
  const menu = page.locator(".row-menu:popover-open");
  await lyra.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Detach", exact: true }).click();
  await until(() => child()?.detached, "remote detach");
  await lyra.and(page.locator('[data-depth="0"]')).waitFor();
  await lyra.click({ button: "right" });
  await menu.waitFor();
  assert.equal(await menu.getByRole("menuitem", { name: /Nest under|Detach/ }).count(), 0);
  await page.keyboard.press("Escape");
  await page.locator(row).click({ button: "right" });
  await menu.getByRole("menuitem", { name: /Retire/ }).click();
  const confirm = page.getByRole("dialog", { name: "Retire Mira on devbox?" });
  assert.doesNotMatch(await confirm.innerText(), /Lyra|detached/i);
  const retire = page.waitForRequest("**/api/network/owner/devbox/api/ops/retire");
  await confirm.getByRole("button", { name: "Retire" }).click();
  assert.deepEqual((await retire).postDataJSON(), { names: ["Mira"], expected_ids: [id] });
  await until(() => !remote.host.state().trajectories.some((a) => a.id === id), "retirement");
  assert.ok(child());
  assert.equal(local.host.state().trajectories[0]!.name, "Mira");
});

test("sharing write access does not grant agent management through the row menu", async (t) => {
  const { remote, join, id, row } = await network(t);
  remote.host.network!.mail.share(id, "write");
  const guest = await (await join(other, {})).open();
  await guest.locator(row).click({ button: "right" });
  const menu = guest.locator(".row-menu:popover-open");
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), [
    "Open in split",
    "Copy agent address",
    "Copy link",
  ]);
  await guest.keyboard.press("p");
  await guest.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (text: string) => {
        document.body.dataset.copied = text;
      },
    });
  });
  await menu.getByRole("menuitem", { name: "Copy agent address" }).click();
  assert.equal(await guest.locator("body").getAttribute("data-copied"), `devbox/${id}`);
  assert.ok(!remote.host.state().trajectories[0]!.pinned);
});
