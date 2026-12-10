-- Historical schema and derived definitions from ed0feee4:src/store.ts.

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
  -- Unique without regard to ASCII case among agents that are not retired; a lookup by name ignores case and finds the
  -- agent that holds the name now.
  name TEXT NOT NULL COLLATE NOCASE,
  -- The name's position in the host's name sequence: a name the host gave, or a listed name its starter chose.
  name_index INTEGER,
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
  -- 1 from a Stop until its stopper or the human next writes to it: nothing starts a turn, and its token's calls are refused.
  held INTEGER NOT NULL DEFAULT 0,
  -- The agent whose Stop holds it; NULL: the human.
  held_by TEXT REFERENCES trajectories(id),
  -- The first line of the first message from whoever started it, once one arrives.
  purpose TEXT,
  -- The size of transcript.jsonl as the host last wrote it.
  transcript_bytes INTEGER NOT NULL DEFAULT 0,
  -- Set when it was retired: it never runs again, its name is free and its directory is removed; its records stay.
  retired_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS trajectories_name ON trajectories (name) WHERE retired_at IS NULL;
CREATE INDEX IF NOT EXISTS trajectories_name_index ON trajectories (name_index);
CREATE TABLE IF NOT EXISTS budgets (
  trajectory_id TEXT PRIMARY KEY REFERENCES trajectories(id),
  usd REAL CHECK (usd >= 0),
  responses INTEGER CHECK (responses >= 0),
  baseline_usd REAL NOT NULL,
  baseline_responses INTEGER NOT NULL,
  baseline_unknown INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  warned_usd INTEGER NOT NULL DEFAULT 0,
  warned_responses INTEGER NOT NULL DEFAULT 0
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
  -- The sha256 of the JSON of the payload handed to the provider's SDK, when the SDK's payload hook fired.
  wire_sha256 TEXT,
  -- The host's estimate of the stack's size in tokens.
  context_tokens INTEGER NOT NULL,
  stop_reason TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
-- New host readings become part of the editable stack after dispatch. Older inference rows remain transient.
CREATE TABLE IF NOT EXISTS retained_readings (
  inference_id INTEGER PRIMARY KEY REFERENCES inferences(id)
);
-- The exact workspace context observations of each inference (absent for older records).
CREATE TABLE IF NOT EXISTS ambient_contexts (
  inference_id INTEGER PRIMARY KEY REFERENCES inferences(id),
  snapshot TEXT NOT NULL
);
-- Each entry, by its seq in the trajectory's transcript, that the stack before the version's adoption carried and the
-- version does not.
CREATE TABLE IF NOT EXISTS dropped_entries (
  stack_version_id INTEGER NOT NULL REFERENCES stack_versions(id),
  seq INTEGER NOT NULL,
  PRIMARY KEY (stack_version_id, seq)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  dir TEXT NOT NULL,
  parent_id INTEGER REFERENCES tasks(id),
  status TEXT NOT NULL CHECK (status IN ('draft', 'ready', 'closed')),
  created_by TEXT REFERENCES trajectories(id),
  created_at TEXT NOT NULL,
  -- The creator's latest entry and the task it was focused on when it created this one.
  source_entry_id TEXT,
  source_task_id INTEGER REFERENCES tasks(id),
  -- task.md in dir as the host last read it, kept current while the task is not closed: its revision (NULL: no file), its
  -- modification time, its line count, and its front matter as JSON (NULL: none, or it does not parse).
  description_revision TEXT,
  description_changed_at TEXT,
  description_lines INTEGER,
  meta TEXT
);
CREATE TABLE IF NOT EXISTS deadline_events (
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT REFERENCES trajectories(id),
  task_id INTEGER REFERENCES tasks(id),
  deadline TEXT,
  changed_by TEXT REFERENCES trajectories(id),
  source_entry_id TEXT,
  script_call_id INTEGER REFERENCES script_calls(id),
  created_at TEXT NOT NULL,
  CHECK ((trajectory_id IS NULL) != (task_id IS NULL))
);
CREATE INDEX IF NOT EXISTS deadline_by_trajectory ON deadline_events (trajectory_id, id);
CREATE INDEX IF NOT EXISTS deadline_by_task ON deadline_events (task_id, id);
CREATE VIEW IF NOT EXISTS deadlines AS
  SELECT * FROM deadline_events WHERE id IN (SELECT max(id) FROM deadline_events GROUP BY trajectory_id, task_id);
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
  -- line of the sender's monitor or service command_id; note: a host fact, about command_id when set (its exit);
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
  created_at TEXT NOT NULL,
  -- A JSON array of exact references explicitly attached to a send.
  refs TEXT
);
CREATE TABLE IF NOT EXISTS commands (
  -- Every Bash launch. The id is the command's handle; pgid is its process group, the pid of its shell, once it
  -- runs. background: a monitor call; steer_lines: its stdout lines wake its trajectory. A mismatch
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
CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY,
  body TEXT NOT NULL,
  -- Original subject and supporting references, if supplied; parsed references are links from observation:<id>.
  subject TEXT,
  refs TEXT NOT NULL,
  author_id TEXT REFERENCES trajectories(id),
  -- Latest inference and focused task at recording time. For scripts the inference is context, not a causal claim.
  context_inference_id INTEGER REFERENCES inferences(id),
  focused_task_id INTEGER REFERENCES tasks(id),
  source_entry_id TEXT,
  script_call_id INTEGER REFERENCES script_calls(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS observations_author ON observations (author_id, id);
CREATE TABLE IF NOT EXISTS script_calls (
  -- Operations called by a script a trajectory launched, attributed to that trajectory, and the human's calls of
  -- operations agents made (trajectory_id NULL). No model saw them, so they are not transcript entries.
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT REFERENCES trajectories(id),
  name TEXT NOT NULL,
  arguments TEXT NOT NULL,
  result TEXT,
  is_error INTEGER,
  -- The calling trajectory's latest entry seq when the call began; -1 before its first entry or for the human.
  seq INTEGER NOT NULL,
  -- The run of an operation an agent made: its owner, file revision (call_id), exit and times.
  command_id INTEGER REFERENCES commands(id),
  created_at TEXT NOT NULL,
  -- The structured operation result, or the error it returned. Older calls have only result text.
  result_json TEXT
);
-- Each file agents made by convention, as the running host last found it: a view in instruments/, an operation or a
-- service (executables in operations/ and services/) of an agent's own directory, of a task directory or of the shared home. Of two
-- operations with one name the one found first (lower id) keeps it.
CREATE TABLE IF NOT EXISTS extension_files (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('view', 'operation', 'service')),
  -- An operation's file name without suffix; otherwise the file name.
  name TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  -- The agent whose directory holds it or that created its task, or the workspace for the shared home and the tasks
  -- the human created; NULL: a view of a task whose creator is retired.
  owner_id TEXT REFERENCES trajectories(id),
  task_id INTEGER REFERENCES tasks(id),
  revision TEXT NOT NULL,
  -- live, or refused for the reason in note; a service is running, waiting for the human (after a crash, a restore,
  -- a Stop of all work, the human's cancel, or a revision of the workspace's that never ran here), left by the human, stopped with its owner, exited, or failed for the reason in note.
  state TEXT NOT NULL,
  note TEXT,
  -- The fact that told its author of this revision's refusal or failure.
  fact_id INTEGER REFERENCES messages(id),
  -- A service's latest run.
  command_id INTEGER REFERENCES commands(id),
  found_at TEXT NOT NULL
);
-- Everything agents made, with its owner's name. A view whose failure on the human's page was told for its revision is
-- failed; a live operation or running service of a held owner is stopped.
CREATE VIEW IF NOT EXISTS extensions AS
SELECT f.id, f.kind, f.name, f.owner_id, o.name AS owner, f.task_id, f.path, f.revision,
  CASE
    WHEN f.kind = 'view' AND EXISTS (SELECT 1 FROM messages n WHERE n.kind = 'note' AND instr(n.body, 'The view ' || f.path || ' at revision ' || f.revision || ' failed') = 1) THEN 'failed'
    WHEN o.held = 1 AND f.state IN ('live', 'running') AND f.kind != 'view' THEN 'stopped'
    ELSE f.state
  END AS state,
  f.note, f.command_id, f.found_at
FROM extension_files f LEFT JOIN trajectories o ON o.id = f.owner_id;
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
-- Each agent woken by another agent's message that has sent it nothing since: debtor_id owes creditor_id a word.
CREATE TABLE IF NOT EXISTS debts (
  debtor_id TEXT NOT NULL REFERENCES trajectories(id),
  creditor_id TEXT NOT NULL REFERENCES trajectories(id),
  PRIMARY KEY (debtor_id, creditor_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS debts_by_creditor ON debts (creditor_id);
CREATE INDEX IF NOT EXISTS requests_by_sender ON messages (sender_id) WHERE is_request;
CREATE INDEX IF NOT EXISTS deliveries_by_trajectory ON deliveries (trajectory_id, entry_id);
CREATE INDEX IF NOT EXISTS deliveries_in_order ON deliveries (trajectory_id, message_id);
CREATE INDEX IF NOT EXISTS commands_by_state ON commands (state);
CREATE INDEX IF NOT EXISTS human_requests ON messages (id) WHERE is_request AND responder_id IS NULL;
CREATE INDEX IF NOT EXISTS inferences_by_trajectory ON inferences (trajectory_id);
CREATE INDEX IF NOT EXISTS messages_by_answers ON messages (answers);
CREATE INDEX IF NOT EXISTS entries_with_views ON entries (trajectory_id) WHERE role = 'assistant' AND instr(entry, char(96, 96, 96) || 'view') > 0;
CREATE INDEX IF NOT EXISTS messages_with_views ON messages (id) WHERE kind = 'message' AND instr(body, char(96, 96, 96) || 'view') > 0;
CREATE INDEX IF NOT EXISTS participation_by_task ON participation (task_id);
CREATE INDEX IF NOT EXISTS participation_active_by_trajectory ON participation (trajectory_id, task_id) WHERE left_at IS NULL;
CREATE INDEX IF NOT EXISTS focus_by_trajectory ON focus (trajectory_id);
CREATE INDEX IF NOT EXISTS focus_active_by_trajectory ON focus (trajectory_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS terminal_events (
  id INTEGER PRIMARY KEY,
  terminal_id TEXT NOT NULL REFERENCES terminals(id),
  -- NULL: the human, or for an ended event the host.
  actor TEXT REFERENCES trajectories(id),
  event TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_state_events (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  key TEXT NOT NULL,
  value TEXT CHECK (value IS NULL OR json_valid(value)),
  changed_by TEXT REFERENCES trajectories(id),
  source_entry_id TEXT,
  script_call_id INTEGER REFERENCES script_calls(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS task_state_key ON task_state_events (task_id, key, id);
CREATE VIEW IF NOT EXISTS task_state AS
  SELECT e.task_id, e.key, e.value, e.id AS revision, e.changed_by, e.created_at
  FROM task_state_events e
  WHERE e.value IS NOT NULL AND e.id = (SELECT max(r.id) FROM task_state_events r WHERE r.task_id=e.task_id AND r.key=e.key);
CREATE TABLE IF NOT EXISTS claims (
  id INTEGER PRIMARY KEY,
  resource TEXT NOT NULL,
  task_id INTEGER REFERENCES tasks(id),
  owner_id TEXT REFERENCES trajectories(id),
  source_entry_id TEXT,
  script_call_id INTEGER REFERENCES script_calls(id),
  acquired_at TEXT NOT NULL,
  released_at TEXT,
  released_by TEXT REFERENCES trajectories(id),
  release_reason TEXT CHECK (release_reason IN ('explicit', 'retired'))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_claim ON claims(resource) WHERE released_at IS NULL;
CREATE VIEW IF NOT EXISTS active_claims AS
  SELECT c.*, coalesce(t.name, 'human') AS owner FROM claims c LEFT JOIN trajectories t ON t.id=c.owner_id WHERE c.released_at IS NULL;

CREATE TABLE IF NOT EXISTS select_waits (
  trajectory_id TEXT PRIMARY KEY REFERENCES trajectories(id),
  mode TEXT NOT NULL CHECK (mode IN ('any','all')),
  events TEXT NOT NULL,
  deadline_ms INTEGER,
  armed_at TEXT NOT NULL
);

    CREATE TABLE IF NOT EXISTS coordination_runs (
      id INTEGER PRIMARY KEY,
      trajectory_id TEXT NOT NULL REFERENCES trajectories(id),
      host_id TEXT NOT NULL REFERENCES hosts(id),
      start_seq INTEGER NOT NULL,
      end_seq INTEGER,
      wake_ids TEXT NOT NULL CHECK (json_valid(wake_ids)),
      started_at TEXT NOT NULL,
      ended_at TEXT,
      aborted INTEGER CHECK (aborted IN (0, 1))
    );
    CREATE INDEX IF NOT EXISTS coordination_run_by_trajectory ON coordination_runs(trajectory_id, id);
    CREATE TABLE IF NOT EXISTS run_completions (
      run_id INTEGER PRIMARY KEY REFERENCES coordination_runs(id),
      outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure', 'cancelled', 'suspended', 'interrupted')),
      result TEXT NOT NULL CHECK (json_valid(result)),
      detail TEXT,
      metadata TEXT NOT NULL CHECK (json_valid(metadata))
    );


CREATE TABLE derived (schema_id INTEGER NOT NULL);
-- Each trajectory with itself and each of its ancestors, and the last seq of that ancestor's entries in its transcript
-- (NULL: all of them).
CREATE TABLE lineage (
  trajectory_id TEXT NOT NULL,
  ancestor_id TEXT NOT NULL,
  through_seq INTEGER,
  PRIMARY KEY (trajectory_id, ancestor_id)
) WITHOUT ROWID;
-- Each assistant entry's usage and its cost in USD, as in entry.
CREATE TABLE entry_usage (
  trajectory_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  cost REAL,
  PRIMARY KEY (trajectory_id, seq)
) WITHOUT ROWID;
-- Each trajectory's entry_usage summed, and the count of its assistant entries.
CREATE TABLE usage_totals (
  trajectory_id TEXT PRIMARY KEY,
  responses INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0
);
CREATE INDEX entries_by_role ON entries (trajectory_id, role, seq);
CREATE INDEX commands_by_call ON commands (call_id, trajectory_id);
CREATE INDEX commands_by_trajectory ON commands (trajectory_id);
CREATE INDEX commands_by_end ON commands (ended_at);
CREATE INDEX terminals_by_end ON terminals (ended_at);
-- Each entry's time and role, for reading the record by time.
CREATE TABLE entry_times (
  trajectory_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  at TEXT NOT NULL,
  role TEXT,
  PRIMARY KEY (trajectory_id, seq)
) WITHOUT ROWID;
CREATE INDEX entry_times_by_time ON entry_times (at);
CREATE INDEX entry_times_by_trajectory ON entry_times (trajectory_id, at);
-- The words of each entry a human reads, by the entry's rowid, for search: its text, thinking, commands and output.
CREATE VIRTUAL TABLE entry_text USING fts5(text, content='');
-- Each trajectory's transcript: its own entries plus its ancestors' entries through each fork cut.
CREATE VIEW transcript AS
SELECT l.trajectory_id, e.trajectory_id AS owner_id, e.seq, e.id AS entry_id, e.parent_id, e.type, e.role, e.source, e.stack_version_id, e.entry
FROM lineage l JOIN entries e ON e.trajectory_id = l.ancestor_id AND (l.through_seq IS NULL OR e.seq <= l.through_seq);
CREATE VIEW tool_calls AS
SELECT c.trajectory_id, c.seq AS call_seq, c.entry_id AS call_entry_id, json_extract(b.value, '$.id') AS call_id,
  json_extract(b.value, '$.name') AS name, json_extract(b.value, '$.arguments') AS arguments,
  r.seq AS result_seq, json_extract(r.entry, '$.message.isError') AS is_error, json_extract(r.entry, '$.message.content') AS result
FROM transcript c JOIN json_each(c.entry, '$.message.content') b ON json_extract(b.value, '$.type') = 'toolCall'
LEFT JOIN transcript r ON r.trajectory_id = c.trajectory_id AND r.role = 'toolResult'
  AND json_extract(r.entry, '$.message.toolCallId') = json_extract(b.value, '$.id')
WHERE c.role = 'assistant';
CREATE VIEW stack_messages AS
SELECT v.id AS stack_version_id, v.trajectory_id, CAST(m.key AS INTEGER) AS position, json_extract(m.value, '$.role') AS role, m.value AS message
FROM stack_versions v JOIN json_each(v.messages) m;
-- Spending ancestry is independent of transcript lineage.
CREATE INDEX budget_children ON trajectories(started_by);
CREATE VIEW budget_members AS
WITH RECURSIVE members(scope_id, trajectory_id) AS (
  SELECT trajectory_id, trajectory_id FROM budgets WHERE usd IS NOT NULL OR responses IS NOT NULL
  UNION ALL SELECT m.scope_id, t.id FROM members m JOIN trajectories t ON t.started_by = m.trajectory_id
) SELECT * FROM members;
CREATE VIEW budget_readings AS
SELECT b.trajectory_id, t.name, b.usd, b.responses,
  coalesce(sum(u.cost), 0) - b.baseline_usd AS spent,
  coalesce(sum(u.responses), 0) - b.baseline_responses AS completed,
  sum((SELECT count(*) FROM entry_usage e WHERE e.trajectory_id = m.trajectory_id AND e.cost IS NULL)) - b.baseline_unknown AS unknown
FROM budgets b JOIN trajectories t ON t.id=b.trajectory_id JOIN budget_members m ON m.scope_id=b.trajectory_id
JOIN usage_totals u ON u.trajectory_id=m.trajectory_id GROUP BY b.trajectory_id;
-- The editable stack of each inference, before ambient context and readings: stack version messages by position, then transcript entries
-- whose messages follow them, by seq.
CREATE VIEW inference_messages AS
SELECT i.id AS inference_id, i.trajectory_id, CAST(m.key AS INTEGER) AS position, NULL AS seq, json_extract(m.value, '$.role') AS role, m.value AS message
FROM inferences i JOIN stack_versions v ON v.id = i.stack_version_id JOIN json_each(v.messages) m
UNION ALL
SELECT i.id, i.trajectory_id, NULL, t.seq, t.role, t.entry
FROM inferences i JOIN stack_versions v ON v.id = i.stack_version_id JOIN transcript t ON t.trajectory_id = i.trajectory_id AND t.seq > v.base_seq AND t.seq <= i.through_seq;
-- Each trajectory's own model usage and cost, summed over its assistant entries (not its ancestors').
CREATE VIEW usage AS
SELECT t.id AS trajectory_id, t.name, u.responses, u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_write_tokens, u.cost
FROM trajectories t JOIN usage_totals u ON u.trajectory_id = t.id;
-- Each inference with its response's readings. The response is the trajectory's first assistant entry after the entry
-- the inference continued from, and not after the entry the next inference continued from; an inference that recorded
-- no response has none. seconds runs from dispatch to the response's entry.
CREATE VIEW inference_readings AS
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

INSERT INTO derived VALUES (-1799657385);
PRAGMA user_version = -1501401728;
