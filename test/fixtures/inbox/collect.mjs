// An example collector an agent might write into a task directory.
// node collect.mjs <task dir> <source.jsonl>        polls the source; after each commit with fresh items prints one doorbell line
// node collect.mjs <task dir> <source.jsonl> drain  prints unhandled items as JSON and records them as seen
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [dir, source, mode] = process.argv.slice(2);
// The collector and a drain write concurrently; each waits for the other's transaction instead of failing.
const db = new DatabaseSync(join(dir, "inbox.db"), { timeout: 5000 });
db.exec(`PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS items (source_id TEXT, revision INTEGER, body TEXT, PRIMARY KEY (source_id, revision));
CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK (id = 1), line INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS dispositions (source_id TEXT, revision INTEGER, disposition TEXT, PRIMARY KEY (source_id, revision));
INSERT OR IGNORE INTO cursor VALUES (1, 0);`);

if (mode === "drain") {
  const items = db.prepare("SELECT source_id, revision, body FROM items i WHERE NOT EXISTS (SELECT 1 FROM dispositions d WHERE d.source_id = i.source_id AND d.revision = i.revision) ORDER BY source_id").all();
  for (const item of items) db.prepare("INSERT INTO dispositions VALUES (?, ?, 'seen')").run(item.source_id, item.revision);
  console.log(JSON.stringify(items));
} else {
  writeFileSync(join(dir, "collector.pid"), String(process.pid));
  for (;;) {
    const lines = existsSync(source) ? readFileSync(source, "utf8").split("\n").filter(Boolean) : [];
    db.exec("BEGIN IMMEDIATE");
    const { line } = db.prepare("SELECT line FROM cursor").get();
    let fresh = 0;
    for (const text of lines.slice(line)) {
      const event = JSON.parse(text);
      fresh += Number(db.prepare("INSERT OR IGNORE INTO items VALUES (?, ?, ?)").run(event.id, event.rev, event.body).changes);
    }
    db.prepare("UPDATE cursor SET line = ?").run(Math.max(line, lines.length));
    db.exec("COMMIT");
    appendFileSync(join(dir, "polls.log"), "poll\n");
    if (fresh && existsSync(join(dir, "crash-after-commit"))) {
      rmSync(join(dir, "crash-after-commit"));
      process.exit(1);
    }
    if (fresh) console.log(`inbox: ${fresh} new`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
