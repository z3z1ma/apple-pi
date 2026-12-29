// A private, local inbox. Host mail is the transport; SQLite owns review state.
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { brief } from "./roles.mjs";

export const home = join(import.meta.dirname, "..");
const data = join(home, "activity-factory-data");
export const marker = join(import.meta.dirname, ".active");
export const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
export class Refusal extends Error {}
export function check(ok, message = "Activity data changed. Refresh and check the installation.") {
  if (!ok) throw new Refusal(message);
}
export function directory(path, create = false) {
  if (!stat(path) && create) mkdirSync(path, { mode: 0o700 });
  check(stat(path)?.isDirectory(), "Missing or linked Activity directory. Check the installation.");
}
export function regular(path) {
  const info = stat(path);
  if (info) check(info.isFile() && info.nlink === 1, "Linked or irregular Activity file. Check the installation.");
  return info;
}
export function bytes(path) {
  const info = regular(path);
  if (!info) return null;
  check(info.size < 16384);
  return readFileSync(path, "utf8");
}
export const uuid = (s) => typeof s === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s);
export function text(value, limit) {
  check(
    typeof value === "string" && value.trim() && value.length <= limit && !value.includes("\0"),
    `Enter 1–${limit} characters.`,
  );
  return value.trim();
}
export const iso = (time = Date.now()) => new Date(time).toISOString();

function database(name) {
  const path = join(data, name);
  for (const suffix of ["", "-journal", "-shm", "-wal"]) regular(path + suffix);
  const db = new DatabaseSync(path, { timeout: 5000 });
  db.exec("PRAGMA trusted_schema=OFF");
  return db;
}

