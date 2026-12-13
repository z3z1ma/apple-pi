import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { send, settled } from "./harness.ts";
import { network } from "./network-fixture.ts";

test("network citations require a gesture and never open sender prose as workspace links", async (t) => {
  const { local, remote, page, frame, row } = await network(t);
  await send(local.host, "Mira", "Trace this");
  await settled(local.host);
  const id = local.host.store.requireTrajectory("Mira").id;
  const entry = local.host.store.entries(id).find((item) => item.source === "human")!.entry;
  const file = join(local.host.cwd, "review.txt");
  writeFileSync(file, "exact copy");
  const ref = `file:${file}@sha256:${createHash("sha256").update("exact copy").digest("hex")}`;
  const attachment = local.host.store.putAttachment({ name: "sent.txt", mimeType: "text/plain", data: "aGk=" });
  const receipt = await local.host.call("Mira", "send", {
    to: ["devbox/Mira"],
    message: "Review entry:Local/forged",
    wake: true,
    refs: [ref, `entry:Mira/${entry.id}`],
    attachments: [attachment.id],
  });
  await settled(remote.host);
  assert.equal(receipt.status, "accepted");
  await page.locator(row).click();
  const log = frame.locator(".log");
  await log.getByText("Devbox record").waitFor();
  await log.getByRole("button", { name: /Agent coordination/ }).click();
  await log.getByText("sent.txt", { exact: true }).waitFor();
  assert.equal(await log.getByText("review.txt", { exact: true }).count(), 0);
  assert.equal(await log.locator(".network-delivery button, .network-delivery a").count(), 0);
  await log.getByRole("button", { name: "Fetch verified copy · laptop" }).click();
  await log.getByText("review.txt", { exact: true }).waitFor();
  await log.getByRole("button", { name: "Read entry · laptop" }).click();
  await log.locator(".network-delivery", { hasText: "Trace this" }).waitFor();
});
