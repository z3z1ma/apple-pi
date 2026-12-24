import assert from "node:assert/strict";
import test from "node:test";
import { openStore } from "../src/store.ts";
import { armSelect } from "../src/select.ts";
import { reviewClock, requireReviewTime } from "../src/review-clock.ts";

function fixture(t) {
  const store = openStore(":memory:");
  t.after(() => store.close());
  for (const id of ["supervisor", "worker"]) {
    store.addTrajectory(
      { id, name: id, cwd: process.cwd(), started_by: null },
      { base_seq: -1, messages: [], origin: "start", note: null },
    );
  }
  store.claimHost({ id: "host", hostname: "test", pid: 1, state_dir: process.cwd() }, () => false);
  store.registerSupervisor("supervisor");
  store.enqueueReview();
  store.enqueueReview("worker");
  store.dispatchReview("supervisor", false);
  const review = store.activeReview();
  const start = Date.parse(review.started);
  const wait = (id = "supervisor") => armSelect(store, id, { any: [{ timeout_ms: 7200000 }] });
  const interrupts = [];
  const tick = reviewClock(
    store,
    () => {},
    (r) => interrupts.push(r),
  );
  return { store, review, start, tick, wait, interrupts };
}

test("a review has a single clock across waits, with a final minute for a report", (t) => {
  const { store, start, wait, tick, review } = fixture(t);
  wait();
  wait("worker");
  assert.equal(tick(start), start + 240000);
  requireReviewTime(store, start);
  assert.throws(() => requireReviewTime(store, start + 240000), /final answer/);
  assert.ok(store.selectWait("supervisor"));
  assert.equal(tick(start + 240000), start + 300000);
  assert.equal(store.selectWait("supervisor"), undefined);
  assert.ok(store.taskExecution.deferred().includes("supervisor"));
  assert.equal(store.pendingWakeIds("supervisor").length, 1);
  tick(start + 241000);
  assert.equal(store.pendingWakeIds("supervisor").length, 1);
  wait();
  assert.equal(tick(start + 280000), start + 300000);
  assert.equal(store.selectWait("supervisor"), undefined);
  assert.deepEqual(store.activeReview(), review);
  assert.ok(store.selectWait("worker"));
});

test("upgrade with a ten-hour wait frees the single slot without resuming expired work", (t) => {
  const { store, start, wait, tick, review } = fixture(t);
  wait();
  wait("worker");
  assert.equal(tick(start + 36000000), Infinity);
  assert.equal(store.selectWait("supervisor"), undefined);
  assert.ok(store.selectWait("worker"));
  assert.equal(store.hasPendingWake("supervisor"), false);
  assert.equal(store.reviewDue(false), true);
  assert.match(store.dispatchReview("supervisor", false).fact, /trajectory:worker/);
  store.interruptReview(review.id);
  assert.notEqual(store.activeReview().id, review.id);
});

test("a running review retains ownership until its own run settles", (t) => {
  const { store, start, tick, review, interrupts } = fixture(t);
  store.setTrajectoryState("supervisor", "running");
  const run = store.coordination.start("host", "supervisor", []);
  tick(start + 240000);
  assert.equal(store.hasPendingWake("supervisor"), false);
  tick(start + 300000);
  assert.deepEqual(interrupts, [review]);
  assert.equal(store.dispatchReview("supervisor", false), undefined);
  store.setTrajectoryState("supervisor", "idle");
  store.coordination.end(run, { outcome: "cancelled" });
  assert.equal(store.activeReview(), undefined);
  assert.equal(store.reviewDue(false), true);
  assert.throws(() => requireReviewTime(store), /final answer/);
});

test("a select armed across the warning boundary settles before it is woken", (t) => {
  const { store, start, wait, tick, review } = fixture(t);
  store.setTrajectoryState("supervisor", "running");
  const run = store.coordination.start("host", "supervisor", []);
  wait();
  tick(start + 240000);
  assert.ok(store.selectWait("supervisor"));
  store.setTrajectoryState("supervisor", "idle");
  store.coordination.end(run, { outcome: "suspended", detail: "Select armed." });
  tick(start + 240001);
  assert.deepEqual(store.activeReview(), review);
  assert.equal(store.selectWait("supervisor"), undefined);
  assert.ok(store.hasPendingWake("supervisor"));
});
