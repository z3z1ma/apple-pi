import assert from "node:assert/strict";
import { test } from "node:test";
import { network, other } from "./network-fixture.ts";

test("Nucleus presence crosses an owner tunnel but not an agent sharing grant", async (t) => {
  const { page, frame, remote, join, id, row } = await network(t);
  const home = await remote.open();
  await home.getByRole("button", { name: "Live collaborators" }).click();
  await home.getByLabel("Share this tab").check();
  await page.getByRole("button", { name: "Open devbox", exact: true }).click();
  await frame.locator(".live-person", { hasText: "Nucleus · Mira" }).waitFor({ state: "attached" });
  await frame.getByRole("button", { name: "Live collaborators" }).click();
  await frame.locator(".live-person", { hasText: "Nucleus · Mira" }).waitFor();
  remote.host.network!.mail.share(id, "write");
  const guest = await (await join(other, {})).open();
  await guest.locator(row).click();
  await guest.locator(".remote-thread").waitFor();
  assert.equal(await guest.locator(".presence-toggle").count(), 0);
  const status = await guest.evaluate(async () => {
    const response = await fetch("/api/network/owner/devbox/api/presence", {
      method: "POST",
      headers: {
        authorization: `Bearer ${sessionStorage.getItem("apple-pi-token")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ tab: crypto.randomUUID(), sequence: 1, sharing: false, anchor: null }),
    });
    return response.status;
  });
  assert.equal(status, 403);
  await home.getByLabel("Share this tab").uncheck();
  await frame.locator(".live-person").waitFor({ state: "detached" });
});
