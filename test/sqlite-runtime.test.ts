import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, constants } from "node:sqlite";
import { test } from "node:test";
import { openReader, openStore } from "../src/store.ts";

test("the runtime reads live and closed WAL databases through read-only SQLite connections", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-sqlite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  const store = openStore(path);
  try {
    const reader = openReader(path);
    try {
      assert.deepEqual(reader.query("SELECT ? AS answer, ? AS answer", [42, null]), {
        columns: ["answer", "answer"],
        rows: [[42, null]],
      });
      assert.ok(reader.query("PRAGMA table_info(tasks)").rows.length > 0);
    } finally {
      reader.close();
    }
  } finally {
    store.close();
  }
  const reader = openReader(path);
  try {
    assert.deepEqual(reader.query("SELECT count(*) AS total FROM tasks"), { columns: ["total"], rows: [[0]] });
  } finally {
    reader.close();
  }
});

test("SQLite supports authorizer installation, denial and removal", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE items(value); INSERT INTO items VALUES (42)");
    db.setAuthorizer((action) => (action === constants.SQLITE_READ ? constants.SQLITE_DENY : constants.SQLITE_OK));
    assert.throws(() => db.prepare("SELECT value FROM items"), /authorized|prohibited|denied/);
    db.setAuthorizer(null);
    assert.equal(db.prepare("SELECT value FROM items").get()?.value, 42);
  } finally {
    db.close();
  }
});

test("the message attachment migration preserves an existing record", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-sqlite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  openStore(path).close();
  const db = new DatabaseSync(path);
  db.exec(
    "DROP VIEW budget_readings; DROP VIEW budget_members; DROP INDEX budget_children; DROP TABLE budgets; DROP TABLE ambient_contexts; UPDATE derived SET schema_id = 0; ALTER TABLE messages DROP COLUMN refs; ALTER TABLE script_calls DROP COLUMN result_json; PRAGMA user_version = -784036270; INSERT INTO messages (kind, body, created_at) VALUES ('message','old body','2026-01-01'); INSERT INTO script_calls(name, arguments, result, seq, created_at) VALUES ('link','{}','Recorded link:1.',-1,'2026-01-01')",
  );
  db.close();
  const store = openStore(path);
  try {
    assert.equal(store.message(1)?.body, "old body");
    assert.equal(store.message(1)?.refs, null);
    const reader = openReader(path);
    try {
      assert.deepEqual(reader.query("SELECT result, result_json FROM script_calls").rows, [["Recorded link:1.", null]]);
    } finally {
      reader.close();
    }
  } finally {
    store.close();
  }
});

test("the budget migration also opens workspaces with message attachments already installed", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-sqlite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  openStore(path).close();
  const db = new DatabaseSync(path);
  db.exec(
    "DROP VIEW budget_readings; DROP VIEW budget_members; DROP INDEX budget_children; DROP TABLE budgets; DROP TABLE ambient_contexts; UPDATE derived SET schema_id = 0; PRAGMA user_version = -726817921; INSERT INTO messages (kind,body,refs,created_at) VALUES ('message','attached','[\"task:1\"]','2026-01-01')",
  );
  db.close();
  const store = openStore(path);
  try {
    assert.equal(store.message(1)?.refs, '["task:1"]');
    assert.deepEqual(store.budgetReadings("absent"), []);
  } finally {
    store.close();
  }
});

test("the observations and deadlines migration preserves the existing workspace record", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-sqlite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  openStore(path).close();
  const db = new DatabaseSync(path);
  db.exec(`DROP VIEW deadlines; DROP TABLE deadline_events; DROP TABLE observations;
    PRAGMA user_version = -496260161;
    INSERT INTO messages(kind,body,created_at) VALUES ('message','existing record','2026-12-08');`);
  db.close();
  const store = openStore(path);
  try {
    assert.equal(store.message(1)?.body, "existing record");
    const reader = openReader(path);
    try {
      assert.deepEqual(reader.query("SELECT count(*) FROM observations").rows, [[0]]);
      assert.deepEqual(reader.query("SELECT count(*) FROM deadlines").rows, [[0]]);
    } finally {
      reader.close();
    }
  } finally {
    store.close();
  }
});
