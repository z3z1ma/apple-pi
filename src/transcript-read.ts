import type { DatabaseSync } from "node:sqlite";
import type { StoredEntry } from "./browser-contract.ts";
import { runWakes } from "./turn.ts";

export type WindowAt = { after?: number; before?: number; around?: string; at?: number };

// An ancestor owns a disjoint sequence range ending at its fork cut. Sort these tiny
// descriptors, never the entry JSON. Each range is a seek on (trajectory_id, seq),
// including when a page crosses one or more nested forks with no entries of their own.
export function ranges(db: DatabaseSync, id: string) {
  return db
    .prepare(`SELECT ancestor_id, coalesce(through_seq, ?) AS last_seq FROM lineage
    WHERE trajectory_id = ? ORDER BY last_seq`)
    .all(Number.MAX_SAFE_INTEGER, id) as { ancestor_id: string; last_seq: number }[];
}

function* scan(
  db: DatabaseSync,
  id: string,
  after: number,
  through: number,
  reverse: boolean,
  count: number,
): Generator<StoredEntry> {
  if (count === 0 || after >= through) return;
  const lineage = ranges(db, id);
  const page = db.prepare(`SELECT seq, source, entry, stack_version_id FROM entries
    WHERE trajectory_id = ? AND seq > ? AND seq <= ? ORDER BY seq ${reverse ? "DESC" : "ASC"} LIMIT ?`);
  for (const { ancestor_id, last_seq } of reverse ? lineage.reverse() : lineage) {
    if (last_seq <= after) continue;
    for (const row of page.iterate(ancestor_id, after, Math.min(through, last_seq), count)) {
      yield {
        seq: Number(row.seq),
        source: row.source as StoredEntry["source"],
        entry: JSON.parse(String(row.entry)),
        stack_version_id: Number(row.stack_version_id),
      };
      if (--count === 0) return;
    }
  }
}

export function readEntries(db: DatabaseSync, id: string, after = -1, through = Number.MAX_SAFE_INTEGER) {
  return Array.from(scan(db, id, after, through, false, -1));
}

// Roster and reply history use the same projection. Only this trajectory's own
// assistant entries qualify, not text inherited from an ancestor at a fork.
export function replyQuery(db: DatabaseSync) {
  return db.prepare(`SELECT a.seq, a.id AS entry, json_extract(a.entry, '$.timestamp') AS at,
    (SELECT group_concat(json_extract(b.value, '$.text'), char(10, 10)) FROM json_each(a.entry, '$.message.content') b
      WHERE json_extract(b.value, '$.type') = 'text' AND trim(json_extract(b.value, '$.text'), char(32, 9, 10, 13)) != '') AS body
    FROM entries a INDEXED BY entries_by_role
    WHERE a.trajectory_id = ? AND a.role = 'assistant' AND a.seq > ? AND a.seq < ? AND body IS NOT NULL
    ORDER BY a.seq DESC LIMIT ?`);
}

export function readReplies(db: DatabaseSync, id: string, before = Number.MAX_SAFE_INTEGER) {
  const size = 20;
  const items = replyQuery(db).all(id, -1, before, size + 1) as {
    entry: string;
    at: string;
    body: string;
    seq: number;
  }[];
  // Older/imported entries can lack a recorded owner. Never guess from a
  // neighboring message or from the trajectory's current run.
  const owner = db.prepare(`SELECT cast(run_id AS TEXT) AS run FROM assistant_entry_run_owners
    WHERE trajectory_id=? AND seq=?`);
  const wakes = runWakes(db);
  return {
    items: items.slice(0, size).map((item) => ({
      ...item,
      ...wakes(id, (owner.get(id, item.seq)?.run as string | undefined) ?? null, item.seq),
    })),
    hasMore: items.length > size,
  };
}

// Use entries_by_role to find the start of the current tool batch without reading entry bodies.
export function lastAssistantSeq(db: DatabaseSync, id: string) {
  const last =
    db.prepare(`SELECT seq FROM entries INDEXED BY entries_by_role WHERE trajectory_id = ? AND role = 'assistant'
    AND seq <= ? ORDER BY seq DESC LIMIT 1`);
  for (const { ancestor_id, last_seq } of ranges(db, id).reverse()) {
    const row = last.get(ancestor_id, last_seq);
    if (row) return Number(row.seq);
  }
  return undefined;
}

function sequence(db: DatabaseSync, id: string, entry: string) {
  // Preserve the first occurrence in transcript order even for imported histories reusing IDs.
  return db
    .prepare("SELECT seq FROM transcript WHERE trajectory_id = ? AND entry_id = ? ORDER BY seq LIMIT 1")
    .get(id, entry)?.seq as number | undefined;
}

export function entryById(db: DatabaseSync, id: string, entry: string) {
  const seq = sequence(db, id, entry);
  return seq === undefined ? undefined : readEntries(db, id, seq - 1, seq)[0];
}

export function readWindow(db: DatabaseSync, id: string, at: WindowAt, count: number) {
  const target = at.around !== undefined ? sequence(db, id, at.around) : at.after !== undefined ? at.after + 1 : at.at;
  const end = target ?? at.before ?? Number.MAX_SAFE_INTEGER;
  const half = at.after !== undefined ? 0 : target === undefined ? count : Math.ceil(count / 2);
  const older = Array.from(scan(db, id, -1, end - 1, true, half)).reverse();
  if (target === undefined) return older;
  return older.concat(Array.from(scan(db, id, target - 1, Number.MAX_SAFE_INTEGER, false, count - older.length)));
}

// Pi replays system deltas independently of the editable provider stack. Stream only
// these and the latest batch's results, never intervening conversation or attachments.
export function* sessionRows(
  db: DatabaseSync,
  id: string,
  role: "system" | "toolResult",
  after: number,
  through = Number.MAX_SAFE_INTEGER,
) {
  const rows =
    db.prepare(`SELECT seq, entry FROM entries INDEXED BY entries_by_role WHERE trajectory_id = ? AND role = ?
    AND seq > ? AND seq <= ? ORDER BY seq`);
  for (const { ancestor_id, last_seq } of ranges(db, id)) {
    if (last_seq <= after) continue;
    for (const row of rows.iterate(ancestor_id, role, after, Math.min(last_seq, through)))
      yield { owner: ancestor_id, seq: Number(row.seq), entry: JSON.parse(String(row.entry)) as StoredEntry["entry"] };
  }
}

export function sessionMarker(
  db: DatabaseSync,
  id: string,
  type: "model_change" | "thinking_level_change" | "custom_message",
) {
  const last = db.prepare(`SELECT seq, entry FROM entries INDEXED BY entries_by_marker WHERE trajectory_id = ?
    AND type IN ('model_change','thinking_level_change','custom_message') AND type = ? AND seq <= ? ORDER BY seq DESC LIMIT 1`);
  for (const { ancestor_id, last_seq } of ranges(db, id).reverse()) {
    const row = last.get(ancestor_id, type, last_seq);
    if (row) return { seq: Number(row.seq), entry: JSON.parse(String(row.entry)) as StoredEntry["entry"] };
  }
  return undefined;
}

// Pi generates short entry ids. Its in-memory collision check must also cover
// ancestors through the cut and this trajectory's evicted entries.
export function sessionIdCheck(db: DatabaseSync, id: string) {
  const exists = db.prepare("SELECT 1 FROM transcript WHERE trajectory_id = ? AND entry_id = ? LIMIT 1");
  return (entry: string) => !!exists.get(id, entry);
}
