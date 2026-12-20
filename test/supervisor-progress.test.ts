import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { openStore } from "../src/store.ts";
import { progress } from "../src/supervisor-progress.ts";
import { call, say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

function setup(path: string) {
  const store = openStore(path);
  store.addTrajectory(
    { id: "super", name: "super", started_by: null, cwd: tempDir("super-") },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  store.registerSupervisor("super");
  return store;
}

test("only newly committed workspace output accumulates across agents, restarts and projection rebuilds", (t) => {
  const path = join(tempDir("progress-"), "workspace.db");
  openStore(path).close();
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const queue = progress(db);
  const read = queue.supervisorProgress;
  db.exec(`INSERT INTO usage_totals(trajectory_id,output_tokens) VALUES ('a',80000),('b',0),('workspace',0);
    UPDATE usage_totals SET input_tokens=500000,cache_read_tokens=200000;
    UPDATE usage_totals SET output_tokens=30000 WHERE trajectory_id='workspace';
    BEGIN; UPDATE usage_totals SET output_tokens=90000; ROLLBACK;`);
  const start = read();
  assert.deepEqual({ ...start }, { output: 0, settled: 0 });
  db.exec(`UPDATE usage_totals SET output_tokens=output_tokens+8000 WHERE trajectory_id='a';
    UPDATE usage_totals SET output_tokens=7999 WHERE trajectory_id='b'`);
  assert.equal(queue.reviewDue(true), false);
  openStore(path).close();
  db.exec("UPDATE usage_totals SET output_tokens=8000 WHERE trajectory_id='b'");
  const mark = read();
  assert.equal(queue.reviewDue(true), true);
  db.exec("UPDATE derived SET schema_id=0");
  openStore(path).close();
  assert.deepEqual(read(), mark);
  db.exec(
    "INSERT INTO usage_totals(trajectory_id) VALUES('c'); UPDATE usage_totals SET output_tokens=64000 WHERE trajectory_id='c'",
  );
  assert.equal(queue.reviewDue(true), true);
  assert.equal(queue.reviewDue(false), false);
  const store = setup(path);
  store.close();
  assert.match(queue.dispatchReview("super", true)!.fact, /workspace · output/);
  assert.equal(read().output, 0);
  assert.equal(queue.reviewDue(true), false);
});

test("human work settles once across waits, not on peer wakes or unconsumed mail", async () => {
  const state = tempDir("progress-state-");
  const { faux } = scriptedProvider({
    Mira: [call("select", { any: [{ message: { from: "Kit" } }] }), call("exit", {}), say("peer reply"), say("done")],
    Kit: [],
  });
  const host = await startHost(state, tempDir("progress-work-"), faux);
  const read = host.store.supervisorProgress;
  await host.call(null, "spawn", { name: "Kit", message: "" });
  const wake = () => host.call("Kit", "send", { to: ["Mira"], message: "From: human", wake: true });
  await send(host, "Mira", "Wait for Kit");
  await settled(host);
  const waiting = read();
  assert.equal(waiting.settled, 0);
  await wake();
  await settled(host);
  const first = read();
  assert.equal(first.settled, 1);
  assert.equal(host.store.reviewDue(true), true);
  await wake();
  await settled(host);
  assert.equal(read().settled, 1);
  await host.call(null, "send", { to: ["Mira"], message: "Next", quiet: true });
  assert.equal(read().settled, 1);
  await send(host, "Mira", "Follow-up");
  await settled(host);
  assert.equal(read().settled, 2);
});

test("Supervisor families retain identity without triggering more reviews", (t) => {
  const cwd = tempDir("progress-work-");
  const path = join(cwd, "workspace.db");
  const store = openStore(path);
  const add = (id: string, started_by: string | null = null) =>
    store.addTrajectory({ id, name: id, started_by, cwd }, { base_seq: -1, messages: [], origin: "start", note: null });
  assert.equal(store.supervisorId(), undefined);
  add("first");
  store.registerSupervisor("first");
  add("next");
  store.registerSupervisor("next");
  add("child", "first");
  add("grandchild", "child");
  add("worker");
  store.close();

  const reopened = openStore(path);
  t.after(() => reopened.close());
  assert.equal(reopened.supervisorId(), "next");
  const timestamp = new Date().toISOString();
  const message = fauxAssistantMessage("report");
  message.usage = { ...message.usage, output: 16000, cost: { ...message.usage.cost, total: 1 } };
  for (const id of ["first", "next", "child", "grandchild", "worker"]) {
    assert.equal(reopened.isSupervisor(id), id !== "worker");
    // Exercise the storage triggers directly, independently of mail admission.
    reopened.addEntry(id, 0, {
      type: "message",
      id: "a",
      timestamp,
      parentId: null,
      message: { role: "user", content: "Review", timestamp: Date.now() },
    });
    reopened.addEntry(id, 1, { type: "message", id: "b", timestamp, parentId: "a", message });
  }
  assert.equal(reopened.supervisorProgress().output, 16000);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  assert.deepEqual(
    db
      .prepare("SELECT trajectory_id FROM supervisor_pending")
      .all()
      .map((row) => row.trajectory_id),
    ["worker"],
  );
});

test("earlier publications remain unplaced records after migration", (t) => {
  const path = join(tempDir("old-publications-"), "workspace.db");
  openStore(path).close();
  const db = new DatabaseSync(path);
  db.exec(`ALTER TABLE supervisor_publications DROP COLUMN placement;
  ALTER TABLE supervisor_publications DROP COLUMN archived;
  INSERT INTO supervisor_publications VALUES (1,'author',NULL,'then','## Overview','[]','[]');
  UPDATE supervisor_progress SET settled=2,paused=1;
  CREATE TRIGGER supervisor_settled AFTER INSERT ON run_completions BEGIN UPDATE supervisor_progress SET settled=settled+1; END;`);
  db.close();
  const store = openStore(path);
  t.after(() => store.close());
  assert.equal(store.supervisorPaused(), true);
  assert.equal(store.reviewDue(true), true);
  const migrated = new DatabaseSync(path);
  t.after(() => migrated.close());
  assert.equal(migrated.prepare("SELECT 1 FROM sqlite_schema WHERE name='supervisor_settled'").get(), undefined);
  assert.equal(migrated.prepare("SELECT 1 FROM supervisor_reviews").get(), undefined);
  assert.deepEqual(
    { ...migrated.prepare("SELECT * FROM supervisor_publications").get() },
    {
      id: 1,
      author_id: "author",
      entry_id: null,
      at: "then",
      body: "## Overview",
      refs: "[]",
      agents: "[]",
      archived: null,
      placement: null,
    },
  );
});

test("a durable review wake keeps its scope when interrupted before consumption", (t) => {
  const dir = tempDir("review-wake-");
  const path = join(dir, "workspace.db");
  const store = setup(path);
  t.after(() => store.close());
  store.claimHost({ id: "host", hostname: "mac", pid: 1, state_dir: dir }, () => false);
  store.enqueueReview();
  const queued = store.supervisorRevision();
  assert.throws(
    () =>
      store.transaction(() => {
        assert.ok(store.dispatchReview("super", false));
        throw new Error("wake failed");
      }),
    /wake failed/,
  );
  assert.equal(store.supervisorRevision(), queued);
  assert.equal(store.reviewDue(false), true);
  const wake = store.transaction(() =>
    store.addFact("super", store.dispatchReview("super", false)!.fact, { wake: true }),
  );
  const active = store.supervisorRevision();
  assert.notEqual(active, queued);
  const start = () => store.coordination.start("host", "super", [wake.id]);
  store.coordination.end(start(), { outcome: "interrupted" });
  assert.equal(store.supervisorRevision(), active);
  store.hold(["super"]);
  store.releaseHold("super");
  assert.equal(store.supervisorRevision(), active);
  store.enqueueReview();
  assert.equal(store.dispatchReview("super", true, true), undefined);
  store.coordination.end(start(), { outcome: "failure", detail: "failed before responding" });
  assert.equal(store.reviewDue(false), true);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  assert.deepEqual(
    db
      .prepare("SELECT status FROM supervisor_reviews ORDER BY id")
      .all()
      .map((r) => r.status),
    ["failed", "queued"],
  );
  assert.equal(db.prepare("SELECT count(*) AS runs FROM supervisor_review_runs WHERE review_id=1").get()!.runs, 2);
});

test("manual reviews take priority, then workspace and worker checks alternate under contention", (t) => {
  const dir = tempDir("review-backlog-");
  const path = join(dir, "workspace.db");
  const store = setup(path);
  t.after(() => store.close());
  store.claimHost({ id: "host", hostname: "mac", pid: 1, state_dir: dir }, () => false);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  for (const id of ["a", "b", "c"]) {
    store.addTrajectory(
      { id, name: id, started_by: null, cwd: dir },
      { base_seq: -1, messages: [], origin: "start", note: null },
    );
    db.prepare("INSERT INTO supervisor_reviews(trigger,agent) VALUES ('settled',?)").run(id);
  }
  function run(periodic = false) {
    const review = store.transaction(() => store.dispatchReview("super", true, periodic))!;
    store.coordination.end(store.coordination.start("host", "super", []), { outcome: "success" });
    return review.fact;
  }
  store.enqueueReview();
  assert.match(run(), /workspace · manual/);
  db.exec("UPDATE supervisor_progress SET output=16000");
  assert.match(run(true), /trajectory:a/);
  assert.equal(store.supervisorProgress().output, 16000);
  assert.match(run(true), /workspace · active work check/);
  assert.equal(store.supervisorProgress().output, 0);
  db.exec("UPDATE supervisor_progress SET output=16000");
  assert.match(run(), /trajectory:b/);
  assert.match(run(), /workspace · output/);
  assert.match(run(), /trajectory:c/);
  assert.equal(store.reviewDue(true), false);
});