// Keep the process lock separate: setup must durably save intermediate steps,
// including a partial pair of agent IDs, while excluding a concurrent pause.
export function open(create, exclusive) {
  if (!stat(data) && !create) return null;
  directory(data, create);
  const mutex = exclusive ? database("setup.sqlite") : null;
  mutex?.exec("BEGIN IMMEDIATE");
  const path = join(data, "ledger.sqlite");
  if (!regular(path) && !create) return null;
  const db = database("ledger.sqlite");
  db.mutex = mutex; // Keep the lock alive for the lifetime of this connection.
  if (create) {
    db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS installation(id INTEGER PRIMARY KEY CHECK(id=1), config TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS items(
      seq INTEGER PRIMARY KEY, source TEXT NOT NULL, event TEXT NOT NULL, revision TEXT NOT NULL,
      title TEXT NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL,
      batch TEXT, review TEXT, note TEXT, receipt INTEGER, question TEXT,
      UNIQUE(source,event,revision)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS unreviewed ON items(seq) WHERE review IS NULL;
    CREATE INDEX IF NOT EXISTS handoffs ON items(seq) WHERE review IN ('ask','consider') AND receipt IS NULL;
    CREATE INDEX IF NOT EXISTS by_batch ON items(batch) WHERE batch IS NOT NULL;
    `);
    if (!extended(db))
      db.exec("ALTER TABLE items ADD detail TEXT; ALTER TABLE items ADD url TEXT; ALTER TABLE items ADD outcome TEXT");
    db.exec("COMMIT");
  }
  return db;
}
function extended(db) {
  return !!db.prepare("SELECT 1 FROM pragma_table_info('items') WHERE name='outcome'").get();
}
export function atomic(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export function load(db) {
  const row = db?.prepare("SELECT config FROM installation WHERE id=1").get();
  if (!row) return null;
  const c = JSON.parse(row.config);
  check(
    uuid(c.team) &&
      uuid(c.version) &&
      uuid(c.grant) &&
      [c.triage, c.coordinator].every((id) => id === null || uuid(id)),
  );
  return c;
}
export function save(db, c) {
  db.prepare("INSERT OR REPLACE INTO installation VALUES(1,?)").run(JSON.stringify(c));
}
// Only human and agent writes signal the worker. Watching the database
// itself would retrigger the collector on its own cursor and receipt writes.
export function signal() {
  const tmp = join(data, randomUUID());
  writeFileSync(tmp, "", { flag: "wx" });
  renameSync(tmp, join(data, "change"));
}
export const approval = ({ team, grant, account, start }) => JSON.stringify({ team, grant, account, start });
export function active(c) {
  return c?.state === "active" && !("until" in c) && bytes(marker) === approval(c);
}
export function insert(db, source, { id, revision, title, kind, at, detail = null, url = null }) {
  db.prepare(`INSERT INTO items(source,event,revision,title,kind,at,detail,url) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(source,event,revision) DO NOTHING`).run(source, id, revision, title, kind, at, detail, url);
}

export function offer(db, c, size) {
  check(Number.isInteger(size) && size >= 1 && size <= 10);
  const waiting = db.prepare("SELECT batch FROM items WHERE review IS NULL ORDER BY seq LIMIT 1").get();
  if (!waiting || waiting.batch === c.notified) return;
  if (waiting.batch) return waiting.batch;
  const batch = randomUUID();
  db.prepare(`UPDATE items SET batch=? WHERE seq IN
    (SELECT seq FROM items WHERE batch IS NULL AND review IS NULL ORDER BY seq LIMIT ?)`).run(batch, size);
  return batch;
}
const follow = "review IN ('ask','consider')";
const unfinished = `${follow} AND question IS NULL AND outcome IS NULL`;
// A fresh identity for each outstanding handoff ensures retries still go to
// exactly one recipient. Completed questions keep their original receipts.
export function reassign(db) {
  const rows = db.prepare(`SELECT DISTINCT batch FROM items WHERE ${unfinished}`).all();
  const move = db.prepare(`UPDATE items SET receipt=NULL,batch=? WHERE batch=? AND ${unfinished}`);
  for (const { batch } of rows) move.run(randomUUID(), batch);
}
export function needsRecovery(db, c, pi) {
  // Stop may have landed after acceptance but before storing the receipt.
  // Repair that window before deciding whether Coordinator needs a wake.
  const missing = db.prepare(`SELECT DISTINCT batch FROM items WHERE ${follow} AND receipt IS NULL`).all();
  for (const { batch } of missing) {
    check(uuid(batch));
    const { rows } = pi("introspect", {
      query: `SELECT m.id FROM messages m JOIN deliveries d ON d.message_id=m.id WHERE m.sender_id IN (?,'workspace') AND m.send_id=? AND d.trajectory_id=?`,
      params: [c.triage, `activity:${batch}`, c.coordinator],
    });
    if (rows.length) delivered(db, batch, rows[0][0]);
  }
  return !!db.prepare(`SELECT 1 FROM items WHERE ${unfinished} AND receipt IS NOT NULL`).get();
}
export function route(db, c, send) {
  const next = db.prepare(`SELECT batch FROM items WHERE ${follow} AND receipt IS NULL ORDER BY seq LIMIT 1`).get();
  if (!next) return;
  const { batch } = next;
  check(uuid(batch));
  const result = send({
    to: [c.coordinator],
    wake: true,
    id: `activity:${batch}`,
    message: brief("coordinator", batch),
  });
  check(result.status === "accepted" && Number.isSafeInteger(result.id), "Coordinator delivery unconfirmed.");
  delivered(db, batch, result.id);
  return true;
}
function delivered(db, batch, receipt) {
  db.prepare(`UPDATE items SET receipt=? WHERE batch=? AND ${follow} AND receipt IS NULL`).run(receipt, batch);
}

function record(db, triage, rows, items) {
  check(Array.isArray(rows) && rows.length === items.length, "Record the entire batch.");
  rows.forEach((row, i) => {
    check(row.seq === items[i].seq, "Use the exact sequence numbers in order.");
    if (triage) {
      check(["ask", "consider", "pass"].includes(row.review));
      db.prepare("UPDATE items SET review=?,note=? WHERE seq=?").run(row.review, text(row.note, 300), row.seq);
    } else if ("outcome" in row) {
      check(!("question" in row));
      db.prepare("UPDATE items SET outcome=? WHERE seq=?").run(text(row.outcome, 500), row.seq);
    } else {
      db.prepare("UPDATE items SET question=? WHERE seq=?").run(text(row.question, 500), row.seq);
    }
  });
}
export function review(db, input, caller, pi) {
  // Reserve the question locally before calling elicit, which has no retry
  // key. An uncertain publication is visible, never retried automatically.
  const result = atomic(db, () => {
    const c = load(db);
    check(active(c) && [c.triage, c.coordinator].includes(caller), "No active Activity assignment.");
    const triage = caller === c.triage;
    const pending = triage ? "review IS NULL AND batch IS NOT NULL" : `${unfinished} AND receipt IS NOT NULL`;
    const batch = db.prepare(`SELECT batch FROM items WHERE ${pending} ORDER BY seq LIMIT 1`).get()?.batch;
    if (!batch) return { items: [] };
    const items = db
      .prepare(
        `SELECT seq,source,event,revision,title,kind,at,detail,url,review,note,receipt FROM items WHERE ${pending} AND batch=? ORDER BY seq`,
      )
      .all(batch);
    if (input.action === "next") return { items, batch, role: triage ? "triage" : "coordinator" };
    const rows = input.rows;
    check(input.action === "record" && input.batch === batch, "Re-read the pending batch.");
    record(db, triage, rows, items);
    if (triage || !rows.some((row) => row.question)) return { recorded: rows.length };
    return { recorded: rows.length, receipt: items[0].receipt, grant: c.grant };
  });
  if (!result.receipt) return result;
  const c = load(db);
  check(active(c) && c.grant === result.grant);
  const { ref } = pi("elicit", {
    title: "Activity · What should happen next?",
    description: "Answer Coordinator’s questions here. Your replies record decisions without starting work.",
    refs: [`message:${result.receipt}`],
    fields: input.rows
      .filter((row) => row.question)
      .map(({ seq, question }) => ({
        id: `item_${seq}`,
        kind: "text",
        label: `Activity #${seq}`,
        description: question,
        required: true,
      })),
  });
  return { recorded: result.recorded, ref };
}

