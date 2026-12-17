import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";
import { direction } from "./network-wan.ts";

test("WAN shaping pipelines propagation, shares serialization and injects seeded retransmission stalls", () => {
  const link = { rtt: 100, mbps: 8, seed: 42, loss: 0 };
  const { schedule } = direction(link);
  assert.equal(schedule(1000, 10), 61);
  assert.equal(schedule(2000, 10), 63);
  assert.equal(schedule(1000, 50), 101);
  const { schedule: lost, stats } = direction({ ...link, loss: 1 });
  assert.equal(lost(2920, 0).toFixed(2), "152.92");
  assert.equal(stats.losses, 2);
  const trace = () => {
    const d = direction({ ...link, loss: 0.5 });
    return Array.from({ length: 8 }, () => d.schedule(1000, 0));
  };
  assert.deepEqual(trace(), [151, 152, 53, 154, 155, 156, 157, 158]);
});

test("WAN lab exercises both lanes, a stalled reader, fault fencing and recovery against a private relay", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    "scripts/bench-network.mjs",
    "--rtt",
    "10",
    "--samples",
    "2",
    "--mib",
    "1",
    "--peers",
    "4",
    "--streams",
    "41",
    "--faults",
    "--freeze",
    "80",
  ]);
  const result = JSON.parse(stdout);
  assert.ok(result.recovery.freezeMs >= 79);
  assert.ok(result.recovery.sshMs > 0 && result.recovery.rotateMs > 0 && result.recovery.restartMs > 0);
  assert.ok(result.loaded.bulkBytes >= 2 ** 20 && result.loaded.mediaBytes > 0);
  assert.ok(result.mux.primary.receivedBytes && result.mux.secondary.receivedBytes);
  assert.equal(result.mux.reconnects, 0);
  assert.ok(result.upload.bytes >= result.loaded.bulkBytes);
  assert.ok(result.metrics.some((row: { hubMetrics: unknown[] }) => row.hubMetrics.length === 5));
});
