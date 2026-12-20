import type { DatabaseSync } from "node:sqlite";
import type { RunOutcome } from "./browser-contract.ts";

// Shared by instruments and Catch up. A normal prose reply suspends a process; that
// is not a verdict about the work. A silent select is not a deliverable, either.
export const workReturnsSchema = `
CREATE INDEX IF NOT EXISTS runs_by_end_entry ON coordination_runs(trajectory_id,end_seq);
CREATE INDEX IF NOT EXISTS runs_by_return ON coordination_runs(ended_at, id);
CREATE TABLE IF NOT EXISTS return_reads (
  person_id TEXT NOT NULL, run_id INTEGER NOT NULL REFERENCES run_completions(run_id),
  PRIMARY KEY(person_id,run_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS return_marks (
  person_id TEXT PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES run_completions(run_id), ended_at TEXT NOT NULL
);
CREATE VIEW IF NOT EXISTS work_returns AS
SELECT r.id AS run_id, r.trajectory_id, t.name AS agent, o.task_id, r.started_at, r.ended_at,
  c.outcome, coalesce(json_extract(c.metadata,'$.message'),c.detail,'') AS body,
  json_type(c.metadata,'$.message')='text' AS authored,
  coalesce(json_extract(c.metadata,'$.refs'),'[]') AS refs, c.result,
  e.id AS entry_id,
  (SELECT sum(u.cost) FROM entry_usage u WHERE u.trajectory_id=r.trajectory_id
    AND u.seq>r.start_seq AND u.seq<=r.end_seq) AS usd,
  (SELECT count(*) FROM command_run_owners x WHERE x.run_id=r.id) AS commands,
  (SELECT count(*) FROM command_run_owners x JOIN commands m ON m.id=x.command_id
    WHERE x.run_id=r.id AND m.mismatch=1) AS surprises
FROM coordination_runs r JOIN run_completions c ON c.run_id=r.id
JOIN trajectories t ON t.id=r.trajectory_id
LEFT JOIN run_task_owners o ON o.run_id=r.id
LEFT JOIN entries e ON e.trajectory_id=r.trajectory_id AND e.seq=r.end_seq AND e.seq>r.start_seq
WHERE r.ended_at IS NOT NULL AND (c.outcome!='suspended' OR c.detail IS NOT NULL OR c.result!='null'
  OR json_extract(c.metadata,'$.message') IS NOT NULL);
`;

type ReturnRow = {
  run_id: number;
  trajectory_id: string;
  agent: string;
  task_id: number | null;
  started_at: string;
  ended_at: string;
  outcome: RunOutcome;
  body: string;
  authored: number | null;
  entry_id: string | null;
  usd: number | null;
  commands: number;
  surprises: number;
};

// A thread's past audience says nothing about who started this run. Count a
// mixed wake once, and use the same provenance rule as the result's ask links.
const humanAsk = `m.kind='message' AND m.sender_id IS NULL AND NOT EXISTS
  (SELECT 1 FROM network_attribution WHERE message_id=m.id)`;
