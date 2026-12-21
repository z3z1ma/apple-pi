import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { clearDismissedWaits, resolveSelect } from "../src/select.ts";
import { openReader, openStore, recordSchemaVersions } from "../src/store.ts";

function legacy(t: TestContext, seed: (db: DatabaseSync) => void) {
  const dir = mkdtempSync(join(tmpdir(), "pi-human-request-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  openStore(path).close();
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA user_version=-1206185588;
      DROP TABLE legacy_request_decisions;
      DROP VIEW open_requests;
      CREATE VIEW open_requests AS SELECT * FROM messages WHERE is_request;
      INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('a','Ada','/old','2026-01-01'),('b','Bea','/old','2026-01-01');
      INSERT INTO tasks(id,title,dir,status,created_at) VALUES (1,'Test','/old','ready','2026-01-01');`);
    seed(db);
  } finally {
    db.close();
  }
  return path;
}

test("upgrade preserves questions exactly once, retargeting only human leaves and never filter payloads", (t) => {
  const state = { state: { task: 1, key: "x", value: { human_answer: { request: 10 } } } };
  const peer = { message: { answers: 12 } };
  const path = legacy(t, (db) => {
    db.exec(`INSERT INTO messages(id,kind,body,sender_id,task_id,created_at,is_request,responder_id,refs) VALUES
      (10,'message','Ship?', 'a',1,'2026-01-02',1,NULL,'["task:1"]'),
      (11,'message','Long question', 'a',NULL,'2026-01-02',1,NULL,NULL),
      (12,'message','Peer', 'a',1,'2026-01-02',1,'b',NULL),
      (13,'message','FYI', 'a',1,'2026-01-02',0,NULL,NULL);
      INSERT INTO message_people(message_id,responder_person_id) VALUES(10,'removed-user');`);
    db.prepare("UPDATE messages SET body=? WHERE id=11").run("X".repeat(13000));
    db.prepare("INSERT INTO select_waits VALUES ('a','all',?,NULL,'2026-01-03')").run(
      JSON.stringify([
        { human_answer: { request: 10, after: 9 } },
        { any: [{ message: { from: "human", answers: 10 } }, peer] },
        { any: [state, { timeout_ms: 1 }] },
      ]),
    );
  });
  openStore(path).close();
  const store = openStore(path);
  const reader = openReader(path);
  t.after(() => {
    reader.close();
    store.close();
  });
  assert.deepEqual(reader.query("PRAGMA user_version").rows, [[recordSchemaVersions.current]]);
  assert.deepEqual(reader.query("PRAGMA foreign_key_check").rows, []);
  assert.deepEqual(reader.query("SELECT id FROM open_requests").rows, [[12]]);
  assert.deepEqual(reader.query("SELECT * FROM legacy_request_decisions ORDER BY message_id").rows, [
    [10, 1],
    [11, 2],
  ]);
  const [first, second] = store.elicitations.pending();
  assert.equal(first?.requesterId, "a");
  assert.equal(first?.task, 1);
  assert.equal(first?.createdAt, "2026-01-02");
  assert.equal(first?.targetPerson?.id, "removed-user");
  assert.deepEqual(first?.spec, {
    title: "Ship?",
    refs: ["message:10", "task:1"],
    fields: [{ id: "answer", kind: "text", label: "Your answer" }],
  });
  assert.equal(second?.targetPerson, undefined);
  assert.match(second!.spec.description!, /Read the full request in message:11/);
  assert.equal(store.message(11)?.body.length, 13000);
  assert.equal(store.rooms.get(1).revisions.length, 1);
  const leaf = { elicitation: { id: 1 } };
  assert.deepEqual(JSON.parse(store.selectWait("a")!.events), [
    leaf,
    { any: [leaf, peer] },
    { any: [state, { timeout_ms: 1 }] },
  ]);
  assert.equal(resolveSelect(store, "a"), false);
  store.elicitations.answer(1, { answer: "Go" }, undefined, { id: "removed-user", name: "Alex" });
  assert.equal(resolveSelect(store, "a"), true);
});

test("upgrade carries terminal decisions only for active waits without replaying answers or reviving passes", (t) => {
  const path = legacy(t, (db) => {
    db.exec(`INSERT INTO messages(id,kind,body,sender_id,created_at,is_request,answers) VALUES
      (20,'message','Answered?', 'a','2026-01-02',1,NULL),
      (21,'message','Yes',NULL,'2026-01-03',0,20),
      (22,'message','Passed?', 'b','2026-01-02',1,NULL),
      (23,'message','Archived', 'b','2026-01-02',1,NULL);
      INSERT INTO message_people(message_id,person_id,person_name) VALUES(21,'alex','Alex');
      INSERT INTO request_dismissals VALUES(22,'2026-01-03'),(23,'2026-01-03');
      INSERT INTO request_passes VALUES(22,'bea','Bea');
      INSERT INTO select_waits VALUES('a','any','[{"human_answer":{"request":20}}]',NULL,'2026-01-02'),
        ('b','any','[{"message":{"answers":22}}]',NULL,'2026-01-02');`);
  });
  const store = openStore(path);
  t.after(() => store.close());
  assert.deepEqual(store.elicitations.pending(), []);
  assert.equal(store.elicitations.list().length, 2);
  assert.deepEqual(store.elicitations.get(1).answer, { answer: "Yes" });
  assert.equal(store.elicitations.get(1).resolvedBy?.id, "alex");
  assert.equal(store.elicitations.get(2).dismissed, true);
  assert.equal(store.elicitations.get(2).resolvedBy?.id, "bea");
  assert.deepEqual(store.pendingDeliveries("a"), []);
  clearDismissedWaits(store);
  assert.equal(resolveSelect(store, "a"), true);
  assert.ok(!store.selectWait("b"));
  assert.deepEqual(store.pendingDeliveries("b"), []);
});

test("retired senders stay archived; a live dependency gets cancellation, not a new question", (t) => {
  const path = legacy(t, (db) => {
    db.exec(`UPDATE trajectories SET retired_at='2026-01-04' WHERE id='b';
      INSERT INTO messages(id,kind,body,sender_id,created_at,is_request,answers) VALUES
      (20,'message','Already answered?', 'a','2026-01-02',1,NULL),
      (21,'message','Yes',NULL,'2026-01-03',0,20),
      (22,'message','Watched', 'b','2026-01-02',1,NULL),
      (23,'message','Archived', 'b','2026-01-02',1,NULL);
      INSERT INTO select_waits VALUES('a','any','[{"human_answer":{"request":20,"after":21}},{"message":{"answers":20}},{"all":[{"human_answer":{"request":22}},{"timeout_ms":1000}]}]',NULL,'2026-01-02');`);
  });
  const store = openStore(path);
  t.after(() => store.close());
  assert.deepEqual(store.elicitations.pending(), []);
  assert.equal(store.elicitations.list().length, 2);
  assert.equal(store.elicitations.get(2).status, "cancelled");
  assert.equal(store.elicitations.get(2).resolvedAt, "2026-01-04");
  assert.equal(resolveSelect(store, "a", Date.parse("2026-01-02")), false);
  assert.equal(resolveSelect(store, "a", Date.parse("2026-01-05")), true);
});
