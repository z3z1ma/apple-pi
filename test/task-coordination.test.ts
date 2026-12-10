import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { openReader, openStore } from "../src/store.ts";
import { coordinationOperations } from "../src/task-coordination-operations.ts";
import { validate, type Caller } from "../src/operations.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "coordination-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  const store = openStore(path);
  const seed = new DatabaseSync(path);
  seed.exec(`INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('a','Ada','/','2026-01-01'),('b','Mira','/','2026-01-01');
    INSERT INTO tasks(id,title,dir,status,created_at) VALUES (1,'One','/one','draft','2026-01-01'),(2,'Two','/two','draft','2026-01-01');`);
  seed.close();
  return { path, store };
}

const by = (actor: string | null) => ({ actor, entryId: null, callId: null });

test("task state CAS is atomic across connections; JSON null, deletion and revision history stay distinct", (t) => {
  const { path, store } = fixture(t);
  const other = openStore(path);
  try {
    const first = store.writeTaskState(1, "phase", '"working"', null, by("a"));
    assert.ok(first.applied && first.current);
    assert.equal(other.writeTaskState(1, "phase", '"loser"', null, by("b")).applied, false);
    const next = other.writeTaskState(1, "phase", "null", first.current.revision, by("b"));
    assert.ok(next.applied && next.current);
    assert.equal(next.current.value, "null");
    assert.equal(store.writeTaskState(1, "phase", '"stale"', first.current.revision, by("a")).applied, false);
    assert.deepEqual(store.writeTaskState(1, "phase", null, next.current.revision, by("a")), {
      applied: true,
      current: null,
    });
    assert.deepEqual(other.readTaskState(1, "phase"), []);
    const newest = other.writeTaskState(1, "phase", '"working"', null, by("b")).current!;
    assert.ok(newest.revision > next.current.revision);
    assert.equal(store.writeTaskState(1, "phase", '"stale"', first.current.revision, by("a")).applied, false);
    assert.equal(store.writeTaskState(2, "phase", '"another task"', null, by("a")).applied, true);
  } finally {
    other.close();
    store.close();
  }
  const reader = openReader(path);
  try {
    assert.deepEqual(reader.query("SELECT value FROM task_state_events WHERE task_id=1 ORDER BY id").rows, [
      ['"working"'],
      ["null"],
      [null],
      ['"working"'],
    ]);
  } finally {
    reader.close();
  }
  const reopened = openStore(path);
  try {
    assert.equal(reopened.readTaskState(1, "phase")[0]?.value, '"working"');
    assert.equal(reopened.readTaskState(2, "phase")[0]?.value, '"another task"');
  } finally {
    reopened.close();
  }
});

test("resource claims are globally exclusive and survive idle runs and restart; retirement frees them", (t) => {
  const { path, store } = fixture(t);
  const other = openStore(path);
  try {
    const first = store.acquireClaim("file:shared", 1, by("a"));
    assert.ok(first.acquired);
    assert.equal(other.acquireClaim("file:shared", 2, by("b")).acquired, false);
    assert.equal(other.acquireClaim("file:shared", 1, by("a")).claim.id, first.claim.id);
    assert.equal(other.releaseClaim("file:shared", "b").released, false);
    assert.equal(other.activeClaim("file:shared")?.owner, "Ada");
    assert.equal(store.acquireClaim("file:shared", 2, by("a")).acquired, false);
  } finally {
    other.close();
    store.close();
  }
  const reopened = openStore(path);
  try {
    assert.equal(reopened.taskClaims(1)[0]?.owner, "Ada");
    reopened.retire(["a"]);
    assert.equal(reopened.activeClaim("file:shared"), null);
    assert.ok(reopened.acquireClaim("file:shared", 2, by("b")).acquired);
    assert.equal(reopened.releaseClaim("file:shared", null).released, true);
    assert.equal(reopened.releaseClaim("file:shared", null).released, false);
    assert.throws(() => reopened.acquireClaim("file:shared", 1, by("a")), /retired/);
    assert.throws(() => reopened.acquireClaim("bad task", 999, by("b")), /No task/);
    assert.ok(reopened.acquireClaim("global", null, by(null)).acquired);
  } finally {
    reopened.close();
  }
  const reader = openReader(path);
  try {
    assert.deepEqual(reader.query("SELECT owner_id, release_reason FROM claims ORDER BY id").rows, [
      ["a", "retired"],
      ["b", "explicit"],
      [null, null],
    ]);
    assert.deepEqual(reader.query("SELECT resource, owner FROM active_claims").rows, [["global", "human"]]);
  } finally {
    reader.close();
  }
});

test("task state and claim operations validate and expose structured results for models and scripts", async (t) => {
  const { store } = fixture(t);
  try {
    const ops = coordinationOperations(store, () => {});
    const caller: Caller = {
      trajectory: store.requireTrajectory("Ada"),
      cwd: "/",
      position: () => ({ seq: -1, entryId: null, callId: null }),
    };
    const run = (name: string, args: unknown) => {
      const op = ops.find((candidate) => candidate.name === name)!;
      return op.run(caller, validate(op, args));
    };
    const result = await run("task_state", {
      task: 1,
      key: "progress",
      value: { done: [1, false, null] },
      expected: null,
    });
    assert.equal(result.applied, true);
    assert.deepEqual((result.current as { value: unknown }).value, { done: [1, false, null] });
    const found = await run("task_state", { task: 1, key: "progress" });
    assert.deepEqual(found.current, result.current);
    const deleted = await run("task_state", { task: 1, key: "progress", remove: true });
    assert.equal(deleted.applied, true);
    assert.equal(deleted.current, null);
    const nullValue = await run("task_state", { task: 1, key: "progress", value: null, expected: null });
    assert.equal(nullValue.applied, true);
    assert.notEqual(nullValue.current, null);
    assert.equal((nullValue.current as { value: unknown }).value, null);
    assert.equal((await run("claim", { resource: "source.ts", task: 1 })).acquired, true);
    assert.equal((await run("claim", { resource: "source.ts", release: true })).released, true);
    assert.throws(() => run("task_state", { task: 1, key: "progress", value: null, remove: true }), /not both/);
  } finally {
    store.close();
  }
});