// A select splits one answer across runs. Only cross an explicit host resume
// paired with the immediately preceding armed wait, never ordinary peer wakes.
// A new human interruption establishes its own audience.
export const runOrigin = (run: "work_returns.run_id" | ":run") => `WITH RECURSIVE origin(id,trajectory_id,wake_ids) AS (
  SELECT id,trajectory_id,wake_ids FROM coordination_runs WHERE id=${run}
  UNION ALL
  SELECT prev.id,prev.trajectory_id,prev.wake_ids FROM origin cur
  JOIN coordination_runs prev ON prev.id=(SELECT max(id) FROM coordination_runs
    WHERE trajectory_id=cur.trajectory_id AND id<cur.id)
  JOIN run_completions c ON c.run_id=prev.id
  WHERE c.outcome='suspended' AND c.detail='Select armed.' AND json_type(c.metadata,'$.message') IS NULL
    AND EXISTS (SELECT 1 FROM json_each(cur.wake_ids) w JOIN messages m ON m.id=w.value
      WHERE m.kind='note' AND m.sender_id IS NULL AND m.body LIKE 'Select resumed: %')
    AND NOT EXISTS (SELECT 1 FROM json_each(cur.wake_ids) w JOIN messages m ON m.id=w.value WHERE ${humanAsk})
)`;
// Old anonymous asks belong to solo, never to a subsequently configured roster.
// Host lifecycle details (e.g. a select) are not replies. Keep actionable errors.
const catchUpFilter = `agent NOT GLOB 'Side-????????-????-????-????-????????????'
  AND (authored OR outcome='failure') AND trim(body,char(9,10,11,12,13,32))!=''
  AND EXISTS (${runOrigin("work_returns.run_id")} SELECT 1 FROM origin r, json_each(r.wake_ids) w JOIN messages m ON m.id=w.value
    LEFT JOIN message_people p ON p.message_id=m.id
    WHERE ${humanAsk} AND coalesce(p.person_id,'solo')=:person)`;
const unread = `(ended_at,run_id)>(:since,:id) AND NOT EXISTS
  (SELECT 1 FROM return_reads WHERE person_id=:person AND run_id=work_returns.run_id)`;

// Honor existing browser bookmarks without letting an older tab move a durable mark back.
function readingMark(db: DatabaseSync, at: number, id: number, person: string) {
  const since = new Date(at).toISOString();
  const mark = db
    .prepare(`SELECT ended_at,run_id FROM return_marks
    WHERE person_id=? AND (ended_at,run_id)>(?,?)`)
    .get(person, since, id);
  return mark ? { person, since: String(mark.ended_at), id: Number(mark.run_id) } : { person, since, id };
}

export function readReturns(db: DatabaseSync, runId: number, all: boolean, person = "solo") {
  const row = db
    .prepare(`SELECT ended_at FROM work_returns WHERE run_id=:runId AND ${catchUpFilter}`)
    .get({ runId, person });
  if (!row) return false;
  // A single monotonic watermark avoids scanning or inserting the entire history on the host thread.
  if (all)
    db.prepare(`INSERT INTO return_marks(person_id,run_id,ended_at) VALUES (?,?,?)
    ON CONFLICT(person_id) DO UPDATE SET run_id=excluded.run_id,ended_at=excluded.ended_at
    WHERE (excluded.ended_at,excluded.run_id)>(ended_at,run_id)`).run(person, runId, row.ended_at!);
  else db.prepare("INSERT OR IGNORE INTO return_reads(person_id,run_id) VALUES (?,?)").run(person, runId);
  return true;
}

// A transcript can contain inherited or folded entries. Only exact, visible
// assistant replies on this trajectory may acknowledge a notification.
export function readChatReplies(db: DatabaseSync, trajectory: string, entries: string[], person: string) {
  const result = db
    .prepare(`INSERT OR IGNORE INTO return_reads(person_id,run_id)
    SELECT :person,run_id FROM work_returns WHERE run_id IN (SELECT r.id FROM json_each(:entries) ids
      JOIN entries e ON e.trajectory_id=:trajectory AND e.id=ids.value AND e.role='assistant'
      JOIN coordination_runs r ON r.trajectory_id=e.trajectory_id AND r.end_seq=e.seq AND r.end_seq>r.start_seq)
    AND outcome='suspended' AND ${catchUpFilter}`)
    .run({ person, trajectory, entries: JSON.stringify(entries) });
  return { changed: result.changes > 0 };
}

export function catchUpSummary(db: DatabaseSync, at: number, id: number, person = "solo") {
  const row = db
    .prepare(`SELECT count(*) AS total,
    (SELECT run_id FROM work_returns WHERE ${catchUpFilter} ORDER BY ended_at DESC,run_id DESC LIMIT 1) AS latest
    FROM work_returns WHERE ${unread} AND ${catchUpFilter}`)
    .get(readingMark(db, at, id, person));
  return { count: Number(row!.total), latest: row!.latest as number | null };
}

