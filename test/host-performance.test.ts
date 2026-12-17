import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { createProviderStreams } from "../src/provider-streams.ts";
import { hostPerformance } from "../src/host-performance.ts";

const queue = { running: 0, queued: 0, completed: 0, failed: 0, waitTotalMs: 0 };
const sources = {
  onStreamFailure: () => () => {},
  reportMetrics: () => ({ ...queue, runTotalMs: 0 }),
  writerMetrics: () => ({ ...queue, commitTotalMs: 0 }),
  streamMetrics: () => ({}),
};
function response(statusCode = 200, writableFinished = true) {
  return Object.assign(new EventEmitter(), { statusCode, writableFinished }) as ServerResponse;
}

test("performance uses bounded buckets, excludes stream lifetimes and rotates without a reader", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const metrics = hostPerformance(sources);
  t.after(metrics.close);
  for (let i = 0; i < 200; i++) {
    const res = response(i % 2 ? 200 : 404);
    metrics.request(res, `/api/trajectories/private-${i}/entries`);
    res.emit("close");
  }
  const stream = response();
  metrics.request(stream, "/api/events");
  stream.emit("close");
  const pending = response(200, false);
  metrics.request(pending, "/api/trajectories/other/entries");
  const { current } = metrics.snapshot();
  assert.equal(current.http.length, 1);
  const [row] = current.http;
  assert.equal(row!.category, "transcript");
  assert.equal(row!.count, 200);
  assert.equal(row!.errors, 100);
  assert.ok(row!.maxMs >= row!.p99Ms && row!.p99Ms >= row!.p95Ms);
  t.mock.timers.tick(60_000);
  pending.emit("close");
  const next = metrics.snapshot();
  assert.deepEqual(next.previous!.http, current.http);
  assert.equal(next.current.http[0]!.aborted, 1);
  assert.equal(next.current.http[0]!.count, 0);
  t.mock.timers.tick(60_000);
  assert.deepEqual(metrics.snapshot().previous!.http, next.current.http);
});

test("a disconnect during event backpressure clears gauges and preserves totals", (t) => {
  const metrics = hostPerformance(sources);
  t.after(metrics.close);
  const client = response();
  const flow = metrics.connect(client);
  flow.write();
  flow.stall();
  flow.defer();
  const before = metrics.snapshot().events;
  assert.equal(before.active, 1);
  assert.equal(before.stalled, 1);
  client.emit("close");
  flow.resume();
  const after = metrics.snapshot().events;
  assert.equal(after.active, 0);
  assert.equal(after.stalled, 0);
  assert.equal(after.stalls, 1);
  assert.equal(after.deferred, 1);
  assert.equal(after.writes, 1);
});

test("provider failures retain bounded, anonymous before/during evidence and detach at shutdown", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const streams = createProviderStreams(() => {});
  const reports = { ...sources.reportMetrics(), completed: 42 };
  const writer = { ...sources.writerMetrics(), commitTotalMs: 77 };
  const metrics = hostPerformance({
    onStreamFailure: streams.onFailure,
    reportMetrics: () => ({ ...reports }),
    writerMetrics: () => ({ ...writer }),
    streamMetrics: streams.snapshot,
  });
  t.after(metrics.close);
  function fail(errorMessage: string) {
    const message = fauxAssistantMessage("private", { stopReason: "error", errorMessage });
    streams.boundary("private-agent", { type: "message_start", message });
    streams.boundary("private-agent", { type: "message_end", message });
  }
  for (let i = 0; i < 20; i++) fail("private-token");
  reports.completed += 4;
  reports.runTotalMs = 87;
  t.mock.timers.tick(5000);
  writer.commitTotalMs += 6;
  reports.queued = 3;
  fail("private stream disconnected before completion");
  const recent = metrics.snapshot().incidents;
  assert.equal(recent.length, 16);
  assert.ok(!JSON.stringify(recent).includes("private"));
  const latest = recent[0]!;
  assert.equal(latest.kind, "disconnect");
  assert.equal(typeof latest.gapMs, "number");
  assert.equal(latest.complete, false);
  assert.equal(latest.previous!.reports.completed, 4);
  assert.equal(latest.previous!.reports.runMs, 87);
  assert.equal(latest.reports.queued, 3);
  assert.equal(latest.during.writer.commitMs, 6);
  assert.equal(recent[1]!.kind, "error");
  assert.equal(recent[1]!.previous, null);
  writer.waitTotalMs += 5;
  writer.commitTotalMs += 2;
  reports.queued = 0;
  t.mock.timers.tick(5000);
  writer.commitTotalMs += 100;
  t.mock.timers.tick(60_000);
  const finished = metrics.snapshot().incidents[0]!;
  assert.equal(finished.complete, true);
  assert.equal(finished.during.writer.commitMs, 8);
  assert.equal(finished.during.writer.waitMs, 5);
  assert.equal(finished.reports.queued, 3);
  assert.equal(typeof finished.during.gcMs, "number");
  assert.ok("loopMaxMs" in finished.during);
  metrics.close();
  fail("after shutdown");
  assert.deepEqual(metrics.snapshot().incidents[0], finished);
});
