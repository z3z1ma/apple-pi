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
        columns: ["answer", "answer"], rows: [[42, null]],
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
    db.setAuthorizer(action => action === constants.SQLITE_READ ? constants.SQLITE_DENY : constants.SQLITE_OK);
    assert.throws(() => db.prepare("SELECT value FROM items"), /authorized|prohibited|denied/);
    db.setAuthorizer(null);
    assert.equal(db.prepare("SELECT value FROM items").get()?.value, 42);
  } finally {
    db.close();
  }
});
