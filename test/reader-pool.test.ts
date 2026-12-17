import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { test } from "node:test";
import { createReaderPool } from "../src/reader-pool.ts";
import { until } from "./harness.ts";

// Control completions and process exits separately, including cancellation before close.
function controlled(options = {}) {
  const children: ChildProcess[] = [];
  const starts: string[] = [];
  const pool = createReaderPool(
    () => {
      const child = new ChildProcess();
      child.send = (input) => !!starts.push(String(input));
      child.kill = () => true;
      children.push(child);
      return child;
    },
    { cores: 8, pressure: () => false, ...options },
  );
  const answer = (i: number) => children[i]!.emit("message", { value: i });
  return { ...pool, starts, children, answer };
}

test("history cannot monopolize report readers or starve behind interactive work", async () => {
  const pool = controlled({ cores: 2 });
  const history = ["history1", "history2"].map((name) => pool.request("history", name));
  const live = Array.from({ length: 6 }, (_, i) => pool.request("interactive", `live${i}`));
  assert.deepEqual(pool.starts, ["history1", "live0"]);
  assert.equal(pool.metrics().historyQueued, 1);
  for (let i = 0; i < 4; i++) pool.answer(0);
  assert.deepEqual(pool.starts, ["history1", "live0", "live1", "live2", "live3", "history2"]);
  for (let i = 0; i < 3; i++) pool.answer(0);
  pool.answer(1);
  await Promise.all([...history, ...live]);
  assert.equal(pool.metrics().completed, 8);
  pool.close();
});

test("pressure lowers admissions, not in-flight work; recovery refills capacity", async () => {
  let pressure = false;
  const pool = controlled({ pressure: () => pressure });
  const jobs = Array.from({ length: 8 }, () => pool.request("interactive", "work"));
  assert.equal(pool.starts.length, 4);
  pressure = true;
  pool.answer(0);
  pool.answer(1);
  assert.equal(pool.starts.length, 4);
  pool.answer(2);
  assert.equal(pool.metrics().running, 2);
  assert.equal(pool.metrics().queued, 3);
  pressure = false;
  pool.answer(3);
  assert.equal(pool.metrics().running, 4);
  for (let i = 0; i < 4; i++) pool.answer(i);
  await Promise.all(jobs);
  pool.close();
});

test("only the reserved short SQL slot expires; reports still run and cancellation cannot bypass the cap", async () => {
  const pool = controlled({ cores: 2, overflowMs: 20 });
  const regular = [1, 2].map(() => assert.rejects(pool.request("sql", "regular"), /host stopped/));
  const deadline = assert.rejects(pool.request("sql", "stuck"), /short-query slot timed out/);
  const queued = pool.request("sql", "next");
  const reports = [1, 2].map(() => pool.request("interactive", "report"));
  assert.equal(pool.metrics().sqlQueued, 1);
  await deadline;
  assert.equal(pool.metrics().timedOut, 1);
  assert.equal(pool.metrics().workers, pool.metrics().limit);
  assert.equal(pool.metrics().sqlQueued, 1);
  pool.answer(3);
  assert.equal(pool.starts.at(-1), "next");
  pool.answer(3);
  pool.answer(4);
  await Promise.all([queued, ...reports]);
  assert.equal(pool.metrics().sqlRunning, 2);
  pool.close();
  await Promise.all(regular);
});

test("queued cancellation, overload, worker failure, shutdown and idle expiry settle cleanly", async () => {
  const pool = controlled({ cores: 2, idleMs: 20 });
  const first = assert.rejects(pool.request("history", "dies"), /reader stopped/);
  const abort = new AbortController();
  const cancelled = assert.rejects(pool.request("history", "never", abort.signal), /aborted/);
  abort.abort();
  const next = pool.request("history", "next");
  pool.children[0]!.emit("close");
  pool.answer(1);
  await Promise.all([first, cancelled, next]);
  assert.deepEqual(pool.starts, ["dies", "next"]);
  await until(() => !pool.metrics().idle, "idle expiry");
  pool.children[1]!.emit("close");
  assert.equal(pool.metrics().workers, 0);
  const jobs = Array.from({ length: 257 }, () => assert.rejects(pool.request("history", "pending"), /host stopped/));
  await assert.rejects(pool.request("history", "excess"), /queue full/);
  assert.equal(pool.metrics().rejected, 1);
  pool.close();
  await Promise.all(jobs);
  assert.equal(pool.metrics().queued, 0);
  assert.equal(pool.metrics().running, 0);
});
