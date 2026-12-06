import { constants, copyFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Message } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Dependency } from "./checkpoint.ts";

export type Source = "human" | "peer" | "tool" | "self" | "note" | "watcher";

export interface Trajectory {
  id: string;
  name: string;
  started_by: string | null;
  cwd: string;
  created_at: string;
  parent_id: string | null;
  parent_seq: number | null;
  restored_from: string | null;
  interrupted_by: string | null;
  model: string | null;
  effort: string | null;
  state: "running" | "idle";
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

export interface MessageRow {
  id: number;
  sender_id: string | null;
  task_id: number | null;
  kind: "message" | "notice" | "watcher";
  body: string;
  responder_id: string | null;
  answers: number | null;
  command_id?: number | null;
}

export interface Audience {
  trajectory_id: string;
  reason: "to" | "responder" | "participant" | "closer";
  wake: boolean;
}

export interface Delivery {
  id: number;
  kind: "message" | "notice" | "watcher";
  body: string;
  command_id: number | null;
  task_id: number | null;
  answers: number | null;
  sender: string | null;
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
  name TEXT NOT NULL UNIQUE,
  started_by TEXT,
  cwd TEXT NOT NULL,
  created_at TEXT NOT NULL,
  parent_id TEXT REFERENCES trajectories(id),
  parent_seq INTEGER,
  restored_from TEXT REFERENCES checkpoints(id),
  interrupted_by TEXT REFERENCES hosts(id),
  -- The model (provider/id) and effort for its next inferences; null is the host's default.
  model TEXT,
  effort TEXT,
  -- running from the moment the host starts a turn until the run settles; a starting host sets every one idle.
  state TEXT NOT NULL DEFAULT 'idle' CHECK (state IN ('running', 'idle'))
);
-- A stack version stands for the ordered stack through base_seq; the stack at a later entry of the
-- trajectory is the version's messages followed by the messages of the entries after base_seq.
CREATE TABLE IF NOT EXISTS stack_versions (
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
  PRIMARY KEY (trajectory_id, seq),
  UNIQUE (trajectory_id, id)
);
CREATE TABLE IF NOT EXISTS inferences (
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  host_id TEXT NOT NULL REFERENCES hosts(id),
  leaf_entry_id TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT NOT NULL,
  stack_version_id INTEGER NOT NULL REFERENCES stack_versions(id),
  stack TEXT NOT NULL,
  -- The host's readings text block, put first in the last message of the request.
  readings TEXT NOT NULL,
  payload TEXT,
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
  status TEXT NOT NULL,
  outcome TEXT,
  changed_by TEXT REFERENCES trajectories(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS participation (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  joined_at TEXT NOT NULL,
  left_at TEXT
);
CREATE TABLE IF NOT EXISTS focus (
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
  sender_id TEXT REFERENCES trajectories(id),
  task_id INTEGER REFERENCES tasks(id),
  kind TEXT NOT NULL CHECK (kind IN ('message', 'notice', 'watcher')),
  body TEXT NOT NULL,
  responder_id TEXT REFERENCES trajectories(id),
  answers INTEGER REFERENCES messages(id),
  command_id INTEGER REFERENCES commands(id),
  created_at TEXT NOT NULL
);
-- Every Bash launch. The id is the command's handle; pgid is its process group once it runs. A mismatch
-- between expect and the actual exit records the entry holding the result as fork_entry_id.
CREATE TABLE IF NOT EXISTS commands (
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  host_id TEXT NOT NULL REFERENCES hosts(id),
  call_id TEXT NOT NULL,
  command TEXT NOT NULL,
  background INTEGER NOT NULL,
  steer_lines INTEGER NOT NULL,
  load REAL NOT NULL,
  expect TEXT CHECK (expect IN ('success', 'failure')),
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'exited', 'cancelled', 'timed_out', 'failed', 'interrupted')),
  pgid INTEGER,
  -- The group leader's start time as ps reports it, which tells the group apart from a later one with the same ID.
  leader_start TEXT,
  exit_code INTEGER,
  mismatch INTEGER,
  fork_entry_id TEXT,
  stdout_path TEXT NOT NULL,
  stderr_path TEXT NOT NULL,
  queued_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS deliveries (
  message_id INTEGER NOT NULL REFERENCES messages(id),
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  reason TEXT NOT NULL CHECK (reason IN ('to', 'responder', 'participant', 'closer')),
  wake INTEGER NOT NULL,
  entry_id TEXT,
  PRIMARY KEY (message_id, trajectory_id)
);
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY,
  from_ref TEXT NOT NULL,
  relation TEXT NOT NULL,
  to_ref TEXT NOT NULL,
  note TEXT,
  author_id TEXT REFERENCES trajectories(id),
  source_entry_id TEXT,
  source_call_id INTEGER REFERENCES script_calls(id),
  created_at TEXT NOT NULL
);
-- Operations called by a script a trajectory launched, attributed to that trajectory. No model saw them, so
-- they are not transcript entries.
CREATE TABLE IF NOT EXISTS script_calls (
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
  name TEXT NOT NULL,
  arguments TEXT NOT NULL,
  result TEXT,
  is_error INTEGER,
  created_at TEXT NOT NULL
);
-- Host-owned PTYs. Actors and controllers are trajectory names or "human". No terminal bytes are stored.
CREATE TABLE IF NOT EXISTS terminals (
  id TEXT PRIMARY KEY,
  host_id TEXT NOT NULL REFERENCES hosts(id),
  cwd TEXT NOT NULL,
  opened_by TEXT NOT NULL,
  controller TEXT,
  state TEXT NOT NULL,
  exit_code INTEGER,
  created_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS terminal_events (
  id INTEGER PRIMARY KEY,
  terminal_id TEXT NOT NULL REFERENCES terminals(id),
  host_id TEXT NOT NULL REFERENCES hosts(id),
  actor TEXT NOT NULL,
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
CREATE VIEW IF NOT EXISTS inference_messages AS
SELECT i.id AS inference_id, i.trajectory_id, CAST(m.key AS INTEGER) AS position, json_extract(m.value, '$.role') AS role, m.value AS message
FROM inferences i JOIN json_each(i.stack) m;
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
`;

const now = () => new Date().toISOString();

export function sourceOf(entry: SessionEntry): Source {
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

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(schema);

  function transaction<T>(work: () => T): T {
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

  return {
    path,

    liveHosts: () =>
      db.prepare("SELECT id, hostname, pid, started_at FROM hosts WHERE stopped_at IS NULL").all() as { id: string; hostname: string; pid: number; started_at: string }[],

    addHost(host: { id: string; hostname: string; pid: number; state_dir: string }) {
      const started_at = now();
      db.prepare("INSERT INTO hosts (id, hostname, pid, state_dir, started_at) VALUES (?, ?, ?, ?, ?)").run(
        host.id,
        host.hostname,
        host.pid,
        host.state_dir,
        started_at,
      );
      return { ...host, started_at };
    },

    markHostStopped: (id: string, stop: "deliberate" | "crash") => db.prepare("UPDATE hosts SET stopped_at = ?, stop = ? WHERE id = ?").run(now(), stop, id),

    host: (id: string) =>
      db.prepare("SELECT * FROM hosts WHERE id = ?").get(id) as { id: string; hostname: string; pid: number; state_dir: string; stopped_at: string; stop: string },

    trajectories: () => db.prepare("SELECT * FROM trajectories ORDER BY created_at").all() as unknown as Trajectory[],

    trajectory: (name: string) =>
      db.prepare("SELECT * FROM trajectories WHERE name = ?").get(name) as unknown as Trajectory | undefined,

    // Creates the trajectory with its first stack version: empty for a fresh start, the cut's stack for a fork.
    addTrajectory(
      trajectory: Pick<Trajectory, "id" | "name" | "started_by" | "cwd"> & Partial<Pick<Trajectory, "parent_id" | "parent_seq" | "model" | "effort">>,
      stack: Pick<StackVersion, "base_seq" | "messages" | "origin" | "note">,
    ) {
      transaction(() => {
        db.prepare("INSERT INTO trajectories (id, name, started_by, cwd, created_at, parent_id, parent_seq, model, effort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
          trajectory.id,
          trajectory.name,
          trajectory.started_by,
          trajectory.cwd,
          now(),
          trajectory.parent_id ?? null,
          trajectory.parent_seq ?? null,
          trajectory.model ?? null,
          trajectory.effort ?? null,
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

    // The versions the trajectory's transcript entries refer to, and its own.
    stackVersions: (trajectoryId: string) =>
      (
        db
          .prepare(
            `SELECT id FROM stack_versions WHERE trajectory_id = ? OR id IN (SELECT stack_version_id FROM transcript WHERE trajectory_id = ?) ORDER BY id`,
          )
          .all(trajectoryId, trajectoryId) as { id: number }[]
      ).map((row) => stackVersion(row.id)),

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
      const source = sourceOf(entry);
      const role = entry.type === "message" ? entry.message.role : null;
      const version = db.prepare("SELECT max(id) AS id FROM stack_versions WHERE trajectory_id = ?").get(trajectoryId) as { id: number };
      db.prepare(
        "INSERT INTO entries (trajectory_id, seq, id, parent_id, type, role, source, entry, stack_version_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(trajectoryId, seq, entry.id, entry.parentId, entry.type, role, source, JSON.stringify(entry), version.id);
      const messageId = entry.type === "custom_message" ? (entry.details as { messageId?: number } | undefined)?.messageId : undefined;
      if (messageId !== undefined)
        db.prepare("UPDATE deliveries SET entry_id = ? WHERE message_id = ? AND trajectory_id = ?").run(entry.id, messageId, trajectoryId);
      // The entry holding a command's result: the tool result of a foreground call, the exit note of a background one.
      const resultOf =
        entry.type === "message" && entry.message.role === "toolResult"
          ? db.prepare("SELECT id FROM commands WHERE trajectory_id = ? AND call_id = ? AND background = 0").get(trajectoryId, entry.message.toolCallId)
          : entry.type === "custom_message"
            ? { id: (entry.details as { exitOfCommand?: number } | undefined)?.exitOfCommand }
            : undefined;
      if (resultOf?.id !== undefined)
        db.prepare("UPDATE commands SET fork_entry_id = ? WHERE id = ? AND mismatch = 1 AND fork_entry_id IS NULL").run(entry.id, resultOf.id as number);
      return { seq, source, entry, stack_version_id: version.id };
    },

    addInference(inference: {
      trajectory_id: string;
      host_id: string;
      leaf_entry_id: string | null;
      provider: string;
      model: string;
      effort: string;
      stack_version_id: number;
      stack: unknown;
      readings: unknown;
    }) {
      const result = db
        .prepare(
          "INSERT INTO inferences (trajectory_id, host_id, leaf_entry_id, provider, model, effort, stack_version_id, stack, readings, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          inference.trajectory_id,
          inference.host_id,
          inference.leaf_entry_id,
          inference.provider,
          inference.model,
          inference.effort,
          inference.stack_version_id,
          JSON.stringify(inference.stack),
          JSON.stringify(inference.readings),
          now(),
        );
      return Number(result.lastInsertRowid);
    },

    setInferenceOutcome: (id: number, stopReason: string, error: string | null) =>
      db.prepare("UPDATE inferences SET stop_reason = ?, error = ? WHERE id = ?").run(stopReason, error, id),

    // Writes a consistent copy of the whole database to dir/workspace.db, including this checkpoint's own record.
    checkpoint(checkpoint: { id: string; host_id: string; dir: string; cwd: string; revision: string | null; dependencies: Dependency[] }) {
      db.prepare("INSERT INTO checkpoints (id, host_id, dir, cwd, revision, dependencies, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        checkpoint.id,
        checkpoint.host_id,
        checkpoint.dir,
        checkpoint.cwd,
        checkpoint.revision,
        JSON.stringify(checkpoint.dependencies),
        now(),
      );
      db.prepare("VACUUM INTO ?").run(join(checkpoint.dir, "workspace.db"));
    },

    checkpointSource(id: string) {
      const row = db
        .prepare(
          "SELECT c.id, c.host_id, c.created_at, c.cwd, c.revision, c.dependencies, h.hostname, h.state_dir FROM checkpoints c JOIN hosts h ON h.id = c.host_id WHERE c.id = ?",
        )
        .get(id) as any;
      return { ...row, dependencies: JSON.parse(row.dependencies) } as {
        id: string;
        host_id: string;
        created_at: string;
        cwd: string;
        revision: string | null;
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

    setInterruptedBy: (trajectoryId: string, hostId: string) => db.prepare("UPDATE trajectories SET interrupted_by = ? WHERE id = ?").run(hostId, trajectoryId),

    clearInterruption: (trajectoryId: string) =>
      db.prepare("UPDATE trajectories SET restored_from = NULL, interrupted_by = NULL WHERE id = ?").run(trajectoryId),

    setInferencePayload: (id: number, payload: unknown) =>
      db.prepare("UPDATE inferences SET payload = ? WHERE id = ?").run(JSON.stringify(payload), id),

    // Accepts one message with its audience. A send ID that was already accepted returns the
    // original message and records nothing.
    acceptMessage(message: Omit<MessageRow, "id"> & { send_id: string | null }, audience: Audience[]) {
      return transaction(() => {
        const existing = message.send_id
          ? (db.prepare("SELECT id FROM messages WHERE send_id = ?").get(message.send_id) as { id: number } | undefined)
          : undefined;
        if (existing) return { id: existing.id, accepted: false };
        const id = Number(
          db
            .prepare(
              "INSERT INTO messages (send_id, sender_id, task_id, kind, body, responder_id, answers, command_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .run(message.send_id, message.sender_id, message.task_id, message.kind, message.body, message.responder_id, message.answers, message.command_id ?? null, now())
            .lastInsertRowid,
        );
        const insert = db.prepare("INSERT OR IGNORE INTO deliveries (message_id, trajectory_id, reason, wake) VALUES (?, ?, ?, ?)");
        for (const { trajectory_id, reason, wake } of audience) insert.run(id, trajectory_id, reason, wake ? 1 : 0);
        return { id, accepted: true };
      });
    },

    message: (id: number) => db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as unknown as MessageRow | undefined,

    pendingDeliveries: (trajectoryId: string) =>
      db
        .prepare(
          `SELECT m.id, m.kind, m.body, m.command_id, m.task_id, m.answers, s.name AS sender, r.name AS responder, d.wake
           FROM deliveries d JOIN messages m ON m.id = d.message_id
           LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
           WHERE d.trajectory_id = ? AND d.entry_id IS NULL ORDER BY m.id`,
        )
        .all(trajectoryId) as unknown as Delivery[],

    taskMessages: (taskId: number) =>
      db
        .prepare(
          `SELECT m.id, m.kind, m.body, m.answers, m.created_at, s.name AS sender, r.name AS responder,
             (SELECT group_concat(t.name || ':' || d.reason || ':' || IIF(d.entry_id IS NULL, 'pending', 'delivered'), ', ')
              FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id WHERE d.message_id = m.id) AS audience
           FROM messages m LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
           WHERE m.task_id = ? ORDER BY m.id`,
        )
        .all(taskId),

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

    task: (id: number) => db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as unknown as Task | undefined,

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
              `SELECT m.id, r.name AS responder FROM messages m JOIN trajectories r ON r.id = m.responder_id
               WHERE m.task_id = ? AND NOT EXISTS (SELECT 1 FROM messages d WHERE d.answers = m.id) ORDER BY m.id`,
            )
            .all(taskId) as { id: number; responder: string }[]
        );
      });
    },

    lastCloser: (taskId: number) =>
      (
        db.prepare("SELECT changed_by FROM task_status WHERE task_id = ? AND status = 'closed' ORDER BY id DESC LIMIT 1").get(taskId) as
          | { changed_by: string | null }
          | undefined
      )?.changed_by ?? null,

    addLink(link: {
      from_ref: string;
      relation: string;
      to_ref: string;
      note: string | null;
      author_id: string | null;
      source_entry_id: string | null;
      source_call_id: number | null;
    }) {
      return Number(
        db
          .prepare("INSERT INTO links (from_ref, relation, to_ref, note, author_id, source_entry_id, source_call_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(link.from_ref, link.relation, link.to_ref, link.note, link.author_id, link.source_entry_id, link.source_call_id, now()).lastInsertRowid,
      );
    },

    addScriptCall: (trajectoryId: string, name: string, args: unknown) =>
      Number(
        db.prepare("INSERT INTO script_calls (trajectory_id, name, arguments, created_at) VALUES (?, ?, ?, ?)").run(trajectoryId, name, JSON.stringify(args), now())
          .lastInsertRowid,
      ),

    endScriptCall: (id: number, result: string, isError: boolean) =>
      db.prepare("UPDATE script_calls SET result = ?, is_error = ? WHERE id = ?").run(result, isError ? 1 : 0, id),

    // Messages and links whose text contains a reference, with their authors.
    mentions: (text: string) => ({
      messages: db
        .prepare(
          `SELECT m.id, m.task_id, m.body, m.created_at, s.name AS author FROM messages m LEFT JOIN trajectories s ON s.id = m.sender_id
           WHERE instr(m.body, ?) > 0 ORDER BY m.id`,
        )
        .all(text) as { id: number; task_id: number | null; body: string; created_at: string; author: string | null }[],
      links: db
        .prepare(
          `SELECT l.id, l.from_ref, l.relation, l.to_ref, l.note, l.source_entry_id, l.created_at, a.name AS author FROM links l
           LEFT JOIN trajectories a ON a.id = l.author_id
           WHERE instr(l.from_ref, ?1) > 0 OR instr(l.to_ref, ?1) > 0 OR instr(coalesce(l.note, ''), ?1) > 0 ORDER BY l.id`,
        )
        .all(text),
    }),

    // The trajectory that recorded an entry, and the entry's position in it.
    entryOwner: (entryId: string) =>
      db
        .prepare("SELECT t.name AS trajectory, e.seq FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE e.id = ?")
        .get(entryId) as { trajectory: string; seq: number } | undefined,

    addTerminal: (terminal: { id: string; host_id: string; cwd: string; opened_by: string; controller: string }) =>
      db
        .prepare("INSERT INTO terminals (id, host_id, cwd, opened_by, controller, state, created_at) VALUES (?, ?, ?, ?, ?, 'live', ?)")
        .run(terminal.id, terminal.host_id, terminal.cwd, terminal.opened_by, terminal.controller, now()),

    setTerminal: (id: string, controller: string | null, state: string) =>
      db.prepare("UPDATE terminals SET controller = ?, state = ? WHERE id = ?").run(controller, state, id),

    endTerminal: (id: string, state: string, exitCode: number | null) =>
      db.prepare("UPDATE terminals SET state = ?, exit_code = ?, ended_at = ? WHERE id = ?").run(state, exitCode, now(), id),

    // Terminals of other hosts cannot be live here, whatever their last recorded state.
    endForeignTerminals: (hostId: string) =>
      db.prepare("UPDATE terminals SET state = 'ended with its host', ended_at = ? WHERE ended_at IS NULL AND host_id != ?").run(now(), hostId),

    terminal: (id: string) =>
      db.prepare("SELECT t.*, h.hostname FROM terminals t JOIN hosts h ON h.id = t.host_id WHERE t.id = ?").get(id) as
        | { id: string; host_id: string; hostname: string; state: string; exit_code: number | null; ended_at: string | null }
        | undefined,

    addTerminalEvent: (event: { terminal_id: string; host_id: string; actor: string; event: string; note: string | null }) =>
      db
        .prepare("INSERT INTO terminal_events (terminal_id, host_id, actor, event, note, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(event.terminal_id, event.host_id, event.actor, event.event, event.note, now()),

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

    startCommand: (id: number) => db.prepare("UPDATE commands SET state = 'running', started_at = ? WHERE id = ?").run(now(), id),

    setCommandPgid: (id: number, pgid: number) => db.prepare("UPDATE commands SET pgid = ? WHERE id = ?").run(pgid, id),

    setCommandLeaderStart: (id: number, leaderStart: string | null) => db.prepare("UPDATE commands SET leader_start = ? WHERE id = ?").run(leaderStart, id),

    // Process groups of the host's commands that it never saw end.
    openGroups: (hostId: string) =>
      db
        .prepare("SELECT pgid, leader_start FROM commands WHERE state IN ('queued', 'running') AND host_id = ? AND leader_start IS NOT NULL")
        .all(hostId) as { pgid: number; leader_start: string }[],

    endCommand: (id: number, state: string, exitCode: number | null, mismatch: boolean | null) =>
      db
        .prepare("UPDATE commands SET state = ?, exit_code = ?, mismatch = ?, ended_at = ? WHERE id = ?")
        .run(state, exitCode, mismatch === null ? null : mismatch ? 1 : 0, now(), id),

    // Commands of earlier hosts that never ended were interrupted; nothing reruns them.
    interruptForeignCommands: (hostId: string) =>
      db.prepare("UPDATE commands SET state = 'interrupted', ended_at = ? WHERE state IN ('queued', 'running') AND host_id != ?").run(now(), hostId),

    // Commands still queued or running when this host stops are cancelled with it.
    cancelHostCommands: (hostId: string) =>
      db.prepare("UPDATE commands SET state = 'cancelled', ended_at = ? WHERE state IN ('queued', 'running') AND host_id = ?").run(now(), hostId),

    activeCommands: (hostId: string) =>
      db
        .prepare(
          `SELECT c.id, t.name AS trajectory, c.command, c.background, c.steer_lines, c.load, c.state, c.pgid, c.queued_at, c.started_at
           FROM commands c JOIN trajectories t ON t.id = c.trajectory_id WHERE c.host_id = ? AND c.state IN ('queued', 'running') ORDER BY c.id`,
        )
        .all(hostId) as { id: number; trajectory: string; command: string; background: number; steer_lines: number; load: number; state: string; pgid: number | null }[],

    setBashReading: (hostId: string, reading: { reserved: number; total: number; queued: number }) =>
      db.prepare("UPDATE hosts SET bash_reserved = ?, bash_total = ?, bash_queued = ? WHERE id = ?").run(reading.reserved, reading.total, reading.queued, hostId),

    setTrajectoryState: (id: string, state: Trajectory["state"]) => db.prepare("UPDATE trajectories SET state = ? WHERE id = ?").run(state, id),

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

    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;

// Installs a checkpoint's database as a new state directory's database. Hosts recorded in it are not running
// here, every trajectory continues in the destination working directory and reports the host change, and
// each task's directory becomes tasksRoot/<id>.
export function restoreDatabase(checkpointDir: string, path: string, cwd: string, tasksRoot: string) {
  copyFileSync(join(checkpointDir, "workspace.db"), path, constants.COPYFILE_EXCL);
  const db = new DatabaseSync(path);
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

export function queryReadOnly(path: string, query: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const statement = db.prepare(query);
    statement.setReturnArrays(true);
    return { columns: statement.columns().map((column) => column.name), rows: statement.all() };
  } catch (error) {
    const message = (error as Error).message;
    if (!/^no such (table|column)/.test(message)) throw error;
    // Names the columns of the tables and views the query mentions, or of all of them if it mentions none.
    const names = db.prepare("SELECT name FROM sqlite_schema WHERE type IN ('table', 'view') ORDER BY name").all().map((row) => row.name as string);
    const mentioned = names.filter((name) => new RegExp(`\\b${name}\\b`, "i").test(query));
    const columns = (name: string) => db.prepare(`PRAGMA table_info(${name})`).all().map((column) => column.name).join(", ");
    throw new Error(`${message}. Columns: ${(mentioned.length ? mentioned : names).map((name) => `${name}(${columns(name)})`).join("; ")}.`);
  } finally {
    db.close();
  }
}
