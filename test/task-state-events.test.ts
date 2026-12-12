import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { openStore } from "../src/store.ts";
import { taskStateOperation } from "../src/task-state-operations.ts";
import { validate, type Caller } from "../src/operations.ts";
import { armSelect, clearDismissedWaits, resolveSelect } from "../src/select.ts";
import { call, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "task-state-events-"));
  const path = join(dir, "state.db");
  const store = openStore(path);
  const seed = new DatabaseSync(path);
  seed.exec(`INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('a','Ada','/','2026-01-01'),('b','Kit','/','2026-01-01');
  INSERT INTO tasks(id,title,dir,status,created_at) VALUES (1,'One','/one','draft','2026-01-01'),(2,'Two','/two','draft','2026-01-01');`);
  seed.close();
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const caller: Caller = {
    trajectory: store.requireTrajectory("Ada"),
    cwd: "/",
    position: () => ({ seq: -1, entryId: null, callId: null }),
  };
  const op = taskStateOperation(store, () => {});
  const invoke = (input: unknown) => op.run(caller, validate(op, input));
  return { store, path, invoke };
}
const by = { actor: "a", entryId: null, callId: null };

test("transactions validate and compare every key before changes, with hierarchical snapshots and historical replay", async (t) => {
  const { store, path, invoke } = fixture(t);
  assert.equal(
    (
      await invoke({
        task: 1,
        transaction: [
          { key: "jobs", value: null },
          { key: "jobs/a", value: 1 },
          { key: "jobs/b", value: 2 },
          { key: "jobs2", value: 3 },
        ],
      })
    ).applied,
    true,
  );
  const before = store.snapshotTaskState(1, undefined, "jobs");
  assert.deepEqual(
    before.states.map((s) => s.key),
    ["jobs", "jobs/a", "jobs/b"],
  );
  const revision = before.states[1]!.revision;
  const other = openStore(path);
  try {
    other.writeTaskState(1, "jobs/a", "4", revision, by);
    const blocked = await invoke({
      task: 1,
      transaction: [
        { key: "jobs/b", remove: true },
        { key: "jobs/a", expected: revision },
        { key: "jobs/c", expected: null, value: 5 },
      ],
    });
    assert.equal(blocked.applied, false);
    assert.deepEqual(blocked.conflicts, ["jobs/a"]);
    assert.equal(store.readTaskState(1, "jobs/b")[0]?.value, "2");
    assert.deepEqual(store.readTaskState(1, "jobs/c"), []);
    const success = await invoke({
      task: 1,
      transaction: [
        { key: "jobs/a", expected: other.readTaskState(1, "jobs/a")[0]!.revision },
        { key: "jobs/b", remove: true },
        { key: "jobs/c", value: 5, expected: null },
      ],
    });
    assert.equal(success.applied, true);
    assert.deepEqual(store.snapshotTaskState(1, undefined, "jobs", before.cursor), before);
    const snapshot = await invoke({ task: 1, prefix: "jobs", snapshot: true });
    assert.deepEqual(
      (snapshot.states as { key: string; value: unknown }[]).map(({ key, value }) => [key, value]),
      [
        ["jobs", null],
        ["jobs/a", 4],
        ["jobs/c", 5],
      ],
    );
    assert.throws(
      () =>
        invoke({
          task: 1,
          transaction: [
            { key: "dup", value: 1 },
            { key: "dup", value: 2 },
          ],
        }),
      /unique keys/,
    );
    assert.throws(
      () => invoke({ task: 1, transaction: [{ key: "good", value: 1 }, { key: "bad" }] }),
      /mutation or an expected/,
    );
    assert.deepEqual(store.readTaskState(1, "good"), []);
  } finally {
    other.close();
  }
});

