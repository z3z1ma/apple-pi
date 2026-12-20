import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { network, other } from "./network-fixture.ts";
import { settled } from "./harness.ts";

// Observe real paint calls, including redraws with motion paused. A successful
// network heartbeat alone doesn't mean a peer made it onto the canvas.
async function observe(page: Page) {
  await page.evaluate(() => {
    const ctx = document.querySelector<HTMLCanvasElement>(".nu-stage canvas")!.getContext("2d")!;
    const fill = ctx.fillText.bind(ctx);
    ctx.fillText = (text, ...args) => {
      if (text === "alex" || text === "sam") ctx.canvas.dataset.pointer = text;
      if (text.startsWith("◎ ")) ctx.canvas.dataset.focus = `${text}:${args[0]}`;
      fill(text, ...args);
    };
  });
}
test("a shared agent connects Chat to Orbit, paints both cursors, and keeps focus on the selected satellite", async (t) => {
  const { remote, join, row, id } = await network(t);
  await remote.host.call("Mira", "spawn", { name: "Lyra", message: "Check this." });
  await settled(remote.host);
  const lyra = remote.host.state().trajectories.find((a) => a.name === "Lyra")!.id;
  const mail = remote.host.network!.mail;
  mail.share(id, "write");
  mail.share(lyra, "private");
  const owner = await remote.open();
  await owner.goto(`${new URL(owner.url()).origin}/nucleus/${id}`);
  const guest = await (await join(other, {})).open();
  await guest.locator(row).click();
  await owner.locator(".chat-sight", { hasText: "sam · Chat" }).waitFor();
  await guest.locator(".chat-sight", { hasText: "alex · Orbit" }).waitFor();
  const thread = guest.locator(".remote-thread");
  await thread.getByRole("button", { name: "Orbit", exact: true }).click();
  await thread.locator(".nu-stage canvas").waitFor();
  await owner.locator(".chat-sight", { hasText: "sam · Orbit" }).waitFor();
  await observe(owner);
  await observe(guest);
  for (const page of [owner, guest]) {
    await page.getByRole("button", { name: "Pause motion" }).click();
    await page.locator(".nu-stage canvas").hover({ position: { x: 140, y: 90 } });
  }
  await owner.locator('canvas[data-pointer="sam"]').waitFor();
  await guest.locator('canvas[data-pointer="alex"]').waitFor();
  const focused = owner.locator('canvas[data-focus^="◎ sam:"]');
  await focused.waitFor();
  const center = await focused.getAttribute("data-focus");
  await thread.getByRole("button", { name: "Find agent" }).click();
  await thread.getByRole("button", { name: "Inspect Lyra" }).click();
  await thread.getByText("Map only").waitFor();
  await owner.locator(`canvas[data-focus^="◎ sam:"]:not([data-focus="${center}"])`).waitFor();
  await owner.getByLabel("Invite to co-write").selectOption({ index: 1 });
  await guest.getByRole("button", { name: "Join prompt" }).click();
  const shared = guest.getByLabel("Shared message", { exact: true });
  await shared.fill("Across views");
  await owner.locator('textarea[aria-label="Shared message"]').waitFor();
  await thread.getByRole("button", { name: "Chat", exact: true }).first().click();
  await owner.locator(".chat-sight", { hasText: "sam · Chat" }).waitFor();
  assert.equal(await shared.inputValue(), "Across views");
  await guest.route("**/api/network/transcript?**", (route) => route.abort(), { times: 1 });
  await thread.getByText(/Transcript unavailable/).waitFor();
  assert.equal(await shared.inputValue(), "Across views");
  await thread.getByRole("button", { name: "Retry", exact: true }).click();
  await thread.locator("article.entry", { hasText: "Devbox record" }).waitFor();
  assert.equal(await shared.inputValue(), "Across views");
  const own = owner.getByLabel("Shared message", { exact: true });
  await owner.getByRole("button", { name: "Inspect Mira" }).click();
  await owner.getByRole("button", { name: "Open conversation", exact: true }).click();
  // A loaded chat can report its reading range before the first heartbeat.
  await guest.locator(".chat-sight", { hasText: /alex( · Chat|(?:On )?#)/ }).waitFor();
  assert.equal(await own.inputValue(), "Across views");
  await owner.getByRole("button", { name: "Center Mira in Nucleus" }).click();
  await guest.locator(".chat-sight", { hasText: "alex · Orbit" }).waitFor();
  assert.equal(await own.inputValue(), "Across views");
  await owner.getByRole("button", { name: "Gravity", exact: true }).click();
  await guest.locator(".chat-sight").getByText("alex").waitFor({ state: "detached" });
  assert.equal(await owner.locator(".live-chat").count(), 0);
});

test("an empty workspace can reach a shared Orbit through Constellation", async (t) => {
  const { remote, join, id } = await network(t);
  remote.host.network!.mail.share(id, "read");
  const workspace = await join(other, {});
  workspace.host.store.retire([workspace.host.store.requireTrajectory("Mira").id]);
  const guest = await workspace.open();
  await guest.goto(`${new URL(guest.url()).origin}/nucleus`);
  await guest.getByRole("button", { name: "Explore Constellation" }).click();
  await guest.locator(".nu-map-key", { hasText: "1 network workspace" }).waitFor();
  await guest.locator(".nu-current").click();
  await guest.locator(".remote-thread .nu-stage canvas").waitFor();
  assert.equal(new URL(guest.url()).search, "?lens=orbit");
});
