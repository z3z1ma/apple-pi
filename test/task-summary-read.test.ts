import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openStore } from "../src/store.ts";

test("task snapshots follow external commits, moves and tombstones without revisiting unchanged rows", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "task-summary-"));
  const path = join(dir, "workspace.db");
  const store = openStore(path);
  const db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec(`INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('a','Ada','/','now');
    INSERT INTO tasks(id,title,dir,status,created_at,created_by) VALUES
      (1,'One','/','draft','now','a'), (3,'Three','/','ready','now',NULL), (4,'Four','/','ready','now',NULL);`);
  const read = store.taskSummaries;
  const first = read();
  assert.equal(first, read());
  db.exec(`BEGIN; INSERT INTO tasks(id,title,dir,status,created_at) VALUES (2,'Two','/','draft','now');
    INSERT INTO participation(task_id,trajectory_id,joined_at) VALUES (3,'a','now');
    INSERT INTO focus(trajectory_id,task_id,started_at,start_seq) VALUES ('a',3,'now',0);
    INSERT INTO deadline_events(task_id,deadline,created_at) VALUES (3,'later','now');`);
  assert.equal(read(), first);
  db.exec("COMMIT");
  const second = read();
  assert.deepEqual(
    second.map((r) => r.id),
    [1, 2, 3, 4],
  );
  assert.equal(second[0], first[0]);
  assert.equal(second[2]!.deadline, "later");
  assert.deepEqual(second[2]!.participants, [{ id: "a", name: "Ada", focused: 1 }]);
  db.exec("UPDATE trajectories SET name='ADA' WHERE id='a'");
  assert.equal(read()[0]!.creator, "ADA");
  assert.equal(read()[2]!.participants[0]?.name, "ADA");
  db.exec(`UPDATE participation SET task_id=2; UPDATE deadline_events SET task_id=2`);
  assert.deepEqual(read()[2]!.participants, []);
  assert.equal(read()[2]!.deadline, null);
  assert.equal(read()[1]!.deadline, "later");
  assert.equal(read()[1]!.participants[0]?.focused, 0);
  db.exec(`INSERT OR REPLACE INTO deadline_events(id,task_id,deadline,created_at) VALUES (1,3,'tomorrow','now')`);
  assert.equal(read()[1]!.deadline, null);
  assert.equal(read()[2]!.deadline, "tomorrow");
  db.exec("UPDATE focus SET task_id=2");
  assert.equal(read()[1]!.participants[0]?.focused, 1);
  db.exec(`DELETE FROM deadline_events; DELETE FROM focus; DELETE FROM participation; DELETE FROM tasks WHERE id=3`);
  assert.deepEqual(
    read().map((r) => r.id),
    [1, 2, 4],
  );
  assert.equal(read()[1]!.deadline, null);
  assert.deepEqual(read()[1]!.participants, []);
  assert.equal(read()[2], first[2]);
  assert.equal(second[2]!.participants[0]?.name, "Ada");
  assert.equal(db.prepare("SELECT count(*) AS n FROM task_summary_revisions").get()?.n, 4);
});

test("a task read inside a transaction sees provisional writes but does not retain a rolled-back cursor", (t) => {
  const store = openStore(":memory:");
  t.after(() => store.close());
  const before = store.taskSummaries();
  const create = (title: string) => store.addTask({ title, dir: "/", created_by: null, parent_id: null }, "/");
  assert.throws(
    () =>
      store.transaction(() => {
        create("not committed");
        assert.equal(store.taskSummaries()[0]?.title, "not committed");
        throw new Error("rollback");
      }),
    /rollback/,
  );
  assert.equal(store.taskSummaries(), before);
  create("committed");
  assert.equal(store.taskSummaries()[0]?.title, "committed");
});
