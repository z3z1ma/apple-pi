import assert from "node:assert/strict";
import { test } from "node:test";
import { dragAxis, release, wheelGesture } from "../src/ui/flick.ts";

test("drag waits through jitter and yields ambiguous movement to scrolling", () => {
  assert.equal(dragAxis(6, -5), "pending");
  assert.equal(dragAxis(10, -9), "scroll");
  assert.equal(dragAxis(-9, 1), "pull");
  assert.equal(release(-108, 100, 80, 400), undefined);
});

test("short flicks need speed; deliberate pulls work at any speed in either direction", () => {
  assert.equal(release(-38, 3, 55, 500), 1);
  assert.equal(release(-38, 3, 400, 500), undefined);
  assert.equal(release(15, 1, 5, 300), undefined);
  assert.equal(release(55, 3, 900, 300), -1);
  assert.equal(release(-100, 14, 1100, 1000), 1);
  assert.equal(release(0, 0, 0, 500), undefined);
});

test("trackpad accumulates small deltas and latches across momentum and reversals until idle", () => {
  const steps: number[] = [];
  const wheel = wheelGesture((step) => steps.push(step));
  assert.equal(wheel(0, 1, 0, false), false);
  assert.equal(wheel(20, 4, 10, false), true);
  assert.deepEqual(steps, []);
  wheel(30, 3, 30, false);
  wheel(120, 0, 50, false);
  wheel(65, 1, 170, false);
  wheel(-110, 0, 300, false);
  assert.deepEqual(steps, [1]);
  wheel(-65, 0, 550, false);
  assert.deepEqual(steps, [1, -1]);
});

test("vertical scrolling or a nested control owns the gesture even when its tail moves across the card", () => {
  const steps: number[] = [];
  const wheel = wheelGesture((step) => steps.push(step));
  assert.equal(wheel(5, 40, 0, false), false);
  wheel(85, 0, 40, false);
  assert.equal(wheel(-90, 0, 400, true), false);
  wheel(-90, 1, 450, false);
  assert.deepEqual(steps, []);
  wheel(60, 1, 700, false);
  assert.deepEqual(steps, [1]);
});
