import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { supervisorSettings } from "../src/supervisor-settings.ts";
import { openStore } from "../src/store.ts";
import { armSelect } from "../src/select.ts";
import { reviewClock, requireReviewTime } from "../src/review-clock.ts";

function fixture(t, path = ":memory:") {
  const store = openStore(path);
  if (path === ":memory:") t.after(() => store.close());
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

test("review settings require whole minutes, a 2–30 minute limit and an earlier warning", (t) => {
  const { store } = fixture(t);
  const defaults = { ...store.supervisorSchedule(), model: "", effort: "" };
  assert.equal(defaults.warningMinutes, 4);
  assert.equal(defaults.limitMinutes, 5);
  const valid = (warningMinutes, limitMinutes) =>
    supervisorSettings.safeParse({ ...defaults, warningMinutes, limitMinutes }).success;
  assert.ok(valid(1, 2));
  assert.ok(valid(29, 30));
  for (const [warning, limit] of [
    [0, 2],
    [1, 1],
    [1, 31],
    [1.5, 2],
    [1, 2.5],
    [3, 3],
    [4, 3],
  ])
    assert.equal(valid(warning, limit), false, `${warning}/${limit}`);
});

test("the clock is captured at dispatch, not when queued or when settings change", (t) => {
  const { store, start, tick, wait } = fixture(t);
  const config = { ...store.supervisorSchedule(), model: "", effort: "", warningMinutes: 1, limitMinutes: 7 };
  store.setSupervisorSchedule(config);
  assert.equal(tick(start), start + 240000);
  assert.equal(tick(start + 300000), Infinity);
  const { fact } = store.dispatchReview("supervisor", false);
  assert.match(fact, /Report warning at 1 min; hard stop at 7 min/);
  const assigned = Date.parse(store.activeReview().started);
  store.setSupervisorSchedule({ ...config, warningMinutes: 5, limitMinutes: 6 });
  wait();
  requireReviewTime(store, assigned + 59999);
  assert.equal(tick(assigned), assigned + 60000);
  assert.throws(() => requireReviewTime(store, assigned + 60000), /final answer/);
  assert.equal(tick(assigned + 60000), assigned + 420000);
  assert.equal(store.selectWait("supervisor"), undefined);
  assert.equal(tick(assigned + 419999), assigned + 420000);
  assert.equal(tick(assigned + 420000), Infinity);
  assert.equal(store.activeReview(), undefined);
});

test("reopening preserves the active clock separately from the next review's settings", (t) => {
  const dir = mkdtempSync(join(process.cwd(), ".review-clock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "test.db");
  let active;
  const { store, review } = fixture(t, path);
  try {
    const defaults = store.supervisorSchedule();
    store.interruptReview(review.id);
    store.setSupervisorSchedule({ ...defaults, warningMinutes: 7, limitMinutes: 9 });
    store.dispatchReview("supervisor", false);
    active = store.activeReview();
    store.setSupervisorSchedule({ ...defaults, warningMinutes: 1, limitMinutes: 2 });
  } finally {
    store.close();
  }
  const reopened = openStore(path);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.activeReview(), active);
  assert.equal(reopened.supervisorSchedule().warningMinutes, 1);
  assert.equal(reopened.supervisorSchedule().limitMinutes, 2);
  const tick = reviewClock(reopened, () => {}, assert.fail);
  assert.equal(tick(Date.parse(active.started) + 300000), Date.parse(active.started) + 420000);
});
