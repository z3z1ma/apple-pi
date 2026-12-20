import assert from "node:assert/strict";
import { test } from "node:test";
import { settled } from "./harness.ts";
import { network, other } from "./network-fixture.ts";

test("a shared Orbit link loads no transcript, follows readable satellites by ID, and keeps private satellites on the map without navigation", async (t) => {
  const { remote, join, id } = await network(t);
  await remote.host.call("Mira", "spawn", { name: "Lyra", message: "Begin work" });
  await settled(remote.host);
  const child = remote.host.state().trajectories.find((a) => a.name === "Lyra")!.id;
  const mail = remote.host.network!.mail;
  mail.share(id, "write");
  mail.share(child, "read");
  const guest = await (await join(other, {})).open();
  const url = (target: string) => `${new URL(guest.url()).origin}/network/devbox%2F${target}`;
  const reads: string[] = [];
  guest.on("request", (r) => {
    if (r.url().includes("/api/network/transcript?")) reads.push(r.url());
  });
  await guest.goto(`${url(id)}?lens=orbit`);
  const thread = guest.locator(".remote-thread");
  const button = (name: string) => thread.getByRole("button", { name, exact: true });
  async function inspect() {
    await button("Find agent").click();
    await button("Inspect Lyra").click();
  }
  await inspect();
  await button("Center Lyra").click();
  await thread.locator("canvas[aria-label^=Lyra]").waitFor();
  assert.equal(guest.url(), `${url(child)}?lens=orbit`);
  assert.equal(await thread.locator("form.composer").count(), 0);
  await guest.goBack();
  await inspect();
  assert.deepEqual(reads, []);
  await button("Open chat with Lyra").click();
  await thread.locator(".log").getByText("Started on devbox").waitFor();
  assert.equal(guest.url(), url(child));
  await guest.goBack();
  await guest.setViewportSize({ width: 360, height: 680 });
  await inspect();
  await button("Center Lyra").waitFor();
  assert.ok(await thread.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  mail.share(child, "private");
  await button("Refresh").click();
  await thread.getByText("Map only").waitFor();
  await thread.locator(".nu-caption strong", { hasText: "Lyra · Idle" }).waitFor();
  assert.equal(await button("Open chat with Lyra").count(), 0);
  assert.equal(await button("Center Lyra").count(), 0);
  mail.share(id, "contact");
  await thread.getByText(/Transcript and pending decisions are private/).waitFor();
  assert.equal(await thread.locator("canvas,.live-chat,.remote-views").count(), 0);
});

test("a dropped read preserves the live room but a denied Orbit unmounts it", async (t) => {
  const { remote, join, id, row } = await network(t);
  remote.host.network!.mail.share(id, "write");
  const guest = await (await join(other, {})).open();
  await guest.locator(row).click();
  const thread = guest.locator(".remote-thread");
  const room = thread.locator(".live-chat");
  await room.waitFor();
  await room.evaluate((el) => el.setAttribute("data-test-session", "same"));
  await guest.route("**/api/network/transcript?*", (route) => route.abort());
  await thread.getByRole("button", { name: "Refresh" }).click();
  await thread.getByText(/Transcript unavailable/).waitFor();
  assert.equal(await room.getAttribute("data-test-session"), "same");
  assert.equal(await thread.locator(".entry,form.composer").count(), 0);
  await guest.route("**/api/network/orbit?*", (route) => route.fulfill({ status: 403, json: { error: "Denied" } }));
  await thread.getByRole("button", { name: "View in Nucleus" }).click();
  await thread.getByText(/Orbit unavailable.*Denied/).waitFor();
  assert.equal(await thread.locator("canvas,.live-chat,form.composer").count(), 0);
});
