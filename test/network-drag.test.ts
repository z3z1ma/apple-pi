import assert from "node:assert/strict";
import { test } from "node:test";
import { network, other } from "./network-fixture.ts";
import { send, settled } from "./harness.ts";

const before = { targetPosition: { x: 30, y: 5 } };

test("dragging owned rows reorders siblings, opens a split over an embedded record and detaches only on the source host", async (t) => {
  const { remote, local, page, row, frame, id } = await network(t);
  await page.setViewportSize({ width: 1540, height: 980 });
  await send(local.host, "Mira", "This is the laptop");
  await remote.host.call("Mira", "spawn", { name: "Lyra", message: "Begin" });
  await settled(remote.host);
  await remote.host.call("Mira", "spawn", { name: "Oak", message: "" });
  const agent = (name: string) => remote.host.state().trajectories.find((a) => a.name === name)!;
  const button = (name: string) => `[data-address="devbox/${agent(name).id}"]`;
  const child = page.locator(button("Lyra"));
  const oak = page.locator(button("Oak"));
  const mira = page.locator(row);
  const localMira = page.locator('.agents [data-walk="Mira"]');
  const rows = page.locator('[data-remote-host="devbox"] [data-address]');
  const order = () => rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-address")!.split("/")[1]));
  const lyraId = agent("Lyra").id,
    oakId = agent("Oak").id;
  await page.locator(`${button("Oak")}[data-depth="1"]`).waitFor();
  await child.dragTo(localMira, before);
  await localMira.dragTo(mira, before);
  assert.ok(!agent("Lyra").detached);
  assert.equal(await page.evaluate(() => localStorage.getItem("apple-pi-rail-order")), null);
  await oak.dragTo(child, before);
  await page.reload();
  await page.locator(`${button("Oak")}[data-depth="1"]`).waitFor();
  assert.deepEqual(await order(), [id, oakId, lyraId]);
  await mira.click();
  await frame.locator(".log").getByText("Devbox record").waitFor();
  const path = new URL(page.url()).pathname;
  await child.dragTo(page.locator("main.main"));
  await page.frameLocator(".panel iframe[data-network-split]").locator(".log").getByText("Started on devbox").waitFor();
  assert.equal(new URL(page.url()).pathname, path);
  await child.dragTo(page.locator(".roster-tools"));
  await page.locator(`${button("Lyra")}[data-depth="0"]`).waitFor();
  assert.ok(agent("Lyra").detached);
  await oak.dragTo(mira, before);
  await page.locator(`${button("Oak")}[data-depth="0"]`).waitFor();
  await page.reload();
  await page.locator(`${button("Oak")}[data-depth="0"]`).waitFor();
  assert.deepEqual(await order(), [oakId, id, lyraId]);
  assert.equal(await page.evaluate(() => localStorage.getItem("apple-pi-rail-order")), null);
  assert.ok(!local.host.state().trajectories[0]!.detached);
});

test("a shared agent can be dragged to a split but not detached or moved to another machine", async (t) => {
  const { remote, join, id, row } = await network(t);
  remote.host.network!.mail.share(id, "read");
  const guest = await (await join(other, {})).open();
  const mira = guest.locator(row);
  await mira.dragTo(guest.locator(".roster-tools"));
  assert.equal(await guest.locator("[data-agent-drag]").count(), 0);
  await mira.dragTo(guest.locator("main.main"));
  await guest
    .frameLocator(".panel iframe.workspace-pane")
    .locator(".remote-thread .log")
    .getByText("Devbox record")
    .waitFor();
  assert.equal(await guest.locator(".panel iframe[data-network]").count(), 0);
});