// Seek by finish time rather than dispatch id: an old run may finish last.
// Keep bodies, refs and arbitrary structured results off the list response.
export function workReturns(db: DatabaseSync, before?: number, at = 0, id = 0, unreadOnly = false, person = "solo") {
  const cursor = before ? db.prepare("SELECT ended_at FROM coordination_runs WHERE id=?").get(before) : null;
  const rows = db
    .prepare(`SELECT run_id,trajectory_id,agent,task_id,started_at,ended_at,outcome,
    substr(body,1,480) AS body,authored,entry_id,usd,commands,surprises,
    ${unreadOnly ? "1" : unread} AS unread,
    authored AND instr(body,char(96,96,96)||'view')>0 AS presentation FROM work_returns
    WHERE ${cursor ? "(ended_at,run_id)<(?,?) AND" : ""} ${unreadOnly ? `${unread} AND` : ""} ${catchUpFilter}
    ORDER BY ended_at DESC,run_id DESC LIMIT 25`)
    .all(readingMark(db, at, id, person), ...(cursor ? [String(cursor.ended_at), before!] : [])) as (ReturnRow & {
    presentation: number | null;
    unread: 0 | 1;
  })[];
  return { rows: rows.slice(0, 24), more: rows.length > 24 };
}

// Only a matching assistant reply can own inline choices. A terminal tool's message
// may also contain a presentation, but its tool receipt is not a reply.
function replyEntry(db: DatabaseSync, row: ReturnRow) {
  if (!row.authored || row.outcome !== "suspended" || !row.body.includes("```")) return null;
  const reply = db
    .prepare(`SELECT e.id,e.entry FROM coordination_runs r JOIN entries e
    ON e.trajectory_id=r.trajectory_id AND e.seq>r.start_seq AND e.seq<=r.end_seq
    WHERE r.id=? AND e.role='assistant' ORDER BY e.seq DESC LIMIT 1`)
    .get(row.run_id);
  if (!reply) return null;
  const { content } = JSON.parse(String(reply.entry)).message as {
    content: string | { type: string; text?: string }[];
  };
  const text =
    typeof content === "string"
      ? content
      : content
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n");
  return text === row.body ? String(reply.id) : null;
}

export function workReturn(db: DatabaseSync, id: number, person = "solo") {
  const row = db.prepare("SELECT * FROM work_returns WHERE run_id=?").get(id) as
    | (ReturnRow & { refs: string; result: string })
    | undefined;
  if (!row) return null;
  const unexpected = db
    .prepare(`SELECT m.id,m.expect,m.state,m.exit_code,m.fork_entry_id FROM command_run_owners x
    JOIN commands m ON m.id=x.command_id WHERE x.run_id=? AND m.mismatch=1 ORDER BY m.id LIMIT 20`)
    .all(id) as {
    id: number;
    expect: string;
    state: string;
    exit_code: number | null;
    fork_entry_id: string | null;
  }[];
  // Wake candidates are not necessarily the only asks this run addressed. Link to the
  // same message projection as the conversation, never infer an origin from timing.
  const asks = db
    .prepare(`SELECT m.id,substr(m.body,1,200) AS body,p.person_name AS author
    FROM coordination_runs r, json_each(r.wake_ids) w JOIN messages m ON m.id=w.value
    LEFT JOIN message_people p ON p.message_id=m.id
    WHERE r.id=? AND ${humanAsk} LIMIT 5`)
    .all(id) as { id: number; body: string; author: string | null }[];
  const notification = !!db
    .prepare(`SELECT 1 FROM work_returns WHERE run_id=:id AND ${catchUpFilter}`)
    .get({ id, person });
  return {
    ...row,
    notification,
    replyEntry: replyEntry(db, row),
    asks,
    refs: JSON.parse(row.refs) as string[],
    unexpected,
  };
}
