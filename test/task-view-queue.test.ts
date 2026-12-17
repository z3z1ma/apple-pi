import assert from "node:assert/strict";
import { test } from "node:test";
import { taskViewQueue } from "../src/ui/task-view-queue.ts";

test("task views limit concurrent reads, discard stale work and publish once per frame", async (t) => {
  const frames: FrameRequestCallback[] = [];
  const previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  t.after(() => {
    globalThis.requestAnimationFrame = previous;
  });
  const reads: { id: number; signal: AbortSignal; finish: (result: string) => void }[] = [];
  const published: Map<number, string>[] = [];
  const queue = taskViewQueue<string>(
    (id, signal) => new Promise((finish) => reads.push({ id, signal, finish })),
    (updates) => published.push(updates),
  );
  for (let id = 1; id <= 8; id++) queue.request(id, "first");
  queue.request(1, "later");
  queue.request(2, "first");
  assert.equal(reads.length, 4);
  for (const read of reads) read.finish("first");
  await Promise.resolve();
  assert.equal(reads.length, 8);
  assert.equal(frames.length, 1);
  queue.request(3, "later");
  frames[0]!(0);
  assert.deepEqual(published, [
    new Map([
      [2, "first"],
      [4, "first"],
    ]),
  ]);
  queue.close();
  for (const read of reads.slice(4)) {
    assert.ok(read.signal.aborted);
    read.finish("late");
  }
  await Promise.resolve();
  assert.equal(reads.length, 8);
  assert.equal(frames.length, 1);
});
