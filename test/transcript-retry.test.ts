import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

test("a failed transcript commit retries the tool result without leaving a sequence gap", async () => {
  const state = tempDir("transcript-retry-");
  const { faux } = scriptedProvider({ Mira: [call("bash", { command: "echo marker" }), say("Done")] });
  const host = await startHost(state, tempDir("transcript-work-"), faux);
  // Agent messages now commit in a different process. Fail that actual write,
  // then lift the fault when the host checks whether the commit reached SQLite.
  const db = new DatabaseSync(join(state, "workspace.db"));
  db.exec(`CREATE TRIGGER fail_result AFTER INSERT ON entries WHEN NEW.role='toolResult'
    BEGIN SELECT RAISE(ABORT, 'simulated commit failure'); END`);
  const entries = host.store.entries;
  let failed = false;
  host.store.entries = (...args) => {
    if (!failed && host.writerMetrics().failed) {
      db.exec("DROP TRIGGER fail_result");
      failed = true;
    }
    return entries(...args);
  };
  try {
    await send(host, "Mira", "Run command");
    await settled(host);
  } finally {
    db.close();
  }
  assert.ok(failed);
  assert.deepEqual(rows(state, "SELECT max(seq)+1-count(*), count(*) FILTER (WHERE role='toolResult') FROM entries"), [
    [0, 1],
  ]);
});

test("after restart, a gap in older history does not block wakes or forks or renumber entries", async () => {
  const state = tempDir("transcript-gap-");
  const work = tempDir("transcript-work-");
  const first = await startHost(state, work, scriptedProvider({ Mira: [say("Before gap")] }).faux);
  await send(first, "Mira", "Initial message");
  await settled(first);
  const id = first.store.trajectory("Mira")!.id;
  const gap = first.entries("Mira").at(-1)!.seq + 1;
  first.store.addEntry(id, gap + 1, {
    type: "custom",
    customType: "host_error",
    id: "abc00001",
    parentId: "missing1",
    timestamp: new Date().toISOString(),
    data: { message: "previous commit failed" },
  });
  await first.stop();
  const { faux, requests } = scriptedProvider({ Mira: [say("After gap")], Sol: [say("After fork")] });
  const host = await startHost(state, work, faux);
  const wake = await send(host, "Mira", "Wake again");
  assert.doesNotMatch(wake.text, /could not be activated/);
  await settled(host);
  assert.match(JSON.stringify(requests.Mira), /Before gap/);
  const history = host.entries("Mira");
  assert.equal(history[gap]!.seq, gap + 1);
  assert.equal(history[gap + 1]!.seq, gap + 2);
  const cut = history.at(-1)!;
  await host.call(null, "fork", { from: "Mira", entry: cut.entry.id, name: "Sol", message: "Continue" });
  await settled(host);
  assert.match(JSON.stringify(requests.Sol), /After gap/);
  assert.equal(host.entries("Sol")[history.length]!.seq, cut.seq + 1);
});

test("SQLite auto-rollback preserves the original failure and the connection remains usable", async () => {
  const state = tempDir("transcript-rollback-");
  const host = await startHost(state, tempDir("transcript-work-"), scriptedProvider({}).faux);
  const id = host.store.trajectory("Mira")!.id;
  const db = new DatabaseSync(join(state, "workspace.db"));
  try {
    db.exec(`CREATE TRIGGER fail_write BEFORE UPDATE OF model ON trajectories WHEN NEW.model = 'fail'
      BEGIN SELECT RAISE(ROLLBACK, 'original storage error'); END`);
  } finally {
    db.close();
  }
  assert.throws(
    () => host.store.transaction(() => host.store.setTrajectoryModel(id, "fail", null)),
    /original storage error/,
  );
  host.store.transaction(() => host.store.setTrajectoryModel(id, "faux/faux-1", null));
  assert.equal(host.store.trajectory("Mira")!.model, "faux/faux-1");
});
