import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { maintenanceReminders, visibleReading } from "../src/core/maintenance.ts";
import { say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

test("context reminders are per trajectory and reset on retirement", () => {
  const reminders = maintenanceReminders();
  const sample = { tokens: 64_000, window: 1_000_000 };
  assert.match(reminders.reading("Mira", sample), /context.json/);
  assert.match(reminders.reading("Kid", sample), /context.json/);
  reminders.forget("Mira");
  assert.match(reminders.reading("Mira", sample), /context.json/);
  assert.equal(reminders.reading("Kid", sample), "");
});

test("grooming nudges coalesce crossed bands and rearm after a substantial trim", () => {
  const reminders = maintenanceReminders();
  const check = (tokens: number, window = 1_000_000) => reminders.reading("A", { tokens, window });
  assert.equal(check(63_999), "");
  assert.match(check(64_000), /context.json/);
  assert.equal(check(63_500), "");
  assert.equal(check(64_001), "");
  assert.equal(check(192_000).match(/context.json/g)?.length, 1);
  assert.equal(check(10_000), "");
  assert.match(check(64_000), /context.json/);
  assert.match(check(65_000, 100_000), /context.json/);
  assert.equal(check(74_999, 100_000), "");
  assert.match(check(75_000, 100_000), /context.json/);
  assert.match(check(90_000, 100_000), /context.json/);
  assert.equal(check(90_001, 100_000), "");
});

test("maintenance travels in replayable readings without deliveries, transcript entries, automatic edits or extra requests", async () => {
  const state = tempDir("maintenance-state-");
  const { faux, readings, fullRequests } = scriptedProvider({ Mira: [say("ok"), say("ok"), say("ok")] });
  const host = await startHost(state, tempDir("maintenance-work-"), faux);
  const id = host.store.trajectory("Mira")!.id;
  const root = join(state, "trajectories", id);
  const briefing = join(root, "briefing.md");
  await send(host, "Mira", "hello");
  await settled(host);
  assert.doesNotMatch(JSON.stringify(fullRequests.Mira![0]), /briefing\.md/);
  await send(host, "Mira", "a".repeat(210_000));
  await settled(host);
  assert.equal(existsSync(briefing), false);
  writeFileSync(briefing, "private test sentinel");
  await send(host, "Mira", "b".repeat(70_000));
  await settled(host);
  const [first, second, third] = readings.Mira!;
  assert.equal(readings.Mira!.length, 3);
  assert.doesNotMatch(first!, /maintenance/);
  assert.match(second!, /\[maintenance\].*context.json/);
  assert.doesNotMatch(second!, /briefing/);
  assert.doesNotMatch(visibleReading(second!), /maintenance/);
  assert.match(visibleReading(second!), /\[host\] inference 2/);
  assert.doesNotMatch(third!, /maintenance/);
  assert.equal(readFileSync(briefing, "utf8"), "private test sentinel");
  assert.doesNotMatch(JSON.stringify(host.state().trajectories), /private test sentinel/);
  assert.ok(!JSON.stringify(fullRequests.Mira).includes("private test sentinel"));
  assert.doesNotMatch(JSON.stringify(host.entries("Mira")), /\[maintenance\]/);
  for (const inference of host.store.inferences("Mira")) {
    const dispatched = host.dispatched(inference.id)!;
    assert.equal(dispatched.sha256, dispatched.recorded);
  }
});