test("revision predicates replay actual durable changes, including transient values and deletions", (t) => {
  const { store } = fixture(t);
  store.writeTaskState(1, "queue/a", "1", null, by);
  const cursor = store.snapshotTaskState(1).cursor;
  store.writeTaskState(2, "queue/a", "2", null, by);
  store.writeTaskState(1, "queue2", "3", null, by);
  store.writeTaskState(1, "queue/a", "null", undefined, by);
  store.writeTaskState(1, "queue/a", null, undefined, by);
  store.writeTaskState(1, "queue/a", "4", null, by);
  armSelect(store, "b", { any: [{ task_state: { task: 1, prefix: "queue", after: cursor, value: null } }] });
  assert.equal(resolveSelect(store, "b"), true);
  const deletion = store.selectTaskStateEvent({ task: 1, prefix: "queue", after: cursor, absent: true });
  assert.equal(deletion?.value, null);
  assert.equal(deletion?.key, "queue/a");
  const next = store.selectTaskStateEvent({
    task: 1,
    prefix: "queue",
    after: Number(deletion?.revision),
    absent: false,
  });
  assert.equal(next?.value, "4");
  assert.equal(store.selectTaskStateEvent({ task: 1, prefix: "queue", after: Number(next?.revision) }), undefined);
  assert.throws(() => armSelect(store, "b", { any: [{ task_state: { task: 1, prefix: "queue" } }] }), /level/);
  assert.throws(
    () => armSelect(store, "b", { any: [{ task_state: { task: 1, key: "queue", prefix: "queue", after: 0 } }] }),
    /key or prefix/,
  );
});

test("record predicates wake on observations, links and explicit artifact revisions", async () => {
  const state = tempDir("record-select-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("select", {
        all: [
          { observation: { subject: "task:1", after: 0 } },
          { link: { from: "task:1", relation: "produced", after: 0 } },
          { artifact_revision: { path: "/tmp/output.txt", revision: "sha256:one", after: 0 } },
        ],
      }),
      call("finish", {}),
    ],
    Kit: [],
  });
  const host = await startHost(state, tempDir("record-select-work-"), faux);
  await host.call(null, "create_task", { title: "Test" });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await send(host, "Mira", "Wait for the records");
  await until(() => requests.Mira?.length === 1, "record wait armed");
  await host.call("Kit", "observe", { body: "Noted", subject: "task:1" });
  await host.call("Kit", "link", { from: "task:1", relation: "produced", to: "file:/tmp/output.txt@sha256:two" });
  assert.equal(requests.Mira!.length, 1);
  await host.call("Kit", "link", { from: "file:/tmp/output.txt@sha256:one", relation: "supports", to: "task:1" });
  await until(() => requests.Mira!.length >= 2, "record select resumed");
  assert.match(JSON.stringify(requests.Mira![1]), /artifact_revision/);
});

test("human answer predicates match durable responses without recipient mail", (t) => {
  const { store, path } = fixture(t);
  const db = new DatabaseSync(path);
  db.exec(
    `INSERT INTO messages(id,sender_id,kind,body,is_request,responder_id,created_at) VALUES (1,'a','message','Approve?',1,NULL,'2026-01-01');`,
  );
  armSelect(store, "b", { any: [{ human_answer: { request: 1 } }] });
  assert.equal(resolveSelect(store, "b"), false);
  db.exec(
    `INSERT INTO messages(id,sender_id,kind,body,answers,created_at) VALUES (2,NULL,'message','Approved',1,'2026-01-01');`,
  );
  db.close();
  assert.equal(resolveSelect(store, "b"), true);
  assert.equal(store.selectHumanAnswer({ request: 1 })?.id, 2);
  assert.equal(store.selectHumanAnswer({ request: 1, after: 2 }), undefined);
  assert.throws(() => armSelect(store, "b", { any: [{ human_answer: { request: 2 } }] }), /No such request/);
});

test("a pass silently retires impossible waits, not unrelated alternatives", (t) => {
  const { store, path } = fixture(t);
  const db = new DatabaseSync(path);
  db.exec(
    `INSERT INTO messages(id,sender_id,kind,body,is_request,responder_id,created_at) VALUES (1,'a','message','Approve?',1,NULL,'2026-01-01');`,
  );
  db.close();
  const question = { any: [{ human_answer: { request: 1 } }, { message: { answers: 1 } }] };
  const other = { message: { from: "Kit" } };
  armSelect(store, "a", { all: [question, other], timeout_ms: 1000 });
  armSelect(store, "b", { any: [question, other] });
  assert.ok(store.dismissRequest(1));
  clearDismissedWaits(store);
  assert.equal(store.selectWait("a"), undefined);
  assert.equal(armSelect(store, "a", question), false, "a late wait yields rather than hanging");
  assert.ok(store.selectWait("b"));
  assert.equal(resolveSelect(store, "b"), false);
  assert.deepEqual(store.pendingSelectResumes(), []);
});
