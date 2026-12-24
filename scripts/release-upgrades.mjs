// Publication invariant: every released writer on this branch must reach a usable
// current store directly, without losing records or requiring an intermediate install.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { openStore } from "../src/store.ts";

function inspect(path, read) {
  const db = new DatabaseSync(path);
  try {
    return read(db);
  } finally {
    db.close();
  }
}

// Compare SQLite's column descriptions, not SQL text. Older stores may retain
// retired tables, but all current tables must be usable just like a new install.
function columns(db) {
  const describe = db.prepare("SELECT * FROM pragma_table_xinfo(?) ORDER BY cid");
  return new Map(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map(({ name }) => [name, describe.all(name)]),
  );
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "--is-shallow-repository"), "false", "Upgrade verification requires release history");
const tags = git("tag", "--merged", "HEAD")
  .split("\n")
  .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
assert.ok(tags.includes("v0.4.1"), "Missing release tags");
mkdirSync("dist", { recursive: true });
const root = mkdtempSync("dist/upgrades-");
try {
  const fresh = join(root, "fresh.db");
  openStore(fresh).close();
  const required = inspect(fresh, columns);
  for (const tag of tags) {
    console.log(`Opening a workspace from ${tag}`);
    const dir = join(root, tag);
    mkdirSync(dir);
    const archive = join(root, "writer.tar");
    git("archive", "--output", archive, `refs/tags/${tag}`, "src", "package.json");
    execFileSync("tar", ["-xf", archive, "-C", dir]);
    const writer = await import(pathToFileURL(join(dir, "src/store.ts")).href);
    const path = join(dir, "workspace.db");
    writer.openStore(path).close();
    inspect(path, (db) =>
      db
        .prepare(
          "INSERT INTO hosts(id,hostname,pid,state_dir,started_at) VALUES (?, 'upgrade', 1, '.', datetime('now'))",
        )
        .run(tag),
    );
    openStore(path).close();
    openStore(path).close();
    inspect(path, (db) => {
      assert.equal(db.prepare("SELECT id FROM hosts WHERE id=?").get(tag)?.id, tag);
      assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      const upgraded = columns(db);
      for (const [name, fields] of required) assert.deepEqual(upgraded.get(name), fields, `${tag}: ${name}`);
    });
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
