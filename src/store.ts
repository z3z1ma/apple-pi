import { createHash } from "node:crypto";
import { constants, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { constants as sqlite, DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Message } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Dependency } from "./checkpoint.ts";
import type { Reference } from "./references.ts";

type Source = "human" | "peer" | "tool" | "self" | "note" | "watcher";

export interface Trajectory {
  id: string;
  name: string;
  started_by: string | null;
  cwd: string;
  created_at: string;
  parent_id: string | null;
  parent_seq: number | null;
  restored_from: string | null;
  model: string | null;
  effort: string | null;
  state: "running" | "idle";
  held: 0 | 1;
  name_index: number | null;
  purpose: string | null;
  transcript_bytes: number;
}

export interface StackVersion {
  id: number;
  trajectory_id: string;
  base_seq: number;
  messages: Message[];
  origin: "start" | "fork" | "edit" | "rollback";
  note: string | null;
}

export interface StoredEntry {
  seq: number;
  source: Source;
  entry: SessionEntry;
  stack_version_id: number;
}

export type TaskStatus = "draft" | "ready" | "closed";

export interface Task {
  id: number;
  goal: string;
  dir: string;
  parent_id: number | null;
  status: TaskStatus;
  created_by: string | null;
  created_at: string;
}

type MessageKind = "message" | "notice" | "watcher" | "note" | "interruption";

interface MessageRow {
  id: number;
  send_id: string | null;
  sender_id: string | null;
  task_id: number | null;
  kind: MessageKind;
  body: string;
  is_request: boolean;
  responder_id: string | null;
  answers: number | null;
  command_id?: number | null;
  created_at: string;
}

export interface Audience {
  trajectory_id: string;
  reason: "to" | "responder" | "participant" | "closer";
  wake: boolean;
}

export interface TaskMessage {
  id: number;
  kind: MessageRow["kind"];
  body: string;
  answers: number | null;
  created_at: string;
  sender: string | null;
  responder: string | null;
  answered_by: number | null;
  audience: { name: string; reason: Audience["reason"]; delivered: 0 | 1 }[];
}

export interface Inference {
  id: number;
  leaf_entry_id: string | null;
  model: string;
  effort: string;
  readings: string;
  stop_reason: string | null;
  error: string | null;
  created_at: string;
}

export interface ScriptCall {
  id: number;
  name: string;
  arguments: string;
  result: string | null;
  is_error: 0 | 1 | null;
  seq: number;
  created_at: string;
}

export interface Delivery {
  id: number;
  kind: MessageKind;
  body: string;
  command_id: number | null;
  task_id: number | null;
  answers: number | null;
  sender: string | null;
  is_request: number;
  responder: string | null;
  wake: number;
}