// Never copy human answers into the inbox. Only the host can resolve a
// decision. The handoff message links the two even after a lost CLI reply.
export function inbox(db, pi, before, questions) {
  db.exec("CREATE TEMP TABLE IF NOT EXISTS decisions(receipt INTEGER PRIMARY KEY,decision INTEGER,answer TEXT)");
  if (db.prepare("SELECT 1 FROM items WHERE question IS NOT NULL LIMIT 1").get()) {
    const { rows } = pi("introspect", {
      query: `SELECT substr(json_extract(spec,'$.refs[0]'),9),id,status FROM elicitations e
        WHERE json_extract(spec,'$.refs[0]') GLOB 'message:[0-9]*' AND EXISTS (
          SELECT 1 FROM deliveries d WHERE d.message_id=substr(json_extract(e.spec,'$.refs[0]'),9)
          AND d.trajectory_id=e.requester_id) ORDER BY id`,
    });
    const add = db.prepare("INSERT OR IGNORE INTO decisions VALUES(?,?,?)");
    for (const [receipt, id, status] of rows)
      if (/^\d+$/.test(receipt)) add.run(Number(receipt), id, status === "pending" ? null : status);
  }
  const pending = "question IS NOT NULL AND answer IS NULL";
  const source = "FROM items LEFT JOIN decisions USING(receipt)";
  const modern = extended(db);
  const items = db
    .prepare(`SELECT seq,source,event,revision,title,kind,at,${modern ? "detail,url,outcome," : ""}review,note,receipt,question,IIF(question IS NULL,NULL,decision) decision,IIF(question IS NULL,NULL,answer) answer ${source}
    WHERE seq<? ${questions ? `AND ${pending}` : ""} ORDER BY seq DESC LIMIT 100`)
    .all(before);
  const {
    total,
    unanswered,
    unfinished: count,
  } = db
    .prepare(
      `SELECT count(*) total,count(*) FILTER (WHERE ${modern ? unfinished : `${follow} AND question IS NULL`}) unfinished,count(*) FILTER (WHERE ${pending}) unanswered ${source}`,
    )
    .get();
  return { items, total, unanswered, unfinished: count };
}
