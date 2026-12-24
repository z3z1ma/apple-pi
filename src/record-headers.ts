import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { DatabaseSync } from "node:sqlite";

// Optional, disposable projections. Never put these in the record or derived schema: opening an old
// workspace must not require parsing every entry and every saved stack. The records are
// append-only, but invalidate on repair too. Older writers can still append without the cache.
export function installRecordHeaders(db: DatabaseSync) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS entries_by_marker ON entries(trajectory_id,type,seq)
      WHERE type IN ('model_change','thinking_level_change','custom_message');
    CREATE TABLE IF NOT EXISTS entry_headers (
      trajectory_id TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL, at TEXT, type TEXT NOT NULL,
      role TEXT, source TEXT NOT NULL, stack_version_id INTEGER NOT NULL, tool TEXT, call_id TEXT,
      is_error INTEGER, calls TEXT, spawn_names TEXT, PRIMARY KEY(trajectory_id,seq)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS stack_headers (
      id INTEGER PRIMARY KEY, trajectory_id TEXT NOT NULL, base_seq INTEGER NOT NULL,
      message_count INTEGER NOT NULL, origin TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS stack_headers_by_agent ON stack_headers(trajectory_id);
    CREATE TRIGGER IF NOT EXISTS entry_headers_update AFTER UPDATE ON entries BEGIN
      DELETE FROM entry_headers WHERE trajectory_id=old.trajectory_id AND seq=old.seq;
    END;
    CREATE TRIGGER IF NOT EXISTS entry_headers_delete AFTER DELETE ON entries BEGIN
      DELETE FROM entry_headers WHERE trajectory_id=old.trajectory_id AND seq=old.seq;
    END;
    CREATE TRIGGER IF NOT EXISTS stack_headers_update AFTER UPDATE ON stack_versions BEGIN
      DELETE FROM stack_headers WHERE id=old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS stack_headers_delete AFTER DELETE ON stack_versions BEGIN
      DELETE FROM stack_headers WHERE id=old.id;
    END;
  `);
}

const entryColumns = `e.trajectory_id, e.seq, e.id, json_extract(e.entry, '$.timestamp') AS at,
  e.type, e.role, e.source, e.stack_version_id, json_extract(e.entry, '$.message.toolName') AS tool,
  json_extract(e.entry, '$.message.toolCallId') AS call_id, json_extract(e.entry, '$.message.isError') AS is_error,
  CASE WHEN e.role='assistant' THEN (SELECT group_concat(json_extract(b.value, '$.name'), ' ')
    FROM json_each(e.entry, '$.message.content') b WHERE json_extract(b.value, '$.type')='toolCall') END AS calls,
  CASE WHEN e.role='assistant' THEN (SELECT json_group_array(json_extract(b.value, '$.arguments.name'))
    FROM json_each(e.entry, '$.message.content') b WHERE json_extract(b.value, '$.type')='toolCall'
    AND json_extract(b.value, '$.name')='spawn') END AS spawn_names`;
const stackColumns = `v.id, v.trajectory_id, v.base_seq, json_array_length(v.messages) AS message_count,
  v.origin, v.note, v.created_at`;
const entryMissing = `NOT EXISTS (SELECT 1 FROM entry_headers h WHERE h.trajectory_id=e.trajectory_id AND h.seq=e.seq)`;
const stackMissing = `NOT EXISTS (SELECT 1 FROM stack_headers h WHERE h.id=v.id)`;

// A reader may be launched from an upgraded checkout while its parent still
// runs the previous host. Shadow absent caches on this connection only; the
// ordinary missing-row paths will read the authoritative payloads instead.
export function fallbackHeaders(db: DatabaseSync) {
  const present = db.prepare("SELECT 1 FROM sqlite_schema WHERE name=?");
  if (!present.get("entry_headers"))
    db.exec(`CREATE TEMP VIEW entry_headers AS SELECT ${entryColumns} FROM entries e WHERE 0`);
  if (!present.get("stack_headers"))
    db.exec(`CREATE TEMP VIEW stack_headers AS SELECT ${stackColumns} FROM stack_versions v WHERE 0`);
}

// Force the gap checks onto narrow indexes. SQLite defers the table seek until after
// NOT EXISTS, so even a partially populated cache reads JSON only for missing keys.
export const entryHeaders = `SELECT * FROM entry_headers UNION ALL
  SELECT ${entryColumns} FROM entries e INDEXED BY entries_by_role WHERE ${entryMissing}`;
export const stackHeaders = `SELECT * FROM stack_headers UNION ALL
  SELECT ${stackColumns} FROM stack_versions v INDEXED BY stacks_by_agent WHERE ${stackMissing}`;

function resultSummary(row: SessionEntry) {
  if (row.type !== "message" || row.message.role !== "toolResult") return [null, null, null] as const;
  const { toolName, toolCallId, isError } = row.message;
  return [toolName ?? null, toolCallId ?? null, isError == null ? null : Number(isError)] as const;
}

function callSummary(row: SessionEntry) {
  if (row.type !== "message" || row.message.role !== "assistant") return { names: null, spawns: null };
  const calls = row.message.content.filter((b) => b.type === "toolCall");
  return {
    names: calls.length ? calls.map((b) => b.name).join(" ") : null,
    spawns: JSON.stringify(calls.filter((b) => b.name === "spawn").map((b) => b.arguments?.name)),
  };
}

export function recordHeaders(db: DatabaseSync) {
  const insert = db.prepare(`INSERT INTO entry_headers VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  // Use the in-memory record on the write path, not a second read and parse of the payload.
  function entry(owner: string, seq: number, source: string, version: number, row: SessionEntry) {
    const message = row.type === "message" ? row.message : null;
    const { names, spawns } = callSummary(row);
    insert.run(
      owner,
      seq,
      row.id,
      row.timestamp,
      row.type,
      message?.role ?? null,
      source,
      version,
      ...resultSummary(row),
      names,
      spawns,
    );
  }
  const stack = db.prepare(`INSERT INTO stack_headers VALUES (?,?,?,?,?,?,?)`);
  return { entry, stack };
}

// Offline only. A batch visits a fixed number of record keys, even if all are cached.
// rowid is just a local traversal cursor, never a persisted identity (VACUUM can renumber it).
export function backfillRecordHeaders(db: DatabaseSync) {
  const stopped = db.prepare("SELECT 1 FROM hosts WHERE stopped_at IS NULL LIMIT 1");
  function fill(table: string, insert: string, size: number) {
    const end = db.prepare(
      `SELECT max(k) AS last FROM (SELECT rowid AS k FROM ${table} WHERE rowid>? ORDER BY rowid LIMIT ?)`,
    );
    const copy = db.prepare(insert);
    let cursor = 0;
    let added = 0;
    while (true) {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (stopped.get()) throw new Error("Stop the workspace cleanly before backfilling headers.");
        const last = end.get(cursor, size)!.last as number | null;
        if (last !== null) added += Number(copy.run(cursor, last).changes);
        db.exec("COMMIT");
        if (last === null) return added;
        cursor = last;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }
  }
  const entries = fill(
    "entries",
    `INSERT INTO entry_headers SELECT ${entryColumns} FROM entries e
    WHERE e.rowid>? AND e.rowid<=? AND ${entryMissing}`,
    128,
  );
  const stacks = fill(
    "stack_versions",
    `INSERT INTO stack_headers SELECT ${stackColumns} FROM stack_versions v
    WHERE v.id>? AND v.id<=? AND ${stackMissing}`,
    4,
  );
  return { entries, stacks };
}