const schema = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS hosts (
  id TEXT PRIMARY KEY,
  hostname TEXT NOT NULL,
  pid INTEGER NOT NULL,
  state_dir TEXT NOT NULL,
  started_at TEXT NOT NULL,
  stopped_at TEXT,
  -- deliberate: the host stopped itself; crash: a later host found it stopped without that;
  -- checkpoint: it was running when the checkpoint this database was restored from was taken.
  stop TEXT CHECK (stop IN ('deliberate', 'crash', 'checkpoint')),
  -- The host-wide Bash reservation budget while the host runs: load reserved by admitted work, the
  -- operator's total, and the number of launches waiting for admission.
  bash_reserved REAL NOT NULL DEFAULT 0,
  bash_total REAL,
  bash_queued INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trajectories (
  id TEXT PRIMARY KEY,
  -- Unique without regard to ASCII case; every lookup by name ignores case.
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  -- The position in the host's name sequence of a name the host gave; NULL for a name its starter chose.
  name_index INTEGER UNIQUE,
  -- Actor columns throughout hold a trajectory id; NULL is the human.
  started_by TEXT REFERENCES trajectories(id),
  cwd TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- A fork's parent and the seq of the parent's entry it was cut at.
  parent_id TEXT REFERENCES trajectories(id),
  parent_seq INTEGER,
  -- The checkpoint this workspace was restored from.
  restored_from TEXT REFERENCES checkpoints(id),
  -- The model (provider/id) and effort for its next inferences; null is the host's default.
  model TEXT,
  effort TEXT,
  -- running from the moment the host starts a turn until the run settles; a starting host sets every one idle.
  state TEXT NOT NULL DEFAULT 'idle' CHECK (state IN ('running', 'idle')),
  -- 1 from a human Stop until the human next writes to it: nothing starts a turn, and its token's calls are refused.
  held INTEGER NOT NULL DEFAULT 0,
  -- The first line of the first message from whoever started it, once one arrives.
  purpose TEXT,
  -- The size of transcript.jsonl as the host last wrote it.
  transcript_bytes INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS stack_versions (
  -- A stack version stands for the ordered stack through base_seq; the stack at a later entry of the
  -- trajectory is the version's messages followed by the messages of the entries after base_seq.
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  base_seq INTEGER NOT NULL,
  messages TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('start', 'fork', 'edit', 'rollback')),
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS checkpoints (
  id TEXT PRIMARY KEY,
  host_id TEXT NOT NULL REFERENCES hosts(id),
  dir TEXT NOT NULL,
  cwd TEXT NOT NULL,
  revision TEXT,
  -- 1: git status --porcelain listed changes in cwd at capture, which the checkpoint does not carry; NULL: not a Git work tree.
  dirty INTEGER,
  dependencies TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS entries (
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  seq INTEGER NOT NULL,
  id TEXT NOT NULL,
  parent_id TEXT,
  type TEXT NOT NULL,
  role TEXT,
  source TEXT NOT NULL,
  entry TEXT NOT NULL,
  stack_version_id INTEGER NOT NULL REFERENCES stack_versions(id),
  -- An assistant entry's usage cost in USD, as in entry.
  cost REAL,
  PRIMARY KEY (trajectory_id, seq),
  UNIQUE (trajectory_id, id)
);
CREATE TABLE IF NOT EXISTS inferences (
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  host_id TEXT NOT NULL REFERENCES hosts(id),
  -- The entry the inference continued from.
  leaf_entry_id TEXT,
  -- provider/id
  model TEXT NOT NULL,
  effort TEXT NOT NULL,
  -- The request is the stack version's messages, then the messages of the transcript's entries after its base_seq
  -- through through_seq, with the text of the host's readings block put first in the last message.
  stack_version_id INTEGER NOT NULL REFERENCES stack_versions(id),
  through_seq INTEGER NOT NULL,
  readings TEXT NOT NULL,
  -- The sha256 of the JSON of the messages dispatched, which a rebuilt request is checked against.
  request_sha256 TEXT NOT NULL,
  -- The host's estimate of the stack's size in tokens.
  context_tokens INTEGER NOT NULL,
  stop_reason TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  goal TEXT NOT NULL,
  dir TEXT NOT NULL,
  parent_id INTEGER REFERENCES tasks(id),
  status TEXT NOT NULL CHECK (status IN ('draft', 'ready', 'closed')),
  created_by TEXT REFERENCES trajectories(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS task_status (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  status TEXT NOT NULL CHECK (status IN ('draft', 'ready', 'closed')),
  outcome TEXT,
  -- NULL: the human.
  changed_by TEXT REFERENCES trajectories(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS participation (
  -- A trajectory's membership in a task from joined_at; left_at NULL means it is still a participant.
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  joined_at TEXT NOT NULL,
  left_at TEXT
);
CREATE TABLE IF NOT EXISTS focus (
  -- A span of a trajectory's current task, from the entry seq that started it to the one that ended it;
  -- ended_at NULL means it is the current focus.
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  started_at TEXT NOT NULL,
  start_seq INTEGER NOT NULL,
  ended_at TEXT,
  end_seq INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  send_id TEXT UNIQUE,
  -- A trajectory, or for kind message NULL: the human; for kind note and interruption NULL: the host.
  sender_id TEXT REFERENCES trajectories(id),
  task_id INTEGER REFERENCES tasks(id),
  -- message: sent with send; notice: a task membership or status change by the sender; watcher: one stdout
  -- line of the sender's line-steered command_id; note: a host fact, about command_id when set (its exit);
  -- interruption: a host fact that the trajectory's host stopped without a deliberate shutdown, or that the
  -- workspace was restored from a checkpoint.
  kind TEXT NOT NULL CHECK (kind IN ('message', 'notice', 'watcher', 'note', 'interruption')),
  body TEXT NOT NULL,
  -- 1: a request that needs a response from responder_id (NULL: the human).
  is_request INTEGER NOT NULL DEFAULT 0,
  responder_id TEXT REFERENCES trajectories(id),
  -- The request this message disposes of, which marks that request answered.
  answers INTEGER REFERENCES messages(id),
  command_id INTEGER REFERENCES commands(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS commands (
  -- Every Bash launch. The id is the command's handle; pgid is its process group once it runs. A mismatch
  -- between expect and the actual exit records the entry holding the result as fork_entry_id. A view's command
  -- has one row per view and source, call_id 'view:<view path>#<source>', holding its latest run and its args.
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  host_id TEXT NOT NULL REFERENCES hosts(id),
  call_id TEXT NOT NULL,
  command TEXT NOT NULL,
  -- A view command's positional parameters, as a JSON array.
  args TEXT,
  background INTEGER NOT NULL,
  steer_lines INTEGER NOT NULL,
  load REAL NOT NULL,
  expect TEXT CHECK (expect IN ('success', 'failure')),
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'exited', 'cancelled', 'timed_out', 'failed', 'interrupted')),
  pgid INTEGER,
  exit_code INTEGER,
  mismatch INTEGER,
  fork_entry_id TEXT,
  -- The fact of the human Stop that ended it.
  stop_message INTEGER REFERENCES messages(id),
  stdout_path TEXT NOT NULL,
  stderr_path TEXT NOT NULL,
  queued_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS deliveries (
  -- One message's arrival in one trajectory's history.
  message_id INTEGER NOT NULL REFERENCES messages(id),
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  -- to: named in to, or the subject of a host fact; responder: named by request; participant: a task
  -- participant reached by broadcast or notice; closer: the last closer of a closed task a request reached.
  reason TEXT NOT NULL CHECK (reason IN ('to', 'responder', 'participant', 'closer')),
  -- 1: an idle recipient is woken for it; 0: it waits for the recipient's next inference boundary.
  wake INTEGER NOT NULL,
  -- The entry that delivered it; NULL while it is pending.
  entry_id TEXT,
  PRIMARY KEY (message_id, trajectory_id)
);
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY,
  from_ref TEXT NOT NULL,
  relation TEXT NOT NULL,
  to_ref TEXT NOT NULL,
  note TEXT,
  -- NULL: the human.
  author_id TEXT REFERENCES trajectories(id),
  -- The author's latest entry, or the script call when a script recorded the link.
  source_entry_id TEXT,
  script_call_id INTEGER REFERENCES script_calls(id),
  created_at TEXT NOT NULL,
  -- Each end as it parses. kind: task, trajectory, entry, message, link, file, concept, human, or the scheme of a URL or
  -- provider ID. key: what follows "<kind>:" without @revision and #fragment, an entry's id for an entry, human for human.
  -- agent: the trajectory a trajectory or entry reference names, whatever name it holds later.
  from_kind TEXT NOT NULL,
  from_key TEXT NOT NULL,
  from_agent TEXT REFERENCES trajectories(id),
  from_revision TEXT,
  from_fragment TEXT,
  to_kind TEXT NOT NULL,
  to_key TEXT NOT NULL,
  to_agent TEXT REFERENCES trajectories(id),
  to_revision TEXT,
  to_fragment TEXT
);
CREATE INDEX IF NOT EXISTS links_from ON links (from_kind, from_key);
CREATE INDEX IF NOT EXISTS links_to ON links (to_kind, to_key);
CREATE INDEX IF NOT EXISTS links_from_agent ON links (from_agent) WHERE from_agent IS NOT NULL;
CREATE INDEX IF NOT EXISTS links_to_agent ON links (to_agent) WHERE to_agent IS NOT NULL;
CREATE TABLE IF NOT EXISTS script_calls (
  -- Operations called by a script a trajectory launched, attributed to that trajectory. No model saw them,
  -- so they are not transcript entries.
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  name TEXT NOT NULL,
  arguments TEXT NOT NULL,
  result TEXT,
  is_error INTEGER,
  -- The calling trajectory's latest entry seq when the call began; -1 before its first entry.
  seq INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
-- Host-owned PTYs. No terminal bytes are stored.
CREATE TABLE IF NOT EXISTS terminals (
  id TEXT PRIMARY KEY,
  host_id TEXT NOT NULL REFERENCES hosts(id),
  cwd TEXT NOT NULL,
  opened_by TEXT REFERENCES trajectories(id),
  -- 1 while someone controls the terminal: controller, or the human when controller is NULL.
  controlled INTEGER NOT NULL,
  controller TEXT REFERENCES trajectories(id),
  -- private: in a human's private step; ended: its shell exited, for the reason in its ended event's note.
  state TEXT NOT NULL CHECK (state IN ('live', 'private', 'ended')),
  exit_code INTEGER,
  created_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS entries_cost ON entries (trajectory_id, role, cost);
CREATE INDEX IF NOT EXISTS deliveries_by_trajectory ON deliveries (trajectory_id, entry_id);
CREATE INDEX IF NOT EXISTS deliveries_in_order ON deliveries (trajectory_id, message_id);
CREATE INDEX IF NOT EXISTS commands_by_state ON commands (state);
CREATE INDEX IF NOT EXISTS human_requests ON messages (id) WHERE is_request AND responder_id IS NULL;
CREATE INDEX IF NOT EXISTS inferences_by_trajectory ON inferences (trajectory_id);
CREATE INDEX IF NOT EXISTS messages_by_answers ON messages (answers);
CREATE INDEX IF NOT EXISTS participation_by_task ON participation (task_id);
CREATE INDEX IF NOT EXISTS focus_by_trajectory ON focus (trajectory_id);
CREATE TABLE IF NOT EXISTS terminal_events (
  id INTEGER PRIMARY KEY,
  terminal_id TEXT NOT NULL REFERENCES terminals(id),
  -- NULL: the human, or for an ended event the host.
  actor TEXT REFERENCES trajectories(id),
  event TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
-- Each trajectory's transcript: its own entries plus its ancestors' entries through each fork cut.
CREATE VIEW IF NOT EXISTS transcript AS
WITH RECURSIVE lineage(trajectory_id, ancestor_id, through_seq) AS (
  SELECT id, id, NULL FROM trajectories
  UNION ALL
  SELECT l.trajectory_id, t.parent_id, MIN(COALESCE(l.through_seq, t.parent_seq), t.parent_seq)
  FROM lineage l JOIN trajectories t ON t.id = l.ancestor_id WHERE t.parent_id IS NOT NULL
)
SELECT l.trajectory_id, e.trajectory_id AS owner_id, e.seq, e.id AS entry_id, e.parent_id, e.type, e.role, e.source, e.stack_version_id, e.entry
FROM lineage l JOIN entries e ON e.trajectory_id = l.ancestor_id AND (l.through_seq IS NULL OR e.seq <= l.through_seq);
CREATE VIEW IF NOT EXISTS tool_calls AS
SELECT c.trajectory_id, c.seq AS call_seq, c.entry_id AS call_entry_id, json_extract(b.value, '$.id') AS call_id,
  json_extract(b.value, '$.name') AS name, json_extract(b.value, '$.arguments') AS arguments,
  r.seq AS result_seq, json_extract(r.entry, '$.message.isError') AS is_error, json_extract(r.entry, '$.message.content') AS result
FROM transcript c JOIN json_each(c.entry, '$.message.content') b ON json_extract(b.value, '$.type') = 'toolCall'
LEFT JOIN transcript r ON r.trajectory_id = c.trajectory_id AND r.role = 'toolResult'
  AND json_extract(r.entry, '$.message.toolCallId') = json_extract(b.value, '$.id')
WHERE c.role = 'assistant';
CREATE VIEW IF NOT EXISTS stack_messages AS
SELECT v.id AS stack_version_id, v.trajectory_id, CAST(m.key AS INTEGER) AS position, json_extract(m.value, '$.role') AS role, m.value AS message
FROM stack_versions v JOIN json_each(v.messages) m;
-- What each inference sent, before its readings: the stack version's messages by position, then the transcript entries
-- whose messages follow them, by seq.
CREATE VIEW IF NOT EXISTS inference_messages AS
SELECT i.id AS inference_id, i.trajectory_id, CAST(m.key AS INTEGER) AS position, NULL AS seq, json_extract(m.value, '$.role') AS role, m.value AS message
FROM inferences i JOIN stack_versions v ON v.id = i.stack_version_id JOIN json_each(v.messages) m
UNION ALL
SELECT i.id, i.trajectory_id, NULL, t.seq, t.role, t.entry
FROM inferences i JOIN stack_versions v ON v.id = i.stack_version_id JOIN transcript t ON t.trajectory_id = i.trajectory_id AND t.seq > v.base_seq AND t.seq <= i.through_seq;
-- Each trajectory's own model usage and cost, summed over its assistant entries (not its ancestors').
CREATE VIEW IF NOT EXISTS usage AS
SELECT t.id AS trajectory_id, t.name, count(e.seq) AS responses,
  coalesce(sum(json_extract(e.entry, '$.message.usage.input')), 0) AS input_tokens,
  coalesce(sum(json_extract(e.entry, '$.message.usage.output')), 0) AS output_tokens,
  coalesce(sum(json_extract(e.entry, '$.message.usage.cacheRead')), 0) AS cache_read_tokens,
  coalesce(sum(json_extract(e.entry, '$.message.usage.cacheWrite')), 0) AS cache_write_tokens,
  coalesce(sum(json_extract(e.entry, '$.message.usage.cost.total')), 0) AS cost
FROM trajectories t LEFT JOIN entries e ON e.trajectory_id = t.id AND e.role = 'assistant'
GROUP BY t.id;
-- Each inference with its response's readings. The response is the trajectory's first assistant entry after the entry
-- the inference continued from, and not after the entry the next inference continued from; an inference that recorded
-- no response has none. seconds runs from dispatch to the response's entry.
CREATE VIEW IF NOT EXISTS inference_readings AS
WITH leaves AS (
  SELECT i.*, coalesce(l.seq, -1) AS leaf_seq FROM inferences i LEFT JOIN transcript l ON l.trajectory_id = i.trajectory_id AND l.entry_id = i.leaf_entry_id
), spans AS (SELECT *, lead(leaf_seq) OVER (PARTITION BY trajectory_id ORDER BY id) AS next_leaf_seq FROM leaves)
SELECT i.id AS inference_id, i.trajectory_id, t.name, i.model, i.effort, i.context_tokens, i.stop_reason, i.error, i.created_at, r.id AS response_entry_id,
  json_extract(r.entry, '$.message.usage.input') AS input_tokens,
  json_extract(r.entry, '$.message.usage.output') AS output_tokens,
  json_extract(r.entry, '$.message.usage.cacheRead') AS cache_read_tokens,
  json_extract(r.entry, '$.message.usage.cacheWrite') AS cache_write_tokens,
  json_extract(r.entry, '$.message.usage.cost.total') AS cost,
  round((julianday(json_extract(r.entry, '$.timestamp')) - julianday(i.created_at)) * 86400, 3) AS seconds
FROM spans i JOIN trajectories t ON t.id = i.trajectory_id
LEFT JOIN entries r ON r.trajectory_id = i.trajectory_id AND r.seq = (
  SELECT min(e.seq) FROM entries e WHERE e.trajectory_id = i.trajectory_id AND e.role = 'assistant' AND e.seq > i.leaf_seq AND (i.next_leaf_seq IS NULL OR e.seq <= i.next_leaf_seq));
`;

const now = () => new Date().toISOString();

function sourceOf(entry: SessionEntry): Source {
  if (entry.type === "custom_message") return entry.customType as Source;
  if (entry.type !== "message") return "note";
  switch (entry.message.role) {
    case "assistant":
      return "self";
    case "toolResult":
      return "tool";
    case "user":
      return "human";
    default:
      return "note";
  }
}

// A name as written to address a trajectory: surrounding whitespace and a leading @ are not part of it.
export const bareName = (name: string) => name.trim().replace(/^@/, "");

// How a wrong word relates to the words that exist: their count and the three nearest, by edit distance and then by
// shared prefix, without regard to case.
export function nearestOf(word: string, candidates: string[]) {
  const a = word.toLowerCase();
  const rank = (candidate: string) => {
    const b = candidate.toLowerCase();
    let row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    let prefix = 0;
    while (prefix < a.length && a[prefix] === b[prefix]) prefix++;
    return { candidate, distance: row[b.length], prefix };
  };
  const near = candidates
    .map(rank)
    .sort((x, y) => x.distance - y.distance || y.prefix - x.prefix || x.candidate.localeCompare(y.candidate))
    .slice(0, 3)
    .map((x) => x.candidate);
  return `nearest of ${candidates.length}: ${near.join(", ")}`;
}

// The items as words: all of them, or the first three and the count of the rest.
export function fewOf(items: string[]) {
  const named = items.length > 3 ? [...items.slice(0, 3), `${items.length - 3} more`] : items;
  return named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : (named[0] ?? "");
}

const schemaId = createHash("sha256").update(schema).digest().readInt32BE(0);

// A state directory this host cannot use, with a message for the operator.
export class Refusal extends Error {}

// Gives the schema to an empty database and refuses one that holds another schema, without changing it.
function openDatabase(path: string) {
  const db = new DatabaseSync(path);
  const empty = !db.prepare("SELECT 1 FROM sqlite_schema").get();
  if (!empty && db.prepare("PRAGMA user_version").get()!.user_version !== schemaId) {
    db.close();
    throw new Refusal(
      `${path} was written by a different build of Apple Pi. This build cannot open it. Move ${dirname(path)} away, or start with APPLE_PI_STATE_DIR set to another directory.`,
    );
  }
  db.exec(schema);
  if (empty) db.exec(`PRAGMA user_version = ${schemaId}`);
  return db;
}

export function openStore(path: string) {
  const db = openDatabase(path);

  // Work inside an open transaction joins it.
  function transaction<T>(work: () => T): T {
    if (db.isTransaction) return work();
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

  const trajectories = () => db.prepare("SELECT * FROM trajectories ORDER BY created_at").all() as unknown as Trajectory[];
  // The one lookup by name; the name column ignores case.
  const trajectory = (name: string) => db.prepare("SELECT * FROM trajectories WHERE name = ?").get(bareName(name)) as unknown as Trajectory | undefined;
  const idOf = (name: string) => trajectory(name)?.id ?? null;

  const actorId = (name: string) => (name === "human" ? null : trajectory(name)!.id);

  function stackVersion(id: number): StackVersion {
    const row = db.prepare("SELECT id, trajectory_id, base_seq, messages, origin, note FROM stack_versions WHERE id = ?").get(id) as any;
    return { ...row, messages: JSON.parse(row.messages) };
  }

  function addStackVersion(version: Omit<StackVersion, "id">) {
    return Number(
      db
        .prepare("INSERT INTO stack_versions (trajectory_id, base_seq, messages, origin, note, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(version.trajectory_id, version.base_seq, JSON.stringify(version.messages), version.origin, version.note, now()).lastInsertRowid,
    );
  }

  function addLink(link: { from: Reference; relation: string; to: Reference; note: string | null; author_id: string | null; source_entry_id: string | null; script_call_id: number | null }) {
    const { from, to } = link;
    return Number(
      db
        .prepare(
          `INSERT INTO links (from_ref, relation, to_ref, note, author_id, source_entry_id, script_call_id, created_at, from_kind, from_key, from_agent, from_revision, from_fragment, to_kind, to_key, to_agent, to_revision, to_fragment)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(from.ref, link.relation, to.ref, link.note, link.author_id, link.source_entry_id, link.script_call_id, now(), from.kind, from.key, from.agent, from.revision, from.fragment, to.kind, to.key, to.agent, to.revision, to.fragment)
        .lastInsertRowid,
    );
  }

  // Accepts one message with its audience and a link from it, by its sender, to each reference it cites. A send ID
  // that was already accepted returns the original message and records nothing.
  function acceptMessage(message: Omit<MessageRow, "id" | "created_at">, audience: Audience[], cites: Reference[] = []) {
    return transaction(() => {
      const existing = message.send_id
        ? (db.prepare("SELECT id FROM messages WHERE send_id = ?").get(message.send_id) as { id: number } | undefined)
        : undefined;
      if (existing) return { id: existing.id, accepted: false };
      const id = Number(
        db
          .prepare(
            "INSERT INTO messages (send_id, sender_id, task_id, kind, body, is_request, responder_id, answers, command_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .run(
            message.send_id,
            message.sender_id,
            message.task_id,
            message.kind,
            message.body,
            message.is_request ? 1 : 0,
            message.responder_id,
            message.answers,
            message.command_id ?? null,
            now(),
          )
          .lastInsertRowid,
      );
      const insert = db.prepare("INSERT OR IGNORE INTO deliveries (message_id, trajectory_id, reason, wake) VALUES (?, ?, ?, ?)");
      for (const { trajectory_id, reason, wake } of audience) insert.run(id, trajectory_id, reason, wake ? 1 : 0);
      if (message.kind === "message")
        for (const { trajectory_id } of audience)
          db.prepare("UPDATE trajectories SET purpose = ? WHERE id = ? AND purpose IS NULL AND started_by IS ?").run(message.body.trimStart().split("\n")[0], trajectory_id, message.sender_id);
      const from = { ref: `message:${id}`, kind: "message", key: String(id), agent: null, revision: null, fragment: null };
      for (const to of cites) addLink({ from, relation: "cites", to, note: null, author_id: message.sender_id, source_entry_id: null, script_call_id: null });
      // The human writing to a trajectory, or answering its request, ends its hold.
      if (message.kind === "message" && message.sender_id === null)
        for (const { trajectory_id, reason } of audience) if (reason !== "participant" && reason !== "closer") db.prepare("UPDATE trajectories SET held = 0 WHERE id = ?").run(trajectory_id);
      return { id, accepted: true };
    });
  }

  return {
    path,

    transaction,

    // Records the host unless a running host owns the database, in one step, and returns the earlier hosts that
    // never recorded their stop.
    claimHost(host: { id: string; hostname: string; pid: number; state_dir: string }, running: (pid: number) => boolean) {
      const claim = () => transaction(() => {
        const unstopped = db.prepare("SELECT id, pid FROM hosts WHERE stopped_at IS NULL").all() as { id: string; pid: number }[];
        const owner = unstopped.find((other) => running(other.pid));
        if (owner) throw new Refusal(`State directory ${host.state_dir} is owned by running host pid ${owner.pid}.`);
        const started_at = now();
        db.prepare("INSERT INTO hosts (id, hostname, pid, state_dir, started_at) VALUES (?, ?, ?, ?, ?)").run(host.id, host.hostname, host.pid, host.state_dir, started_at);
        return { identity: { ...host, started_at }, crashed: unstopped.map((other) => other.id) };
      });
      try {
        return claim();
      } catch (error) {
        // SQLITE_BUSY: another host holds the write lock while it claims the database.
        if ((error as { errcode?: number }).errcode === 5) throw new Refusal(`State directory ${host.state_dir} is being claimed by another host.`);
        throw error;
      }
    },

    markHostStopped: (id: string, stop: "deliberate" | "crash") => db.prepare("UPDATE hosts SET stopped_at = ?, stop = ? WHERE id = ?").run(now(), stop, id),

    host: (id: string) =>
      db.prepare("SELECT * FROM hosts WHERE id = ?").get(id) as { id: string; hostname: string; pid: number; state_dir: string; started_at: string; stopped_at: string; stop: string },

    trajectories,

    trajectory,

    trajectoryById: (id: string) => db.prepare("SELECT * FROM trajectories WHERE id = ?").get(id) as unknown as Trajectory | undefined,

    nextNameIndex: () => (db.prepare("SELECT coalesce(max(name_index), -1) + 1 AS next FROM trajectories").get() as { next: number }).next,

    requireTrajectory(name: string) {
      const found = trajectory(name);
      if (!found) throw new Error(`No trajectory named ${name}; ${nearestOf(bareName(name), trajectories().map((t) => t.name))}.`);
      return found;
    },

    // Creates the trajectory with its first stack version: empty for a fresh start, the cut's stack for a fork.
    addTrajectory(
      trajectory: Pick<Trajectory, "id" | "name" | "started_by" | "cwd"> & Partial<Pick<Trajectory, "parent_id" | "parent_seq" | "model" | "effort" | "held" | "name_index">>,
      stack: Pick<StackVersion, "base_seq" | "messages" | "origin" | "note">,
    ) {
      transaction(() => {
        db.prepare("INSERT INTO trajectories (id, name, started_by, cwd, created_at, parent_id, parent_seq, model, effort, held, name_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
          trajectory.id,
          trajectory.name,
          trajectory.started_by,
          trajectory.cwd,
          now(),
          trajectory.parent_id ?? null,
          trajectory.parent_seq ?? null,
          trajectory.model ?? null,
          trajectory.effort ?? null,
          trajectory.held ?? 0,
          trajectory.name_index ?? null,
        );
        addStackVersion({ trajectory_id: trajectory.id, ...stack });
      });
    },

    // The trajectory's transcript, including its ancestry through the fork cut.
    entries: (trajectoryId: string, afterSeq = -1, throughSeq = Number.MAX_SAFE_INTEGER) =>
      (
        db
          .prepare("SELECT seq, source, entry, stack_version_id FROM transcript WHERE trajectory_id = ? AND seq > ? AND seq <= ? ORDER BY seq")
          .all(trajectoryId, afterSeq, throughSeq) as { seq: number; source: Source; entry: string; stack_version_id: number }[]
      ).map((row): StoredEntry => ({ seq: row.seq, source: row.source, entry: JSON.parse(row.entry), stack_version_id: row.stack_version_id })),

    addStackVersion,

    stackVersion,

    latestStackVersion: (trajectoryId: string) =>
      stackVersion((db.prepare("SELECT max(id) AS id FROM stack_versions WHERE trajectory_id = ?").get(trajectoryId) as { id: number }).id),

    // The latest version that is not an unproven edit: a host-made version, or an edit the provider answered.
    knownGoodStackVersion: (trajectoryId: string) =>
      stackVersion(
        (
          db
            .prepare(
              `SELECT max(v.id) AS id FROM stack_versions v WHERE v.trajectory_id = ? AND (v.origin != 'edit' OR EXISTS
                 (SELECT 1 FROM inferences i WHERE i.stack_version_id = v.id AND i.stop_reason IN ('stop', 'toolUse', 'length')))`,
            )
            .get(trajectoryId) as { id: number }
        ).id,
      ),

    addEntry(trajectoryId: string, seq: number, entry: SessionEntry): StoredEntry {
      return transaction(() => {
        const source = sourceOf(entry);
        const role = entry.type === "message" ? entry.message.role : null;
        const version = db.prepare("SELECT max(id) AS id FROM stack_versions WHERE trajectory_id = ?").get(trajectoryId) as { id: number };
        db.prepare(
          "INSERT INTO entries (trajectory_id, seq, id, parent_id, type, role, source, entry, stack_version_id, cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).run(trajectoryId, seq, entry.id, entry.parentId, entry.type, role, source, JSON.stringify(entry), version.id, entry.type === "message" && entry.message.role === "assistant" ? (entry.message.usage?.cost?.total ?? null) : null);
        const messageId = entry.type === "custom_message" ? (entry.details as { messageId?: number } | undefined)?.messageId : undefined;
        if (messageId !== undefined)
          db.prepare("UPDATE deliveries SET entry_id = ? WHERE message_id = ? AND trajectory_id = ?").run(entry.id, messageId, trajectoryId);
        // The entry holding a command's result: the tool result of a foreground call, the exit note of a background one.
        const resultOf =
          entry.type === "message" && entry.message.role === "toolResult"
            ? db.prepare("SELECT id FROM commands WHERE trajectory_id = ? AND call_id = ? AND background = 0").get(trajectoryId, entry.message.toolCallId)
            : messageId !== undefined
              ? db.prepare("SELECT command_id AS id FROM messages WHERE id = ? AND kind = 'note'").get(messageId)
              : undefined;
        if (resultOf?.id != null)
          db.prepare("UPDATE commands SET fork_entry_id = ? WHERE id = ? AND mismatch = 1 AND fork_entry_id IS NULL").run(entry.id, resultOf.id as number);
        return { seq, source, entry, stack_version_id: version.id };
      });
    },

    addInference(inference: {
      trajectory_id: string;
      host_id: string;
      leaf_entry_id: string | null;
      model: string;
      effort: string;
      stack_version_id: number;
      through_seq: number;
      readings: string;
      request_sha256: string;
      context_tokens: number;
    }) {
      const result = db
        .prepare(
          "INSERT INTO inferences (trajectory_id, host_id, leaf_entry_id, model, effort, stack_version_id, through_seq, readings, request_sha256, context_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          inference.trajectory_id,
          inference.host_id,
          inference.leaf_entry_id,
          inference.model,
          inference.effort,
          inference.stack_version_id,
          inference.through_seq,
          inference.readings,
          inference.request_sha256,
          inference.context_tokens,
          now(),
        );
      return Number(result.lastInsertRowid);
    },

    setInferenceOutcome: (id: number, stopReason: string, error: string | null) =>
      db.prepare("UPDATE inferences SET stop_reason = ?, error = ? WHERE id = ?").run(stopReason, error, id),

    // Writes a consistent copy of the whole database to dir/workspace.db, including this checkpoint's own record.
    checkpoint(checkpoint: { id: string; host_id: string; dir: string; cwd: string; revision: string | null; dirty: boolean | null; dependencies: Dependency[] }) {
      db.prepare("INSERT INTO checkpoints (id, host_id, dir, cwd, revision, dirty, dependencies, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
        checkpoint.id,
        checkpoint.host_id,
        checkpoint.dir,
        checkpoint.cwd,
        checkpoint.revision,
        checkpoint.dirty === null ? null : Number(checkpoint.dirty),
        JSON.stringify(checkpoint.dependencies),
        now(),
      );
      db.prepare("VACUUM INTO ?").run(join(checkpoint.dir, "workspace.db"));
    },

    checkpointSource(id: string) {
      const row = db
        .prepare(
          "SELECT c.id, c.host_id, c.created_at, c.cwd, c.revision, c.dirty, c.dependencies, h.hostname, h.state_dir FROM checkpoints c JOIN hosts h ON h.id = c.host_id WHERE c.id = ?",
        )
        .get(id) as any;
      return { ...row, dependencies: JSON.parse(row.dependencies) } as {
        id: string;
        host_id: string;
        created_at: string;
        cwd: string;
        revision: string | null;
        dirty: 0 | 1 | null;
        dependencies: Dependency[];
        hostname: string;
        state_dir: string;
      };
    },

    // Inferences of the trajectory dispatched on that host whose response was never recorded.
    openInferences: (trajectoryId: string, hostId: string) =>
      db.prepare("SELECT id, created_at FROM inferences WHERE trajectory_id = ? AND host_id = ? AND stop_reason IS NULL ORDER BY id").all(trajectoryId, hostId) as {
        id: number;
        created_at: string;
      }[],

    // Background commands of the trajectory on that host that never ended.
    openBackgroundCommands: (trajectoryId: string, hostId: string) =>
      db
        .prepare("SELECT id, command, steer_lines, state FROM commands WHERE trajectory_id = ? AND host_id = ? AND background = 1 AND state IN ('queued', 'running') ORDER BY id")
        .all(trajectoryId, hostId) as { id: number; command: string; steer_lines: number; state: "queued" | "running" }[],

    acceptMessage,

    // Records a host fact for one trajectory, or as one message for several; wake starts an idle trajectory for it.
    addFact: (trajectoryIds: string | string[], body: string, { kind = "note", wake = false, command = null }: { kind?: "note" | "interruption"; wake?: boolean; command?: number | null } = {}) =>
      acceptMessage(
        { send_id: null, sender_id: null, task_id: null, kind, body, is_request: false, responder_id: null, answers: null, command_id: command },
        [trajectoryIds].flat().map((trajectory_id) => ({ trajectory_id, reason: "to" as const, wake })),
      ),

    message: (id: number) => db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as unknown as MessageRow | undefined,

    pendingDeliveries: (trajectoryId: string) =>
      db
        .prepare(
          `SELECT m.id, m.kind, m.body, m.command_id, m.task_id, m.answers, s.name AS sender, m.is_request, r.name AS responder, d.wake
           FROM deliveries d JOIN messages m ON m.id = d.message_id
           LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
           WHERE d.trajectory_id = ? AND d.entry_id IS NULL ORDER BY m.id`,
        )
        .all(trajectoryId) as unknown as Delivery[],

    taskMessages: (taskId: number) =>
      db
        .prepare(
          `SELECT m.id, m.kind, m.body, m.answers, m.created_at, s.name AS sender, IIF(m.is_request, coalesce(r.name, 'human'), NULL) AS responder,
             (SELECT min(a.id) FROM messages a WHERE a.answers = m.id) AS answered_by,
             (SELECT json_group_array(json_object('name', t.name, 'reason', d.reason, 'delivered', d.entry_id IS NOT NULL))
              FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id WHERE d.message_id = m.id) AS audience
           FROM messages m LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
           WHERE m.task_id = ? ORDER BY m.id`,
        )
        .all(taskId)
        .map((row) => ({ ...row, audience: JSON.parse(row.audience as string) })) as unknown as TaskMessage[],

    addTask(task: { goal: string; dir: string | null; parent_id: number | null; created_by: string | null }, defaultRoot: string) {
      return transaction(() => {
        const id = Number(
          db
            .prepare("INSERT INTO tasks (goal, dir, parent_id, status, created_by, created_at) VALUES (?, '', ?, 'draft', ?, ?)")
            .run(task.goal, task.parent_id, task.created_by, now()).lastInsertRowid,
        );
        const dir = task.dir ?? join(defaultRoot, String(id));
        db.prepare("UPDATE tasks SET dir = ? WHERE id = ?").run(dir, id);
        return { id, dir };
      });
    },

    task(id: number) {
      const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as unknown as Task | undefined;
      if (!task) throw new Error(`No task ${id}.`);
      return task;
    },

    tasks: () => db.prepare("SELECT * FROM tasks ORDER BY id").all() as unknown as Task[],

    participants: (taskId: number) =>
      db
        .prepare(
          `SELECT t.id, t.name, EXISTS (SELECT 1 FROM focus f WHERE f.trajectory_id = t.id AND f.task_id = p.task_id AND f.ended_at IS NULL) AS focused
           FROM participation p JOIN trajectories t ON t.id = p.trajectory_id
           WHERE p.task_id = ? AND p.left_at IS NULL ORDER BY p.id`,
        )
        .all(taskId) as { id: string; name: string; focused: number }[],

    // Joins a task and focuses it. With pickup, the task must be ready and have no participants;
    // otherwise nothing changes and null is returned.
    joinTask(taskId: number, trajectoryId: string, seq: number, pickup: boolean) {
      return transaction(() => {
        const occupied = db.prepare("SELECT 1 FROM participation WHERE task_id = ? AND left_at IS NULL").get(taskId);
        const ready = db.prepare("SELECT 1 FROM tasks WHERE id = ? AND status = 'ready'").get(taskId);
        if (pickup && (occupied || !ready)) return null;
        const at = now();
        const member = db.prepare("SELECT 1 FROM participation WHERE task_id = ? AND trajectory_id = ? AND left_at IS NULL").get(taskId, trajectoryId);
        if (!member) db.prepare("INSERT INTO participation (task_id, trajectory_id, joined_at) VALUES (?, ?, ?)").run(taskId, trajectoryId, at);
        const focus = db.prepare("SELECT id, task_id FROM focus WHERE trajectory_id = ? AND ended_at IS NULL").get(trajectoryId) as
          | { id: number; task_id: number }
          | undefined;
        if (focus?.task_id !== taskId) {
          if (focus) db.prepare("UPDATE focus SET ended_at = ?, end_seq = ? WHERE id = ?").run(at, seq, focus.id);
          db.prepare("INSERT INTO focus (trajectory_id, task_id, started_at, start_seq) VALUES (?, ?, ?, ?)").run(trajectoryId, taskId, at, seq);
        }
        return { joined: !member };
      });
    },

    leaveTask(taskId: number, trajectoryId: string, seq: number) {
      return transaction(() => {
        const at = now();
        const left = db.prepare("UPDATE participation SET left_at = ? WHERE task_id = ? AND trajectory_id = ? AND left_at IS NULL").run(at, taskId, trajectoryId);
        db.prepare("UPDATE focus SET ended_at = ?, end_seq = ? WHERE trajectory_id = ? AND task_id = ? AND ended_at IS NULL").run(at, seq, trajectoryId, taskId);
        return left.changes > 0;
      });
    },

    // Returns the IDs of the task's requests that have no disposition.
    setTaskStatus(taskId: number, status: TaskStatus, outcome: string | null, changedBy: string | null) {
      return transaction(() => {
        db.prepare("UPDATE tasks SET status = ? WHERE id = ?").run(status, taskId);
        db.prepare("INSERT INTO task_status (task_id, status, outcome, changed_by, created_at) VALUES (?, ?, ?, ?, ?)").run(
          taskId,
          status,
          outcome,
          changedBy,
          now(),
        );
        return (
          db
            .prepare(
              `SELECT m.id, coalesce(r.name, 'human') AS responder FROM messages m LEFT JOIN trajectories r ON r.id = m.responder_id
               WHERE m.task_id = ? AND m.is_request AND NOT EXISTS (SELECT 1 FROM messages d WHERE d.answers = m.id) ORDER BY m.id`,
            )
            .all(taskId) as { id: number; responder: string }[]
        );
      });
    },

    latestStatus: (taskId: number) =>
      (db
        .prepare("SELECT s.status, s.outcome, s.created_at, t.name AS changed_by FROM task_status s LEFT JOIN trajectories t ON t.id = s.changed_by WHERE s.task_id = ? ORDER BY s.id DESC LIMIT 1")
        .get(taskId) as { status: TaskStatus; outcome: string | null; created_at: string; changed_by: string | null } | undefined) ?? null,

    lastCloser: (taskId: number) =>
      (
        db.prepare("SELECT changed_by FROM task_status WHERE task_id = ? AND status = 'closed' ORDER BY id DESC LIMIT 1").get(taskId) as
          | { changed_by: string | null }
          | undefined
      )?.changed_by ?? null,

    addLink,

    // The human's choices on any revision of a view, oldest first.
    choices: (path: string) =>
      db
        .prepare(
          `SELECT id, to_revision AS revision, to_fragment AS fragment, note, created_at FROM links
           WHERE to_kind = 'file' AND to_key = ? AND relation = 'chose' AND from_kind = 'human' AND author_id IS NULL ORDER BY id`,
        )
        .all(path) as { id: number; revision: string | null; fragment: string | null; note: string | null; created_at: string }[],

    addScriptCall: (trajectoryId: string, name: string, args: unknown, seq: number) =>
      Number(
        db
          .prepare("INSERT INTO script_calls (trajectory_id, name, arguments, seq, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(trajectoryId, name, JSON.stringify(args), seq, now()).lastInsertRowid,
      ),

    scriptCalls: (trajectory: string) =>
      db
        .prepare(
          `SELECT c.id, c.name, c.arguments, c.result, c.is_error, c.seq, c.created_at
           FROM script_calls c WHERE c.trajectory_id = ? ORDER BY c.id`,
        )
        .all(idOf(trajectory)) as unknown as ScriptCall[],

    inferences: (trajectory: string) =>
      db
        .prepare(
          `SELECT i.id, i.leaf_entry_id, i.model, i.effort, i.readings, i.stop_reason, i.error, i.created_at
           FROM inferences i WHERE i.trajectory_id = ? ORDER BY i.id`,
        )
        .all(idOf(trajectory)) as unknown as Inference[],

    // A trajectory's Bash launches with what the host recorded about each.
    commands: (trajectory: string) =>
      db
        .prepare(
          `SELECT c.id, c.call_id, c.command, c.background, c.steer_lines, c.load, c.expect, c.state, c.exit_code, c.mismatch, c.fork_entry_id, c.queued_at, c.started_at, c.ended_at
           FROM commands c WHERE c.trajectory_id = ? ORDER BY c.id`,
        )
        .all(idOf(trajectory)) as {
        id: number;
        call_id: string;
        command: string;
        background: number;
        steer_lines: number;
        load: number;
        expect: "success" | "failure" | null;
        state: string;
        exit_code: number | null;
        mismatch: number | null;
        fork_entry_id: string | null;
        queued_at: string;
        started_at: string | null;
        ended_at: string | null;
      }[],

    // What an inference's request is rebuilt from.
    inferenceRequest: (id: number) =>
      db.prepare("SELECT trajectory_id, stack_version_id, through_seq, readings, request_sha256 FROM inferences WHERE id = ?").get(id) as
        | { trajectory_id: string; stack_version_id: number; through_seq: number; readings: string; request_sha256: string }
        | undefined,

    setTranscriptBytes: (id: string, bytes: number) => db.prepare("UPDATE trajectories SET transcript_bytes = ? WHERE id = ?").run(bytes, id),

    transcriptBytes: (id: string) => (db.prepare("SELECT transcript_bytes FROM trajectories WHERE id = ?").get(id) as { transcript_bytes: number }).transcript_bytes,

    endScriptCall: (id: number, result: string, isError: boolean) =>
      db.prepare("UPDATE script_calls SET result = ?, is_error = ? WHERE id = ?").run(result, isError ? 1 : 0, id),

    // Messages and links whose text contains a reference, with their authors.
    mentions: (text: string) => ({
      messages: db
        .prepare(
          `SELECT m.id, m.task_id, m.kind, m.body, m.created_at, s.name AS author, IIF(m.is_request, coalesce(r.name, 'human'), NULL) AS responder,
             (SELECT min(a.id) FROM messages a WHERE a.answers = m.id) AS answered_by
           FROM messages m LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
           WHERE instr(m.body, ?) > 0 ORDER BY m.id`,
        )
        .all(text) as {
        id: number;
        task_id: number | null;
        kind: MessageRow["kind"];
        body: string;
        created_at: string;
        author: string | null;
        responder: string | null;
        answered_by: number | null;
      }[],
      links: db
        .prepare(
          `SELECT l.id, l.from_ref, l.from_kind, l.relation, l.to_ref, l.note, l.source_entry_id, l.created_at, a.name AS author FROM links l
           LEFT JOIN trajectories a ON a.id = l.author_id
           WHERE instr(l.from_ref, ?1) > 0 OR instr(l.to_ref, ?1) > 0 OR instr(coalesce(l.note, ''), ?1) > 0 ORDER BY l.id`,
        )
        .all(text) as {
        id: number;
        from_ref: string;
        from_kind: string;
        relation: string;
        to_ref: string;
        note: string | null;
        source_entry_id: string | null;
        created_at: string;
        author: string | null;
      }[],
    }),

    // The trajectory that recorded an entry, and the entry's position in it, from [entry:]<trajectory>/<id>.
    entryOwner(reference: string) {
      const [, trajectory, id] = /^(?:entry:)?(.+)\/([^/]+)$/.exec(reference) ?? [];
      return db
        .prepare("SELECT t.name AS trajectory, e.seq FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.id = ? AND e.id = ?")
        .get(trajectory === undefined ? null : idOf(trajectory), id?.trim() ?? null) as { trajectory: string; seq: number } | undefined;
    },

    // Each trajectory with the facts the interface shows about it, in one statement. The purpose is the first message
    // from whoever started it; the latest text is that of its own latest assistant entry that has any.
    trajectorySummaries: () =>
      (
        db
          .prepare(
            `WITH latest AS (
               SELECT t.*, (SELECT max(i.id) FROM inferences i WHERE i.trajectory_id = t.id) AS inference_id,
                 (SELECT max(e.seq) FROM entries e WHERE e.trajectory_id = t.id) AS last_seq
               FROM trajectories t)
             SELECT l.id, l.name, l.parent_seq, l.created_at, l.state, l.model, l.effort, l.held, l.purpose, s.name AS started_by, p.name AS parent, l.last_seq,
               json_extract(e.entry, '$.timestamp') AS last_entry_at,
               IIF(i.id IS NULL, NULL, json_object('id', i.id, 'leaf_entry_id', i.leaf_entry_id, 'model', i.model, 'effort', i.effort, 'readings', i.readings,
                 'stop_reason', i.stop_reason, 'error', i.error, 'created_at', i.created_at)) AS inference,
               (SELECT x.text FROM (
                  SELECT (SELECT group_concat(json_extract(b.value, '$.text'), char(10, 10)) FROM json_each(a.entry, '$.message.content') b
                          WHERE json_extract(b.value, '$.type') = 'text' AND trim(json_extract(b.value, '$.text'), char(32, 9, 10, 13)) != '') AS text
                  FROM entries a WHERE a.trajectory_id = l.id AND a.role = 'assistant' ORDER BY a.seq DESC) x
                WHERE x.text IS NOT NULL LIMIT 1) AS last_text,
               (SELECT count(*) FROM deliveries d WHERE d.trajectory_id = l.id AND d.entry_id IS NULL AND d.wake) AS pending,
               (SELECT coalesce(sum(a.cost), 0) FROM entries a WHERE a.trajectory_id = l.id AND a.role = 'assistant') AS cost,
               -- Read only where the latest inference did not end its run, the one case the human's last Stop decides.
               IIF(i.id IS NOT NULL AND (i.stop_reason IS NULL OR i.stop_reason IN ('toolUse', 'aborted')), (SELECT m.created_at FROM deliveries d JOIN messages m ON m.id = d.message_id
                WHERE d.trajectory_id = l.id AND m.kind = 'note' AND m.sender_id IS NULL AND m.body LIKE 'The human stopped %' ORDER BY d.message_id DESC LIMIT 1), NULL) AS human_stop_at,
               EXISTS (SELECT 1 FROM deliveries d JOIN messages m ON m.id = d.message_id WHERE d.trajectory_id = l.id AND d.entry_id IS NULL AND m.kind = 'interruption') AS pending_interruption
             FROM latest l LEFT JOIN trajectories s ON s.id = l.started_by LEFT JOIN trajectories p ON p.id = l.parent_id
             LEFT JOIN inferences i ON i.id = l.inference_id LEFT JOIN entries e ON e.trajectory_id = l.id AND e.seq = l.last_seq
             ORDER BY l.created_at`,
          )
          .all() as any[]
      ).map((row) => ({ ...row, inference: row.inference === null ? null : (JSON.parse(row.inference) as Inference) })) as (Pick<
        Trajectory,
        "id" | "name" | "parent_seq" | "created_at" | "state" | "model" | "effort" | "held" | "purpose"
      > & {
        started_by: string | null;
        parent: string | null;
        last_seq: number | null;
        last_entry_at: string | null;
        inference: Inference | null;
        last_text: string | null;
        pending: number;
        cost: number;
        human_stop_at: string | null;
        pending_interruption: 0 | 1;
      })[],

    // Every task with its current participants, in one statement.
    taskSummaries: () =>
      db
        .prepare(
          `SELECT t.*, (SELECT json_group_array(json_object('id', x.id, 'name', x.name, 'focused', x.focused)) FROM (
             SELECT r.id, r.name, EXISTS (SELECT 1 FROM focus f WHERE f.trajectory_id = r.id AND f.task_id = p.task_id AND f.ended_at IS NULL) AS focused
             FROM participation p JOIN trajectories r ON r.id = p.trajectory_id WHERE p.task_id = t.id AND p.left_at IS NULL ORDER BY p.id) x) AS participants
           FROM tasks t ORDER BY t.id`,
        )
        .all()
        .map((row) => ({ ...row, participants: JSON.parse(row.participants as string) })) as unknown as (Task & { participants: { id: string; name: string; focused: number }[] })[],

    endedCounts: () =>
      db
        .prepare(
          `SELECT (SELECT count(*) FROM tasks WHERE status = 'closed') AS tasks, (SELECT count(*) FROM terminals WHERE ended_at IS NOT NULL) AS terminals,
             (SELECT count(*) FROM commands WHERE state NOT IN ('queued', 'running')) AS commands`,
        )
        .get() as { tasks: number; terminals: number; commands: number },

    // Requests whose responder is the human and that have no disposition.
    humanRequests: () =>
      db
        .prepare(
          `SELECT m.id, s.name AS sender, m.task_id, m.body, m.created_at FROM messages m LEFT JOIN trajectories s ON s.id = m.sender_id
           WHERE m.is_request AND m.responder_id IS NULL AND NOT EXISTS (SELECT 1 FROM messages d WHERE d.answers = m.id) ORDER BY m.id`,
        )
        .all() as { id: number; sender: string | null; task_id: number | null; body: string; created_at: string }[],

    // Terminal actors are given and read as trajectory names, or "human".
    addTerminal(terminal: { id: string; host_id: string; cwd: string; opened_by: string }) {
      const opener = actorId(terminal.opened_by);
      db.prepare("INSERT INTO terminals (id, host_id, cwd, opened_by, controlled, controller, state, created_at) VALUES (?, ?, ?, ?, 1, ?, 'live', ?)").run(
        terminal.id,
        terminal.host_id,
        terminal.cwd,
        opener,
        opener,
        now(),
      );
    },

    // controller: a trajectory name, "human", or null for nobody.
    setTerminal: (id: string, controller: string | null, state: "live" | "private") =>
      db
        .prepare("UPDATE terminals SET controlled = ?, controller = ?, state = ? WHERE id = ?")
        .run(controller === null ? 0 : 1, controller === null ? null : actorId(controller), state, id),

    endTerminal: (id: string, reason: string, exitCode: number | null) =>
      transaction(() => {
        db.prepare("UPDATE terminals SET state = 'ended', exit_code = ?, ended_at = ? WHERE id = ?").run(exitCode, now(), id);
        db.prepare("INSERT INTO terminal_events (terminal_id, actor, event, note, created_at) VALUES (?, NULL, 'ended', ?, ?)").run(id, reason, now());
      }),

    // Terminals of other hosts cannot be live here, whatever their last recorded state.
    endForeignTerminals: (hostId: string) =>
      transaction(() => {
        db.prepare(
          "INSERT INTO terminal_events (terminal_id, actor, event, note, created_at) SELECT id, NULL, 'ended', 'ended with its host', ? FROM terminals WHERE ended_at IS NULL AND host_id != ?",
        ).run(now(), hostId);
        db.prepare("UPDATE terminals SET state = 'ended', ended_at = ? WHERE ended_at IS NULL AND host_id != ?").run(now(), hostId);
      }),

    // An ended terminal's state reads as the reason it ended.
    terminal: (id: string) =>
      db
        .prepare(
          `SELECT t.id, t.host_id, h.hostname, t.cwd, coalesce(o.name, 'human') AS opened_by, IIF(t.controlled, coalesce(c.name, 'human'), NULL) AS controller,
             IIF(t.state = 'ended', (SELECT e.note FROM terminal_events e WHERE e.terminal_id = t.id AND e.event = 'ended' ORDER BY e.id DESC LIMIT 1), t.state) AS state,
             t.exit_code, t.created_at, t.ended_at
           FROM terminals t JOIN hosts h ON h.id = t.host_id LEFT JOIN trajectories o ON o.id = t.opened_by LEFT JOIN trajectories c ON c.id = t.controller WHERE t.id = ?`,
        )
        .get(id) as
        | {
            id: string;
            host_id: string;
            hostname: string;
            cwd: string;
            opened_by: string;
            controller: string | null;
            state: string;
            exit_code: number | null;
            created_at: string;
            ended_at: string | null;
          }
        | undefined,

    terminalEvents: (id: string) =>
      db
        .prepare(
          `SELECT coalesce(t.name, IIF(e.event = 'ended', 'host', 'human')) AS actor, e.event, e.note, e.created_at
           FROM terminal_events e LEFT JOIN trajectories t ON t.id = e.actor WHERE e.terminal_id = ? ORDER BY e.id`,
        )
        .all(id) as {
        actor: string;
        event: string;
        note: string | null;
        created_at: string;
      }[],

    addTerminalEvent: (event: { terminal_id: string; actor: string; event: string; note: string | null }) =>
      db
        .prepare("INSERT INTO terminal_events (terminal_id, actor, event, note, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(event.terminal_id, actorId(event.actor), event.event, event.note, now()),

    addCommand(command: {
      trajectory_id: string;
      host_id: string;
      call_id: string;
      command: string;
      background: boolean;
      steer_lines: boolean;
      load: number;
      expect: string | null;
      dir: string;
    }) {
      return transaction(() => {
        const id = Number(
          db
            .prepare(
              `INSERT INTO commands (trajectory_id, host_id, call_id, command, background, steer_lines, load, expect, state, stdout_path, stderr_path, queued_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', '', '', ?)`,
            )
            .run(command.trajectory_id, command.host_id, command.call_id, command.command, command.background ? 1 : 0, command.steer_lines ? 1 : 0, command.load, command.expect, now())
            .lastInsertRowid,
        );
        const paths = { stdout: join(command.dir, String(id), "stdout"), stderr: join(command.dir, String(id), "stderr") };
        db.prepare("UPDATE commands SET stdout_path = ?, stderr_path = ? WHERE id = ?").run(paths.stdout, paths.stderr, id);
        return { id, ...paths };
      });
    },

    // A view source's one row, made at its first run and reset to queued for each later one.
    viewCommand(command: { trajectory_id: string; host_id: string; call_id: string; command: string; args: string[]; dir: string }) {
      const found = db.prepare("SELECT id, stdout_path, stderr_path FROM commands WHERE call_id = ?").get(command.call_id) as { id: number; stdout_path: string; stderr_path: string } | undefined;
      const made = found ? { id: found.id, stdout: found.stdout_path, stderr: found.stderr_path } : this.addCommand({ ...command, background: false, steer_lines: false, load: 1, expect: null });
      db.prepare(
        "UPDATE commands SET trajectory_id = ?, host_id = ?, command = ?, args = ?, state = 'queued', pgid = NULL, exit_code = NULL, queued_at = ?, started_at = NULL, ended_at = NULL WHERE id = ?",
      ).run(command.trajectory_id, command.host_id, command.command, JSON.stringify(command.args), now(), made.id);
      return made;
    },

    startCommand: (id: number) => db.prepare("UPDATE commands SET state = 'running', started_at = ? WHERE id = ?").run(now(), id),

    setCommandPgid: (id: number, pgid: number) => db.prepare("UPDATE commands SET pgid = ? WHERE id = ?").run(pgid, id),

    stoppedCommands: (ids: number[], message: number) => transaction(() => ids.forEach((id) => db.prepare("UPDATE commands SET stop_message = ? WHERE id = ?").run(message, id))),

    endCommand: (id: number, state: string, exitCode: number | null, mismatch: boolean | null) =>
      db
        .prepare("UPDATE commands SET state = ?, exit_code = ?, mismatch = ?, ended_at = ? WHERE id = ?")
        .run(state, exitCode, mismatch === null ? null : mismatch ? 1 : 0, now(), id),

    // Commands of earlier hosts that never ended were interrupted; nothing reruns them.
    interruptForeignCommands: (hostId: string) =>
      db.prepare("UPDATE commands SET state = 'interrupted', ended_at = ? WHERE state IN ('queued', 'running') AND host_id != ?").run(now(), hostId),

    activeCommands: (hostId: string) =>
      db
        .prepare(
          `SELECT c.id, t.name AS trajectory, c.command, c.background, c.steer_lines, c.load, c.state, c.pgid, c.queued_at, c.started_at
           FROM commands c JOIN trajectories t ON t.id = c.trajectory_id WHERE c.host_id = ? AND c.state IN ('queued', 'running') ORDER BY c.id`,
        )
        .all(hostId) as {
        id: number;
        trajectory: string;
        command: string;
        background: number;
        steer_lines: number;
        load: number;
        state: string;
        pgid: number | null;
        queued_at: string;
        started_at: string | null;
      }[],

    setBashReading: (hostId: string, reading: { reserved: number; total: number; queued: number }) =>
      db.prepare("UPDATE hosts SET bash_reserved = ?, bash_total = ?, bash_queued = ? WHERE id = ?").run(reading.reserved, reading.total, reading.queued, hostId),

    setTrajectoryState: (id: string, state: Trajectory["state"]) => db.prepare("UPDATE trajectories SET state = ? WHERE id = ?").run(state, id),

    hold: (ids: string[]) => transaction(() => ids.forEach((id) => db.prepare("UPDATE trajectories SET held = 1 WHERE id = ?").run(id))),

    idleTrajectories: () => db.prepare("UPDATE trajectories SET state = 'idle'").run(),

    setTrajectoryModel: (id: string, model: string | null, effort: string | null) =>
      db.prepare("UPDATE trajectories SET model = ?, effort = ? WHERE id = ?").run(model, effort, id),

    usage: (trajectoryId: string) =>
      db.prepare("SELECT input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost FROM usage WHERE trajectory_id = ?").get(trajectoryId) as {
        input_tokens: number;
        output_tokens: number;
        cache_read_tokens: number;
        cache_write_tokens: number;
        cost: number;
      },

    // Every timed record of the workspace, each trajectory's own entries only, for drawing them on one time axis.
    timeline() {
      const all = (query: string) => db.prepare(query).all();
      return {
        trajectories: all(
          `SELECT t.id, t.name, t.parent_id, t.parent_seq, t.started_by, t.created_at, t.restored_from,
             (SELECT e.seq FROM entries e, json_each(e.entry, '$.message.content') b
              WHERE t.parent_id IS NULL AND e.trajectory_id = t.started_by AND e.role = 'assistant' AND json_extract(b.value, '$.type') = 'toolCall'
                AND json_extract(b.value, '$.name') = 'start' AND json_extract(b.value, '$.arguments.name') = t.name) AS start_seq
           FROM trajectories t ORDER BY t.created_at`,
        ) as { id: string; name: string; parent_id: string | null; parent_seq: number | null; started_by: string | null; created_at: string; restored_from: string | null; start_seq: number | null }[],
        entries: all(
          `SELECT trajectory_id, seq, id, json_extract(entry, '$.timestamp') AS at, type, role, source, stack_version_id,
             json_extract(entry, '$.message.toolName') AS tool, json_extract(entry, '$.message.toolCallId') AS call_id, json_extract(entry, '$.message.isError') AS is_error,
             (SELECT group_concat(json_extract(b.value, '$.name'), ' ') FROM json_each(entry, '$.message.content') b
              WHERE role = 'assistant' AND json_extract(b.value, '$.type') = 'toolCall') AS calls
           FROM entries ORDER BY trajectory_id, seq`,
        ) as { trajectory_id: string; seq: number; id: string; at: string; type: string; role: string | null; source: Source; stack_version_id: number; tool: string | null; call_id: string | null; is_error: number | null; calls: string | null }[],
        inferences: all(
          `SELECT id, trajectory_id, leaf_entry_id, stack_version_id, model, stop_reason, error, created_at, context_tokens AS context FROM inferences ORDER BY id`,
        ) as { id: number; trajectory_id: string; leaf_entry_id: string | null; stack_version_id: number; model: string; stop_reason: string | null; error: string | null; created_at: string; context: number }[],
        commands: all(
          `SELECT id, trajectory_id, call_id, command, background, expect, state, exit_code, mismatch, queued_at, started_at, ended_at FROM commands ORDER BY id`,
        ) as { id: number; trajectory_id: string; call_id: string; command: string; background: number; expect: string | null; state: string; exit_code: number | null; mismatch: number | null; queued_at: string; started_at: string | null; ended_at: string | null }[],
        stack_versions: all(`SELECT id, trajectory_id, base_seq, json_array_length(messages) AS message_count, origin, note, created_at FROM stack_versions ORDER BY id`) as {
          id: number;
          trajectory_id: string;
          base_seq: number;
          message_count: number;
          origin: StackVersion["origin"];
          note: string | null;
          created_at: string;
        }[],
        // Messages sent with send, each with where it arrived and, for a request, when it was answered.
        messages: all(
          `SELECT m.id, m.sender_id, m.task_id, substr(m.body, 1, instr(m.body || char(10), char(10)) - 1) AS line, m.is_request, m.responder_id, m.answers, m.created_at,
             (SELECT min(a.created_at) FROM messages a WHERE a.answers = m.id) AS answered_at,
             (SELECT json_group_array(json_object('trajectory_id', d.trajectory_id, 'seq', e.seq)) FROM deliveries d
              LEFT JOIN entries e ON e.trajectory_id = d.trajectory_id AND e.id = d.entry_id WHERE d.message_id = m.id) AS deliveries
           FROM messages m WHERE m.kind = 'message' ORDER BY m.id`,
        ).map((row) => ({ ...row, deliveries: JSON.parse(row.deliveries as string) })) as {
          id: number;
          sender_id: string | null;
          task_id: number | null;
          line: string;
          is_request: number;
          responder_id: string | null;
          answers: number | null;
          created_at: string;
          answered_at: string | null;
          deliveries: { trajectory_id: string; seq: number | null }[];
        }[],
        script_calls: all(`SELECT id, trajectory_id, name, is_error, seq, created_at FROM script_calls ORDER BY id`) as {
          id: number;
          trajectory_id: string;
          name: string;
          is_error: number | null;
          seq: number;
          created_at: string;
        }[],
        // The private steps of terminals: who asked for one, and when the human's private input began and ended.
        private_steps: all(
          `SELECT e.terminal_id, coalesce(t.name, 'human') AS actor, e.event, e.note, e.created_at FROM terminal_events e LEFT JOIN trajectories t ON t.id = e.actor
           WHERE e.event IN ('private step requested', 'private step started', 'private step ended') ORDER BY e.id`,
        ) as { terminal_id: string; actor: string; event: "private step requested" | "private step started" | "private step ended"; note: string | null; created_at: string }[],
        checkpoints: all(`SELECT id, dir, created_at FROM checkpoints ORDER BY created_at`) as { id: string; dir: string; created_at: string }[],
        hosts: all(`SELECT id, hostname, pid, started_at, stopped_at, stop FROM hosts ORDER BY started_at`) as {
          id: string;
          hostname: string;
          pid: number;
          started_at: string;
          stopped_at: string | null;
          stop: "deliberate" | "crash" | "checkpoint" | null;
        }[],
      };
    },

    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;

// Installs a checkpoint's database as a new state directory's database. Hosts recorded in it are not running
// here, every trajectory continues in the destination working directory and reports the host change, and
// each task's directory becomes tasksRoot/<id>.
export function restoreDatabase(checkpointDir: string, path: string, cwd: string, tasksRoot: string) {
  copyFileSync(join(checkpointDir, "workspace.db"), path, constants.COPYFILE_EXCL);
  const db = openDatabase(path);
  try {
    const { id, dependencies } = db.prepare("SELECT id, dependencies FROM checkpoints ORDER BY created_at DESC, rowid DESC LIMIT 1").get() as {
      id: string;
      dependencies: string;
    };
    db.prepare("UPDATE hosts SET stopped_at = ?, stop = 'checkpoint' WHERE stopped_at IS NULL").run(now());
    db.prepare("UPDATE trajectories SET restored_from = ?, cwd = ?").run(id, cwd);
    const tasks = db.prepare("SELECT id, dir AS source FROM tasks ORDER BY id").all() as { id: number; source: string }[];
    const moved = tasks.map((task) => ({ ...task, dir: join(tasksRoot, String(task.id)) }));
    for (const task of moved) db.prepare("UPDATE tasks SET dir = ? WHERE id = ?").run(task.dir, task.id);
    return { checkpoint: id, dependencies: JSON.parse(dependencies) as Dependency[], tasks: moved };
  } finally {
    db.close();
  }
}

const reads = new Set([sqlite.SQLITE_SELECT, sqlite.SQLITE_READ, sqlite.SQLITE_FUNCTION, sqlite.SQLITE_RECURSIVE]);
// A write to the database file is let through to SQLite, which refuses it as a write to a read-only database.
const writes = new Set([sqlite.SQLITE_INSERT, sqlite.SQLITE_UPDATE, sqlite.SQLITE_DELETE]);
// The pragmas that read the schema of a named table or index; any other pragma is allowed only without a value.
const schemaPragmas = new Set(["table_info", "table_xinfo", "index_list", "index_info", "index_xinfo", "foreign_key_list"]);

// A read-only connection whose queries only read: it refuses ATTACH (so VACUUM INTO too), transactions, temporary
// objects and setting a pragma, so a query can write no file and leaves nothing behind for the next query on it.
export function openReader(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  db.setAuthorizer((action, name, value, database) =>
    reads.has(action) || (writes.has(action) && database === "main") || (action === sqlite.SQLITE_PRAGMA && (value === null || schemaPragmas.has(String(name).toLowerCase())))
      ? sqlite.SQLITE_OK
      : sqlite.SQLITE_DENY,
  );
  function query(query: string, params: SQLInputValue[] = []) {
    try {
      const statement = db.prepare(query);
      statement.setReturnArrays(true);
      return { columns: statement.columns().map((column) => column.name), rows: statement.all(...params) };
    } catch (error) {
      const message = (error as Error).message;
      if (!/^no such (table|column)/.test(message)) throw error;
      // Names the columns of the tables and views the query mentions, or of all of them if it mentions none.
      const names = db.prepare("SELECT name FROM sqlite_schema WHERE type IN ('table', 'view') ORDER BY name").all().map((row) => row.name as string);
      const mentioned = names.filter((name) => new RegExp(`\\b${name}\\b`, "i").test(query));
      const columns = (name: string) => db.prepare(`PRAGMA table_info(${name})`).all().map((column) => column.name).join(", ");
      throw new Error(`${message}. Columns: ${(mentioned.length ? mentioned : names).map((name) => `${name}(${columns(name)})`).join("; ")}.`);
    }
  }
  return { query, close: () => db.close() };
}

export function queryReadOnly(path: string, query: string, params: SQLInputValue[] = []) {
  const reader = openReader(path);
  try {
    return reader.query(query, params);
  } finally {
    reader.close();
  }
}
