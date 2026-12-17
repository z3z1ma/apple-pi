import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { maintenanceReminders, visibleReading } from "../src/core/maintenance.ts";
import { say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

test("briefing checks are per trajectory and reset on a new revision, reminder or retirement", () => {
  const reminders = maintenanceReminders();
  const check = (tokens: number, now: number, revision?: string, agent = "Mira") =>
    reminders.reading(agent, { tokens, now, revision, window: 1_000_000 });
  assert.equal(check(16_000, 0), "");
  assert.equal(check(31_999, 599_999), "");
  assert.match(check(32_000, 599_999), /briefing.md.*missing/);
  assert.equal(check(32_001, 600_000), "");
  assert.equal(check(49_000, 1_200_000, "v1"), "");
  assert.equal(check(50_000, 1_799_999, "v1"), "");
  assert.match(check(50_000, 1_800_000, "v1"), /possibly stale/);
  assert.equal(check(50_000, 1_800_000, undefined, "Kid"), "");
  assert.equal(check(10_000, 1_800_001, "v1"), "");
  assert.match(check(26_000, 1_800_002, "v1"), /possibly stale/);
  reminders.forget("Mira");
  assert.equal(check(50_000, 2_800_000), "");
});

test("grooming nudges coalesce crossed bands and rearm after a substantial trim", () => {
  const reminders = maintenanceReminders();
  const check = (tokens: number, window = 1_000_000) =>
    reminders.reading("A", { tokens, window, now: 0, revision: undefined });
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
  assert.ok(JSON.stringify(fullRequests.Mira![0]).includes(briefing));
  await send(host, "Mira", "a".repeat(210_000));
  await settled(host);
  assert.equal(existsSync(briefing), false);
  writeFileSync(briefing, "private test sentinel");
  await send(host, "Mira", "b".repeat(70_000));
  await settled(host);
  const [first, second, third] = readings.Mira!;
  assert.equal(readings.Mira!.length, 3);
  assert.doesNotMatch(first!, /maintenance/);
  assert.match(second!, /\[maintenance\].*briefing.md.*context.json/);
  assert.doesNotMatch(visibleReading(second!), /maintenance/);
  assert.match(visibleReading(second!), /\[host\] inference 2/);
  assert.doesNotMatch(third!, /maintenance/);
  assert.ok(!JSON.stringify(fullRequests.Mira).includes("private test sentinel"));
  assert.doesNotMatch(readFileSync(join(root, "transcript.jsonl"), "utf8"), /\[maintenance\]/);
  for (const inference of host.store.inferences("Mira")) {
    const dispatched = host.dispatched(inference.id)!;
    assert.equal(dispatched.sha256, dispatched.recorded);
  }
});
