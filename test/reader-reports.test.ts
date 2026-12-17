import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { createReader } from "../src/reader.ts";
import { openStore } from "../src/store.ts";
import { descendants, tempDir } from "./harness.ts";

test("fixed reports run in pooled children with fresh snapshots and do not change arbitrary SQL privileges", async () => {
  const root = tempDir("reports-");
  const store = openStore(join(root, "workspace.db"));
  const reader = createReader(store.path, process.env);
  try {
    const now = new Date();
    assert.deepEqual(
      await reader.report("usage", undefined, "7d", "agent", now),
      store.usageHistory("7d", "agent", now),
    );
    const children = () => descendants(/src\/reader\.ts/);
    const first = children();
    assert.equal(first.length, 1);
    await assert.rejects(reader.report("stats", undefined, "unknown"), /No trajectory unknown/);
    await assert.rejects(reader.query("BEGIN", []), /not authorized|denied/);
    store.addTask({ title: "added", dir: null, parent_id: null, created_by: null }, root);
    const result = await reader.report("stats", undefined);
    assert.equal(result.tasks[0]?.title, "added");
    assert.deepEqual(children(), first);

    const controller = new AbortController();
    const callers = Array.from({ length: 6 }, () => reader.report("stats", controller.signal));
    const { reportLimit } = reader.metrics();
    assert.ok(reportLimit >= 2 && reportLimit <= 4);
    assert.equal(children().length, reportLimit);
    controller.abort();
    await Promise.all(callers.map((pending) => assert.rejects(pending, /aborted/)));
    assert.equal(reader.metrics().cancelled, callers.length);
    assert.deepEqual(await reader.report("stats", undefined), result);
  } finally {
    reader.close();
    store.close();
  }
});

// Run this test alone for a cold/warm admission benchmark on a throwaway WAL database.
test("mixed bursts keep a hard process bound and drain every lane", async (t) => {
  const store = openStore(join(tempDir("reader-burst-"), "workspace.db"));
  const reader = createReader(store.path, process.env);
  try {
    for (const phase of ["cold", "warm"]) {
      const start = performance.now();
      const bulk = Array.from({ length: 12 }, () => reader.report("timeline", undefined));
      const sql = Array.from({ length: 24 }, (_, i) => reader.query("SELECT ?", [i]));
      const live = Array.from({ length: 12 }, () => reader.report("stats", undefined));
      const peak = reader.metrics();
      assert.ok(peak.workers <= peak.limit && peak.limit <= 10);
      assert.ok(peak.historyQueued > 0 && peak.sqlQueued > 0);
      assert.ok(peak.running > peak.sqlRunning + peak.historyRunning);
      const [results] = await Promise.all([Promise.all(sql), Promise.all(live), Promise.all(bulk)]);
      assert.deepEqual(
        results.map((r) => r.rows),
        sql.map((_, i) => [[i]]),
      );
      assert.equal(reader.metrics().queued, 0);
      assert.equal(reader.metrics().running, 0);
      t.diagnostic(
        `${phase}: 48 reads in ${Math.round(performance.now() - start)} ms, ${peak.workers} workers, ${peak.queued} queued`,
      );
    }
  } finally {
    reader.close();
    store.close();
  }
});

test("forked SQL readers ignore the parent launcher's module input flags and exit after close", () => {
  const script = `
    import { createReader } from ${JSON.stringify(new URL("../src/reader.ts", import.meta.url).href)};
    const reader = createReader(":memory:", process.env);
    try { console.log(JSON.stringify((await reader.query("SELECT 42", [])).rows)); }
    finally { reader.close(); }
  `;
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 15_000,
  });
  assert.equal(output.trim(), "[[42]]");
});
