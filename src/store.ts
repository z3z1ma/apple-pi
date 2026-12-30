import { addressedDelivery } from "./message-routing.ts";
import { referenceRuleStore } from "./reference-rule-store.ts";
import { workObjectReader } from "./work-object-read.ts";
import { upgradeState } from "./state-upgrade.ts";
import { installCitations } from "./work-citations.ts";
import { checkAttachments, requireExpected } from "./revision-guards.ts";
import { contextAccounting, contextAccountingSchema } from "./context-accounting.ts";
import { contextRecoveries, recoverySchema } from "./context-recoveries.ts";
import { directionLedger } from "./direction-ledger.ts";
import { ideaReader } from "./idea-read.ts";
import { installTaskSummaries, taskSummaryReader } from "./task-summary-read.ts";
import { installSystemStates, systemStates } from "./session-system.ts";
import { installRecordHeaders, recordHeaders } from "./record-headers.ts";
import { installProgress, progress } from "./supervisor-progress.ts";
import { installRosterBudgets, rosterBudgetReader } from "./roster-budgets.ts";
import { installRoster, rosterReader } from "./roster-read.ts";
import {
  replyQuery,
  readEntries,
  readWindow,
  entryById,
  lastAssistantSeq,
  sessionRows,
  sessionMarker,
  sessionIdCheck,
  type WindowAt,
} from "./transcript-read.ts";
import { networkMailSchema, networkMailStore, migrateNetworkMail } from "./network-mail-store.ts";
import { transcriptReader } from "./network-mail-transcript.ts";
import { spawnReceipts } from "./network-spawn-store.ts";
import { currentPerson, readPeople } from "./people.ts";
import { personMail, personMailSchema, type MailPeople } from "./person-mail.ts";
import { messageWork } from "./message-work.ts";
import { decisionRoomStore, installDecisionRoom } from "./decision-room.ts";
import { decisionAnchors } from "./decision-anchors.ts";
import { decisionHistoryStore, installDecisionHistory } from "./decision-history.ts";
import { planApps, finishApps } from "./apps/upgrade.ts";
import { workerEventSchema, workerEvents } from "./apps/worker-event-store.ts";
import { appHistory } from "./apps/history.ts";
import { canvasSchema, canvasStore } from "./canvas-store.ts";
import { consultationSchema, consultationStore } from "./consultation-store.ts";
import { elicitationSchema, elicitationStore } from "./elicitation-store.ts";
import { usageHistory } from "./usage-history.ts";
import type { UsageGroup, UsagePeriod } from "./core/usage-history.ts";
import { decodeAttachment, type AttachmentInput } from "./attachments.ts";
import { validateAttachmentSelection, type Attachment } from "./core/attachments.ts";
import { migrateHumanRequests } from "./migrate-human-requests.ts";
import { claimsSchema, claimsStore, migrateClaims } from "./claims.ts";
import {
  catchUpSummary,
  readChatReplies,
  readReturns,
  workReturns,
  workReturn,
  workReturnsSchema,
} from "./work-returns.ts";
import { reportProjectionsSchema } from "./report-projections.ts";
import { coordinationProjectionsSchema, completionViews } from "./coordination-projections.ts";
import { baseDirectories, baseDirectorySchema } from "./base-directory.ts";
import { installDirectionScope } from "./direction-scope.ts";
import { taskWorkspaceSchema } from "./task-namespace.ts";
import { createTaskAccounting, taskAccountingSchema, taskReadingViews } from "./task-accounting.ts";
import { taskExecutionSchema, taskExecutionStore } from "./task-execution.ts";
import { createCoordinationDiagnostics, diagnosticsSchema } from "./diagnostics.ts";
import { taskCompletionSchema, taskCompletionStore } from "./task-completions.ts";
import type { ExplicitTaskOutcome } from "./core/task-outcome.ts";
import { selectSchema, selectStore, type Wait } from "./select.ts";
import { stateSchema, stateStore } from "./state-ledger.ts";
import { bareName, isAgentId } from "./core/trajectory-name.ts";
import { humanMark, inspection, readDetachments, readMarks } from "./inspection-reports.ts";
import type { AmbientSnapshot } from "./ambient.ts";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { authorizeRead } from "./sql-reader.ts";
/** @public Used by the external workspace harness. */
export { queryReadOnly } from "./sql-reader.ts";
import type { Message } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { validateBudget, type BudgetTarget, type BudgetReading } from "./budgets.ts";
import { canonicalReference, type Reference } from "./references.ts";
import type {
  Command,
  CompletionSummary,
  Inference,
  Source,
  StoredEntry,
  Task,
  TaskStatus,
} from "./browser-contract.ts";
export type { StoredEntry, Task, TaskStatus } from "./browser-contract.ts";

// The id and name of the owner of what the workspace keeps: the shared home and the tasks the human created. It is a
// trajectory row that never infers, takes no messages, is never retired and is in no list of agents.
export const WORKSPACE = "workspace";

export interface Trajectory {
  id: string;
  name: string;
  started_by: string | null;
  cwd: string;
  created_at: string;
  parent_id: string | null;
  parent_seq: number | null;
  model: string | null;
  effort: string | null;
  state: "running" | "idle";
  idle_wake_ms: number | null;
  idle_since: string | null;
  idle_last_wake_at: string | null;
  held: 0 | 1;
  held_by: string | null;
  name_index: number | null;
  purpose: string | null;
  retired_at: string | null;
}

export interface StackVersion {
  id: number;
  trajectory_id: string;
  base_seq: number;
  messages: Message[];
  origin: "start" | "fork" | "edit" | "rollback";
  note: string | null;
}

export type Description = Pick<Task, "description_revision" | "description_changed_at" | "description_lines" | "meta">;

export type MessageKind = "message" | "notice" | "watcher" | "note" | "interruption";

interface MessageRow extends MailPeople {
  humanRecipients?: string[];
  id: number;
  send_id: string | null;
  sender_id: string | null;
  task_id: number | null;
  kind: MessageKind;
  body: string;
  refs?: string | null;
  attachments?: string | null;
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

interface TaskMessage extends MailPeople {
  decision_id: number | null;
  dismissed_by_person_id?: string | null;
  dismissed_by_person_name?: string | null;
  id: number;
  kind: MessageRow["kind"];
  body: string;
  refs: string | null;
  attachments: string | null;
  answers: number | null;
  created_at: string;
  sender: string | null;
  responder: string | null;
  answered_by: number | null;
  dismissed_at: string | null;
  audience: { name: string; reason: Audience["reason"]; delivered: 0 | 1; wake: 0 | 1 | null }[];
}

export interface ExtensionFile {
  id: number;
  kind: "view" | "service";
  name: string;
  path: string;
  owner_id: string | null;
  task_id: number | null;
  revision: string;
  state: string;
  note: string | null;
  fact_id: number | null;
  command_id: number | null;
  found_at: string;
}

export interface Delivery extends MailPeople {
  id: number;
  kind: MessageKind;
  body: string;
  refs?: string | null;
  attachments?: string | null;
  command_id: number | null;
  // The process ID of command_id once it ran.
  pid: number | null;
  task_id: number | null;
  answers: number | null;
  sender: string | null;
  is_request: number;
  responder: string | null;
  network_sender?: string | null;
  chat_owner?: string | null;
  published?: number;
  advisor?: string | null;
  network_answers?: string | null;
  reason: Audience["reason"];
  wake: number;
}

function quiescenceResetTrigger(name: string, event: string, seed: string): string {
  return `CREATE TRIGGER IF NOT EXISTS ${name} ${event} BEGIN
    UPDATE tasks SET quiescent_since = NULL WHERE quiescent_since IS NOT NULL AND id IN (
      WITH RECURSIVE affected(id) AS (${seed}
        UNION SELECT t.parent_id FROM tasks t JOIN affected a ON a.id = t.id WHERE t.parent_id IS NOT NULL)
      SELECT id FROM affected);
  END;`;
}

// Keep historical backup records, stop values and transcript_bytes for existing databases.
const schema = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS reference_rules (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  revision INTEGER NOT NULL,
  rules TEXT NOT NULL
);
INSERT OR IGNORE INTO reference_rules VALUES (1, 0, '[]');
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
  -- Opt-in interval; baseline begins at idle entry or when the interval is changed.
  idle_wake_ms INTEGER CHECK (idle_wake_ms > 0),
  idle_since TEXT,
  idle_last_wake_at TEXT,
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
-- A creation-time lift is not a human-authored link. Keep the original execution and fork lineage.
CREATE TABLE IF NOT EXISTS detached_trajectories (
  trajectory_id TEXT PRIMARY KEY REFERENCES trajectories(id)
);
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
${contextAccountingSchema}
${recoverySchema}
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
  status TEXT NOT NULL CHECK (status IN ('draft', 'ready', 'blocked', 'closed')),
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
  meta TEXT,
  quiescent_since TEXT,
  quiescence_last_wake_at TEXT,
  quiescence_last_recipient TEXT REFERENCES trajectories(id),
  blocked_reason TEXT,
  blocked_refs TEXT,
  CHECK ((status = 'blocked' AND blocked_reason IS NOT NULL AND length(trim(blocked_reason)) > 0)
    OR (status != 'blocked' AND blocked_reason IS NULL AND blocked_refs IS NULL))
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
  status TEXT NOT NULL CHECK (status IN ('draft', 'ready', 'blocked', 'closed')),
  outcome TEXT,
  -- NULL: the human.
  changed_by TEXT REFERENCES trajectories(id),
  created_at TEXT NOT NULL,
  reason TEXT,
  refs TEXT,
  CHECK ((status = 'blocked' AND reason IS NOT NULL AND length(trim(reason)) > 0)
    OR (status != 'blocked' AND reason IS NULL AND refs IS NULL))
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
  -- line of the sender's pipe or service command_id; note: a host fact, about command_id when set (its exit);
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
  refs TEXT,
  -- Ordered JSON array of attachment IDs, if any.
  attachments TEXT
);
-- A human pass closes a request without sending a message or making an answer.
CREATE TABLE IF NOT EXISTS request_dismissals (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id),
  dismissed_at TEXT NOT NULL
);
-- Historical mail and its disposition remain immutable evidence. These decisions now own the response.
CREATE TABLE IF NOT EXISTS legacy_request_decisions (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id),
  decision_id INTEGER NOT NULL UNIQUE REFERENCES elicitations(id)
);
CREATE VIEW IF NOT EXISTS open_requests AS
  SELECT m.* FROM messages m WHERE m.is_request AND m.responder_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM request_dismissals d WHERE d.message_id = m.id)
    AND NOT EXISTS (SELECT 1 FROM messages a WHERE a.answers = m.id);
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mimeType TEXT NOT NULL,
  size INTEGER NOT NULL,
  bytes BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS commands (
  -- Every Bash launch. The id is the command's handle; pgid is its process group, the pid of its shell, once it
  -- runs. background: a pipe call; steer_lines: its stdout lines wake its trajectory. A mismatch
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
CREATE INDEX IF NOT EXISTS observations_subject ON observations(subject,id);
CREATE INDEX IF NOT EXISTS observations_author ON observations (author_id, id);
-- Non-transcript calls by scripts, including historical executable invocations.
CREATE TABLE IF NOT EXISTS script_calls (
  id INTEGER PRIMARY KEY,
  trajectory_id TEXT REFERENCES trajectories(id),
  name TEXT NOT NULL,
  arguments TEXT NOT NULL,
  result TEXT,
  is_error INTEGER,
  -- The calling trajectory's latest entry seq when the call began; -1 before its first entry or for the human.
  seq INTEGER NOT NULL,
  -- Older records link to a command for execution details.
  command_id INTEGER REFERENCES commands(id),
  created_at TEXT NOT NULL,
  -- The structured operation result, or the error it returned. Older calls have only result text.
  result_json TEXT
);
CREATE TABLE IF NOT EXISTS app_calls (
  script_call_id INTEGER PRIMARY KEY REFERENCES script_calls(id),
  app_id TEXT NOT NULL, path TEXT NOT NULL, revision TEXT NOT NULL, worker_run_id INTEGER
);
CREATE TABLE IF NOT EXISTS extension_files (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('view', 'service')),
  name TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  -- The agent whose directory holds it or that created its task, or the workspace for the shared home and the tasks
  -- the human created; NULL: a view of a task whose creator is retired.
  owner_id TEXT REFERENCES trajectories(id),
  task_id INTEGER REFERENCES tasks(id),
  revision TEXT NOT NULL,
  -- live; a service is running, waiting for the human (after a crash, a restore,
  -- a Stop of all work, the human's cancel, or a revision of the workspace's that never ran here), left by the human, stopped with its owner, exited, or failed for the reason in note.
  state TEXT NOT NULL,
  note TEXT,
  -- The fact that told its author of this revision's failure.
  fact_id INTEGER REFERENCES messages(id),
  -- A service's latest run.
  command_id INTEGER REFERENCES commands(id),
  found_at TEXT NOT NULL
);
-- Everything agents made, with its owner's name. A view whose failure on the human's page was told for its revision is
-- failed; a running service of a held owner is stopped.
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

CREATE INDEX IF NOT EXISTS participation_by_task ON participation (task_id);
CREATE INDEX IF NOT EXISTS participation_active_by_trajectory ON participation (trajectory_id, task_id) WHERE left_at IS NULL;
CREATE INDEX IF NOT EXISTS focus_by_trajectory ON focus (trajectory_id);
CREATE INDEX IF NOT EXISTS focus_active_by_trajectory ON focus (trajectory_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS app_trust (
  person TEXT NOT NULL,
  path TEXT NOT NULL,
  id TEXT NOT NULL,
  owner TEXT NOT NULL,
  revision TEXT NOT NULL,
  direct INTEGER NOT NULL,
  PRIMARY KEY(person, path)
);
CREATE TABLE IF NOT EXISTS deleted_apps (
  undo TEXT PRIMARY KEY,
  trajectory TEXT NOT NULL REFERENCES trajectories(id),
  name TEXT NOT NULL,
  revision TEXT NOT NULL,
  pinned INTEGER NOT NULL,
  deleted TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS terminal_events (
  id INTEGER PRIMARY KEY,
  terminal_id TEXT NOT NULL REFERENCES terminals(id),
  -- NULL: the human, or for an ended event the host.
  actor TEXT REFERENCES trajectories(id),
  event TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
${personMailSchema}${baseDirectorySchema}${taskWorkspaceSchema}${stateSchema}${claimsSchema}${selectSchema}${networkMailSchema}${diagnosticsSchema}${workerEventSchema}${taskAccountingSchema}${taskExecutionSchema}${taskCompletionSchema}${coordinationProjectionsSchema}${elicitationSchema}${consultationSchema}${canvasSchema}
-- Clear quiescence synchronously with activity, including ancestors, even if a scheduler
-- check sees only the state before and after a short run or membership change.
${quiescenceResetTrigger("quiescence_member_join", "AFTER INSERT ON participation WHEN NEW.left_at IS NULL", "SELECT NEW.task_id")}
${quiescenceResetTrigger("quiescence_member_leave", "AFTER UPDATE OF left_at ON participation WHEN OLD.left_at IS NOT NEW.left_at", "SELECT NEW.task_id")}
${quiescenceResetTrigger("quiescence_member_running", "AFTER UPDATE OF state ON trajectories WHEN OLD.state != 'running' AND NEW.state = 'running'", "SELECT task_id FROM participation WHERE trajectory_id = NEW.id AND left_at IS NULL")}
${quiescenceResetTrigger("quiescence_owned_run", "AFTER INSERT ON run_task_owners WHEN NEW.task_id IS NOT NULL", "SELECT NEW.task_id")}`;

// Shared by the full roster view and the scoped inference query.
const budgetColumns = `SELECT b.trajectory_id, t.name, b.usd, b.responses,
  coalesce(sum(u.cost), 0) - b.baseline_usd AS spent,
  coalesce(sum(u.responses), 0) - b.baseline_responses AS completed,
  sum((SELECT count(*) FROM entry_usage e WHERE e.trajectory_id = m.trajectory_id AND e.cost IS NULL)) - b.baseline_unknown AS unknown`;

// What is rebuilt from the record (rebuildDerived): a change here rebuilds it and never refuses a database.
const derived = `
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
${budgetColumns}
FROM budgets b JOIN trajectories t ON t.id=b.trajectory_id JOIN budget_members m ON m.scope_id=b.trajectory_id
JOIN usage_totals u ON u.trajectory_id=m.trajectory_id GROUP BY b.trajectory_id;
-- The editable stack of each inference, before ambient context and readings: stack version messages by position, then transcript entries
-- whose messages follow them, by seq.
CREATE VIEW inference_messages AS
SELECT i.id AS inference_id, i.trajectory_id, CAST(m.key AS INTEGER) AS position, NULL AS seq, json_extract(m.value, '$.role') AS role, m.value AS message
FROM inferences i JOIN stack_versions v ON v.id = i.stack_version_id JOIN json_each(v.messages) m
UNION ALL
SELECT i.id, i.trajectory_id, NULL, t.seq, t.role, t.entry
FROM inferences i JOIN stack_versions v ON v.id = i.stack_version_id JOIN transcript t ON t.trajectory_id = i.trajectory_id AND t.seq > v.base_seq AND t.seq <= i.through_seq
  WHERE t.stack_version_id=i.stack_version_id OR t.stack_version_id NOT IN (SELECT repair_version FROM context_recoveries);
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

// How a wrong word relates to the words that exist: their count and the three nearest, by edit distance and then by
// shared prefix, without regard to case.
export function nearestOf(word: string, candidates: string[]) {
  const a = word.toLowerCase();
  const rank = (candidate: string) => {
    const b = candidate.toLowerCase();
    let row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++)
        next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    let prefix = 0;
    while (prefix < a.length && a[prefix] === b[prefix]) prefix++;
    return { candidate, distance: row[b.length]!, prefix };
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

// Older upgrades converge on beforeApps. Only the host claim may advance
// beyond that format: it fences out old writers before moving files.
const recordFormat = 1937615924;
const beforeApps = 206847102;
const beforeMessageRefs = -784036270;
const beforeBudgets = -726817921;
const beforeObservationsAndDeadlines = -496260161;
const beforeRetainedReadings = 915295238;
const beforeTaskCoordination = -1683831077;
const beforeRunCompletions = -1069975186;
const beforeTaskSubstrate = -1501401728;
const beforePredicateNames = 314032386;
const beforeAttachments = 694417728;
const beforeAttentiveness = -590142963;
const beforeBlockedStatus = -282950918;
const beforeClosureRelease = 364188529;
const beforeElicitations = 1862499682;
const beforeSideThreads = -1728100590;
const beforeDismissals = 833866407;
const beforePeople = 1863730039;
const beforeNetworkMail = 1871948986;
const beforePeerDelivery = 1013296779;
const beforeScopedSharing = 489828055;
const beforeCanonicalWaits = 990866695;
const beforeDetach = -1072624592;
const beforeDecisionRequests = -1206185588;
// Each incompatible predecessor has exactly one upgrade path. Only disposable
// projections can be invalidated and rebuilt just because their SQL changed.
const recordUpgrades = new Map<number, (db: DatabaseSync, version: number) => void>([
  [-1071261106, migrateAdditive], // v0.5
  [-665897202, migrateAdditive], // v0.3–v0.4
  [232491506, migrateAdditive], // pipe rename
  [beforeMessageRefs, migrateDatabase],
  [beforeBudgets, migrateDatabase],
  [beforeObservationsAndDeadlines, migrateDatabase],
  [beforeRetainedReadings, migrateDatabase],
  [beforeTaskCoordination, migrateDatabase],
  [beforeRunCompletions, migrateDatabase],
  [beforeTaskSubstrate, migrateDatabase],
  [beforePredicateNames, migrateDatabase],
  [beforeAttachments, migrateDatabase],
  [beforeAttentiveness, migrateDatabase],
  [beforeBlockedStatus, migrateDatabase],
  [beforeClosureRelease, migrateDatabase],
  [beforeElicitations, migrateAdditive],
  [beforeSideThreads, migrateAdditive],
  [beforeDismissals, migrateAdditive],
  [beforePeople, migrateAdditive],
  [beforeNetworkMail, migrateAdditive],
  [beforePeerDelivery, migrateAdditive],
  [beforeScopedSharing, migrateAdditive],
  [beforeCanonicalWaits, migrateAdditive],
  [beforeDetach, migrateAdditive],
  [beforeDecisionRequests, migrateAdditive],
]);
const derivedId = createHash("sha256").update(derived).digest().readInt32BE(0);

// Indexes the searchable text of the entries the condition selects: the leaves a human reads as someone's words, a
// command or output, of every entry but system messages and the copies of task messages.
const searchable = (where: string) =>
  `INSERT INTO entry_text (rowid, text) SELECT e.rowid, (SELECT group_concat(j.value, char(10)) FROM json_tree(e.entry) j WHERE j.type = 'text'
     AND j.key IN ('text', 'thinking', 'content', 'command', 'message', 'note', 'title', 'body', 'query', 'stdout', 'stderr'))
   FROM entries e WHERE ${where} AND coalesce(e.role, '') <> 'system' AND NOT (e.type = 'custom_message' AND json_extract(e.entry, '$.details.task') IS NOT NULL)`;

// Drops whatever derived objects exist and makes them again from the record.
function rebuildDerived(db: DatabaseSync) {
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [, kind, name] of [...derived.matchAll(/CREATE (?:VIRTUAL )?(TABLE|VIEW|INDEX) (\w+)/g)].reverse())
      db.exec(`DROP ${kind} IF EXISTS ${name}`);
    db.exec(derived);
    db.exec(`
      INSERT INTO lineage WITH RECURSIVE up(trajectory_id, ancestor_id, through_seq) AS (
        SELECT id, id, NULL FROM trajectories WHERE id != 'workspace'
        UNION ALL
        SELECT u.trajectory_id, t.parent_id, min(coalesce(u.through_seq, t.parent_seq), t.parent_seq)
        FROM up u JOIN trajectories t ON t.id = u.ancestor_id WHERE t.parent_id IS NOT NULL)
      SELECT * FROM up;
      INSERT INTO entry_usage SELECT trajectory_id, seq, json_extract(entry, '$.message.usage.input'), json_extract(entry, '$.message.usage.output'),
        json_extract(entry, '$.message.usage.cacheRead'), json_extract(entry, '$.message.usage.cacheWrite'), json_extract(entry, '$.message.usage.cost.total')
      FROM entries WHERE role = 'assistant';
      INSERT INTO usage_totals SELECT t.id, count(u.seq), coalesce(sum(u.input_tokens), 0), coalesce(sum(u.output_tokens), 0), coalesce(sum(u.cache_read_tokens), 0),
        coalesce(sum(u.cache_write_tokens), 0), coalesce(sum(u.cost), 0)
      FROM trajectories t LEFT JOIN entry_usage u ON u.trajectory_id = t.id WHERE t.id != 'workspace' GROUP BY t.id;
      INSERT INTO entry_times SELECT trajectory_id, seq, json_extract(entry, '$.timestamp'), role FROM entries;
      ${searchable("1")};
      INSERT INTO derived VALUES (${derivedId});
      COMMIT;`);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// A state directory this host cannot use, with a message for the operator.
export class Refusal extends Error {}

// Widen the status CHECKs while retaining original table/row identities. With foreign keys disabled and legacy
// rename semantics, references in dependent objects keep pointing at the original name throughout the rebuild.
// Preserve explicit indexes and triggers attached to the rebuilt tables (DROP TABLE removes them).
function migrateBlockedStatus(db: DatabaseSync) {
  db.exec("PRAGMA legacy_alter_table = ON;");
  try {
    for (const table of ["tasks", "task_status"]) {
      const ddl = schema.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\n\\);`))![0];
      const attached = db
        .prepare(
          "SELECT sql FROM sqlite_schema WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL",
        )
        .all(table);
      const columns = db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((column) => column.name)
        .join(", ");
      db.exec(`${ddl.replace(`IF NOT EXISTS ${table}`, `new_${table}`)}
        INSERT INTO new_${table} (${columns}) SELECT ${columns} FROM ${table};
        DROP TABLE ${table};
        ALTER TABLE new_${table} RENAME TO ${table};`);
      for (const object of attached) db.exec(String(object.sql));
    }
  } finally {
    db.exec("PRAGMA legacy_alter_table = OFF;");
  }
}

// Upgrade pending waits once, never reinterpret an incoming call or rewrite
// immutable evidence. Only group children are events; filter payloads are opaque.
function upgradeWaits(db: DatabaseSync) {
  const upgradeRequest = migrateHumanRequests(db);
  const keys = new Map([
    ["agent_completion", "run_completion"],
    ["task_completion", "task_result"],
    ["task_execution", "task_control"],
    ["task_state", "state"],
    ["claim_release", "lock_release"],
    ["claim_available", "lock_available"],
  ]);
  function visit(events: Record<string, unknown>[]) {
    for (const event of events) {
      const group = event.any ?? event.all;
      if (Array.isArray(group)) {
        visit(group);
        continue;
      }
      upgradeRequest(event);
      for (const [old, name] of keys)
        if (Object.hasOwn(event, old)) {
          event[name] = event[old];
          delete event[old];
        }
      const filter = event.state;
      if (filter && typeof filter === "object" && "task" in filter) {
        Object.assign(filter, { scope: `task:${filter.task}` });
        Reflect.deleteProperty(filter, "task");
      }
    }
  }
  const update = db.prepare("UPDATE select_waits SET events=? WHERE trajectory_id=?");
  for (const row of db.prepare("SELECT trajectory_id,events FROM select_waits").all()) {
    const events = JSON.parse(String(row.events));
    visit(events);
    update.run(JSON.stringify(events), row.trajectory_id!);
  }
}

function upgradeProjections(db: DatabaseSync) {
  db.exec(`DROP VIEW IF EXISTS dependency_edges;
    DROP VIEW IF EXISTS claim_wait_blockers;
    DROP VIEW IF EXISTS claim_wait_resources;
    DROP VIEW IF EXISTS open_requests;
    DROP INDEX IF EXISTS entries_with_views;
    DROP INDEX IF EXISTS messages_with_views;`);
  db.exec(schema.slice(schema.indexOf("CREATE TABLE")));
  installDecisionHistory(db);
  upgradeWaits(db);
  upgradeState(db);
}

// Additive upgrades retain older records and refresh wait projections.
function migrateAdditive(db: DatabaseSync) {
  db.exec("BEGIN IMMEDIATE;");
  try {
    upgradeProjections(db);
    migrateNetworkMail(db);
    db.exec(`PRAGMA user_version = ${beforeApps}; COMMIT;`);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Only explicitly supported legacy schemas are eligible for upgrade. Never infer compatibility from table names.
function migrateDatabase(db: DatabaseSync, version: number) {
  // SQLite requires turning FK enforcement off before a transaction that rebuilds referenced tables.
  db.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;");
  try {
    if (version !== beforeBlockedStatus && version !== beforeClosureRelease) {
      if (version === beforeMessageRefs)
        db.exec("ALTER TABLE messages ADD COLUMN refs TEXT; ALTER TABLE script_calls ADD COLUMN result_json TEXT;");
      if (version !== beforeAttentiveness) db.exec("ALTER TABLE messages ADD COLUMN attachments TEXT;");
      db.exec(`ALTER TABLE trajectories ADD COLUMN idle_wake_ms INTEGER CHECK (idle_wake_ms > 0);
        ALTER TABLE trajectories ADD COLUMN idle_since TEXT;
        ALTER TABLE trajectories ADD COLUMN idle_last_wake_at TEXT;
        ALTER TABLE tasks ADD COLUMN quiescent_since TEXT;
        ALTER TABLE tasks ADD COLUMN quiescence_last_wake_at TEXT;
        ALTER TABLE tasks ADD COLUMN quiescence_last_recipient TEXT REFERENCES trajectories(id);
        DROP VIEW IF EXISTS process_status;`);
      if (version !== beforeAttentiveness) migrateClaims(db);
    }
    db.exec("DROP VIEW IF EXISTS task_overview; DROP VIEW IF EXISTS dependency_edges;");
    db.exec("DROP VIEW IF EXISTS process_status; DROP VIEW IF EXISTS task_ownership;");
    if (version !== beforeClosureRelease) migrateBlockedStatus(db);
    // Remaining changes are additive CREATE IF NOT EXISTS statements. Use the canonical definitions, with
    // the journal/foreign-key pragmas outside the transaction.
    upgradeProjections(db);
    if (db.prepare("PRAGMA foreign_key_check").get()) throw new Error("Foreign key violation during schema upgrade.");
    db.exec(`PRAGMA user_version = ${beforeApps}; COMMIT;`);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}

// Gives the schema to an empty database, upgrades known versions and refuses unknown record schemas.
function openDatabase(path: string) {
  const db = new DatabaseSync(path);
  // The previous host may just have died, leaving WAL recovery on another connection.
  db.exec("PRAGMA busy_timeout=5000");
  try {
    const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
    const empty = version === 0 && !db.prepare("SELECT 1 FROM sqlite_schema").get();
    if (!empty && ![recordFormat, beforeApps].includes(version)) {
      const upgrade = recordUpgrades.get(version);
      if (!upgrade)
        throw new Refusal(
          `${path} uses an unsupported Apple Pi record format (${version}). Keep the workspace intact and open it with a compatible build. To start separately, set APPLE_PI_STATE_DIR to another directory.`,
        );
      upgrade(db, version);
    }
    db.exec(schema);
    if (empty) db.exec(`PRAGMA user_version = ${recordFormat}`);
    const built =
      db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'derived'").get() &&
      db.prepare("SELECT schema_id FROM derived").get()?.schema_id;
    if (built !== derivedId) rebuildDerived(db);
    // Additive query indexes, independent of record and derived schema versions.
    db.exec(`CREATE INDEX IF NOT EXISTS messages_by_task ON messages (task_id) WHERE task_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS inferences_by_time ON inferences (created_at, id);
      CREATE INDEX IF NOT EXISTS inferences_by_version ON inferences (trajectory_id, stack_version_id);
      CREATE INDEX IF NOT EXISTS inferences_by_sequence ON inferences (trajectory_id, through_seq);
      CREATE INDEX IF NOT EXISTS entries_written ON entries (trajectory_id)
        WHERE source != 'human' AND type NOT IN ('model_change', 'thinking_level_change') AND coalesce(role, '') != 'system';
      CREATE INDEX IF NOT EXISTS response_times_by_time ON entry_times (at, trajectory_id, seq) WHERE role='assistant';
      CREATE INDEX IF NOT EXISTS coordination_runs_by_start ON coordination_runs (trajectory_id, start_seq, id);
      CREATE INDEX IF NOT EXISTS coordination_runs_by_time ON coordination_runs (started_at, id);`);
    // Not 0x10002: that also counts tables with no index, and the search index's table, counted while small, is then
    // scanned on every merge as it grows.
    db.exec(`CREATE INDEX IF NOT EXISTS idle_attention ON trajectories(created_at) WHERE retired_at IS NULL AND idle_wake_ms IS NOT NULL;
      CREATE INDEX IF NOT EXISTS stacks_by_agent ON stack_versions(trajectory_id);
      CREATE INDEX IF NOT EXISTS commands_view ON commands(trajectory_id) WHERE args IS NOT NULL;
      CREATE INDEX IF NOT EXISTS scripts_by_agent ON script_calls(trajectory_id);
      CREATE INDEX IF NOT EXISTS task_children ON tasks(parent_id);
      CREATE INDEX IF NOT EXISTS active_task_focus ON focus(task_id) WHERE ended_at IS NULL;
      CREATE INDEX IF NOT EXISTS task_spawns ON spawn_task_owners(task_id, trajectory_id);
      CREATE INDEX IF NOT EXISTS unknown_entry_cost ON entry_usage(trajectory_id) WHERE cost IS NULL;`);
    db.exec(workReturnsSchema);
    // The score runs on every view. Cover edits and failed calls: even their timestamps
    // sit beyond potentially large payloads on SQLite overflow pages.
    db.exec(`CREATE INDEX IF NOT EXISTS score_edits ON stack_versions (created_at, trajectory_id, base_seq, origin, note)
        WHERE origin IN ('edit', 'rollback');
      CREATE INDEX IF NOT EXISTS score_failures ON script_calls (created_at, trajectory_id, name)
        WHERE is_error AND trajectory_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS score_pending ON inferences (created_at) WHERE stop_reason IS NULL;
      CREATE INDEX IF NOT EXISTS score_responses ON entry_times (trajectory_id, at) WHERE role='assistant';
      CREATE INDEX IF NOT EXISTS score_entries ON entry_times (at, trajectory_id, seq);
      CREATE INDEX IF NOT EXISTS score_messages ON messages (created_at)
        WHERE kind='message' AND (sender_id IS NULL OR (is_request AND responder_id IS NULL));`);
    installTaskSummaries(db);
    installDirectionScope(db);
    installRecordHeaders(db);
    installSystemStates(db);
    installDecisionHistory(db);
    installDecisionRoom(db);
    db.exec(taskReadingViews);
    db.exec(completionViews);
    db.exec(reportProjectionsSchema);
    installRoster(db);
    installRosterBudgets(db);
    installProgress(db);
    installCitations(db);
    // Preserve the link's endpoints and legacy null trajectory author. Anonymous links stay anonymous.
    db.exec(`CREATE TABLE IF NOT EXISTS link_people (
      link_id INTEGER PRIMARY KEY REFERENCES links(id), person_id TEXT NOT NULL, person_name TEXT NOT NULL
    )`);
    db.exec("PRAGMA optimize=0x02; PRAGMA busy_timeout=0");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

const outputPaths = (dir: string, id: number) => ({
  stdout: join(dir, String(id), "stdout"),
  stderr: join(dir, String(id), "stderr"),
});

// Bound both ends of the sequence index; its implicit rowid orders attempts at the same entry.
const retainedReadingsSql = `SELECT i.id, i.through_seq, i.readings FROM inferences i
  JOIN retained_readings r ON r.inference_id = i.id
  WHERE i.trajectory_id = ? AND i.id < ? AND i.through_seq BETWEEN ? AND ?
    AND (i.through_seq != ? OR i.stack_version_id >= ?) ORDER BY i.through_seq, i.id`;

type TrustedApp = { id: string; path: string; owner: string; revision: string; direct: number };
type DeletedApp = {
  undo: string;
  trajectory: string;
  name: string;
  revision: string;
  pinned: number;
  deleted: string;
};

export function openStore(path: string, writer?: DatabaseSync) {
  const people = readPeople();
  const db = writer ?? openDatabase(path);
  db.function("message_matches", { deterministic: true, directOnly: true }, (sender, person, id, body, query) =>
    [sender, person, `m${id}`, body].some(
      (value) => typeof value === "string" && value.toLowerCase().includes(String(query)),
    )
      ? 1
      : 0,
  );
  const headers = recordHeaders(db);
  const systemState = systemStates(db);
  const replayReadings = db.prepare(retainedReadingsSql);
  const mail = personMail(db, people);
  const networkMail = networkMailStore(db);
  const history = appHistory(path);
  const supervisor = progress(db);
  const contextGauge = contextAccounting(db);
  const recoveries = contextRecoveries(db);

  // The host appends entries, and accepts messages with their entire audience atomically.
  // Revisit only the tail since the last snapshot, never publishing an uncommitted cursor.
  // Cold counts use entries_written; adding a seq bound there would read every entry body.
  const written = `e.source != 'human' AND e.type NOT IN ('model_change', 'thinking_level_change') AND coalesce(e.role, '') != 'system'`;
  const countWritten = db.prepare(`SELECT count(*) AS n FROM entries e WHERE e.trajectory_id = ? AND ${written}`);
  const countAdded = db.prepare(
    `SELECT count(*) AS n FROM entries e WHERE e.trajectory_id = ? AND e.seq > ? AND ${written}`,
  );
  const latestText = replyQuery(db);
  type EntryFacts = {
    last_text: string | null;
    last_text_id: string | null;
    last_text_at: string | null;
    written: number;
  };
  const recorded = new Map<string, { seq: number; facts: EntryFacts }>();
  function lastReply(id: string, prior: { seq: number; facts: EntryFacts } | undefined) {
    const latest = latestText.get(id, prior?.seq ?? -1, Number.MAX_SAFE_INTEGER, 1);
    if (latest)
      return { last_text: String(latest.body), last_text_id: String(latest.entry), last_text_at: String(latest.at) };
    return {
      last_text: prior?.facts.last_text ?? null,
      last_text_id: prior?.facts.last_text_id ?? null,
      last_text_at: prior?.facts.last_text_at ?? null,
    };
  }
  function transcriptFacts(id: string, seq: number | null) {
    if (seq === null) return { last_text: null, last_text_id: null, last_text_at: null, written: 0 };
    const prior = recorded.get(id);
    if (prior?.seq === seq) return prior.facts;
    const facts = {
      ...lastReply(id, prior),
      written: prior ? prior.facts.written + Number(countAdded.get(id, prior.seq)!.n) : Number(countWritten.get(id)!.n),
    };
    if (!db.isTransaction) recorded.set(id, { seq, facts });
    return facts;
  }

  const humanEvents = db.prepare(`SELECT m.id, m.kind, m.created_at, coalesce(p.person_id, 'solo') AS author,
      NOT EXISTS (SELECT 1 FROM network_attribution WHERE message_id=m.id) AS local
    FROM deliveries d JOIN messages m ON m.id = d.message_id LEFT JOIN message_people p ON p.message_id=m.id
    WHERE d.trajectory_id = ? AND d.message_id > ? AND m.sender_id IS NULL AND ${addressedDelivery}
      AND (m.kind = 'message' OR (m.kind = 'note' AND m.body LIKE 'The human stopped %')) ORDER BY d.message_id`);
  type HumanFacts = { addressed: 0 | 1; human_stop_at: string | null; lastSent?: Record<string, number> };
  const delivered = new Map<string, { message: number; facts: HumanFacts }>();
  function humanFacts(id: string, message: number | null): HumanFacts {
    if (message === null) return { addressed: 0, human_stop_at: null };
    const prior = delivered.get(id);
    if (prior?.message === message) return prior.facts;
    const facts = readHumanEvents(id, prior?.message ?? 0, prior?.facts);
    if (!db.isTransaction) delivered.set(id, { message, facts });
    return facts;
  }
  function readHumanEvents(id: string, after: number, previous?: HumanFacts) {
    const facts: HumanFacts = { addressed: 0, human_stop_at: null, ...previous };
    for (const event of humanEvents.iterate(id, after)) {
      if (event.kind === "message") {
        facts.addressed = 1;
        // Keep only pointers in the roster. Never mutate an already published snapshot.
        if (event.local) facts.lastSent = { ...facts.lastSent, [String(event.author)]: Number(event.id) };
      } else facts.human_stop_at = String(event.created_at);
    }
    return facts;
  }

  type RosterRow = Pick<
    Trajectory,
    | "id"
    | "name"
    | "parent_seq"
    | "created_at"
    | "state"
    | "model"
    | "effort"
    | "cwd"
    | "held"
    | "purpose"
    | "idle_wake_ms"
    | "idle_since"
    | "idle_last_wake_at"
  > & {
    started_by: string | null;
    starter_retired: 0 | 1;
    parent: string | null;
    last_seq: number | null;
    last_entry_at: string | null;
    deadline: string | null;
    inference: Inference | null;
    last_text: string | null;
    last_text_id: string | null;
    last_text_at: string | null;
    pending: number;
    written: number;
    addressed: 0 | 1;
    lastSent?: Record<string, number>;
    cost: number;
    human_stop_at: string | null;
    pending_interruption: 0 | 1;
    pinned: boolean | null;
    detached: boolean;
    wait: Wait | null;
    last_completion: CompletionSummary | null;
  };
  const trajectorySummaries = rosterReader<RosterRow>(
    db,
    (filter) => `WITH latest AS (
               SELECT t.*, t.rowid AS insertion_order, (SELECT max(i.id) FROM inferences i WHERE i.trajectory_id = t.id) AS inference_id,
                 (SELECT max(e.seq) FROM entries e WHERE e.trajectory_id = t.id) AS last_seq
               FROM trajectories t WHERE t.retired_at IS NULL AND t.id != 'workspace' AND t.id NOT IN (SELECT trajectory_id FROM supervisors) ${filter})
             SELECT l.id, l.name, l.parent_seq, l.created_at, l.state, l.idle_wake_ms, l.idle_since, l.idle_last_wake_at, l.model, l.effort, l.cwd, l.held, l.purpose,
               IIF(s.retired_at IS NULL, s.name, NULL) AS started_by, s.retired_at IS NOT NULL AS starter_retired,
               IIF(p.retired_at IS NULL, p.name, NULL) AS parent, l.last_seq,
               e.at AS last_entry_at,
               (SELECT relation FROM links WHERE ${humanMark} AND to_agent=l.id AND relation IN ('pinned','unpinned') ORDER BY id DESC LIMIT 1) AS pin,
               IIF(l.id IN (SELECT trajectory_id FROM detached_trajectories), 'detached',
                 (SELECT relation FROM links WHERE ${humanMark} AND to_agent=l.id AND relation IN ('detached','lifted','nested') ORDER BY id DESC LIMIT 1)) AS detachment,
               w.mode, w.events, w.deadline_ms, w.armed_at,
               (SELECT deadline FROM deadline_events WHERE trajectory_id=l.id ORDER BY id DESC LIMIT 1) AS deadline,
               IIF(i.id IS NULL, NULL, json_object('id', i.id, 'leaf_entry_id', i.leaf_entry_id, 'model', i.model, 'effort', i.effort, 'readings', i.readings,
                 'stop_reason', i.stop_reason, 'error', i.error, 'created_at', i.created_at)) AS inference,
               (SELECT count(*) FROM deliveries d WHERE d.trajectory_id = l.id AND d.entry_id IS NULL AND d.wake) AS pending,
               (SELECT max(d.message_id) FROM deliveries d WHERE d.trajectory_id = l.id) AS last_message,
               (SELECT u.cost FROM usage_totals u WHERE u.trajectory_id = l.id) AS cost,
               (SELECT json_object('runId', cast(r.id AS TEXT), 'outcome', c.outcome, 'completedAt', r.ended_at)
                FROM coordination_runs r JOIN run_completions c ON c.run_id = r.id
                WHERE r.trajectory_id = l.id ORDER BY r.id DESC LIMIT 1) AS last_completion,
               EXISTS (SELECT 1 FROM deliveries d JOIN messages m ON m.id = d.message_id WHERE d.trajectory_id = l.id AND d.entry_id IS NULL AND m.kind = 'interruption') AS pending_interruption
             FROM latest l LEFT JOIN trajectories s ON s.id = l.started_by LEFT JOIN trajectories p ON p.id = l.parent_id
             LEFT JOIN select_waits w ON w.trajectory_id=l.id
             LEFT JOIN inferences i ON i.id = l.inference_id LEFT JOIN entry_times e ON e.trajectory_id = l.id AND e.seq = l.last_seq
             ORDER BY l.created_at, l.insertion_order`,
    ({ last_message, pin, detachment, mode, events, deadline_ms, armed_at, ...row }) => {
      const { addressed, human_stop_at, lastSent } = humanFacts(row.id, last_message);
      const inference = row.inference === null ? null : (JSON.parse(row.inference) as Inference);
      return {
        ...row,
        pinned: pin === null ? null : pin === "pinned",
        detached: detachment === "detached" || detachment === "lifted",
        wait: mode === null ? null : { trajectory_id: row.id, mode, events, deadline_ms, armed_at },
        ...transcriptFacts(row.id, row.last_seq),
        addressed,
        ...(lastSent && { lastSent }),
        human_stop_at: inference && [null, "toolUse", "aborted"].includes(inference.stop_reason) ? human_stop_at : null,
        inference,
        last_completion: row.last_completion === null ? null : (JSON.parse(row.last_completion) as CompletionSummary),
      };
    },
  );

  // Work inside an open transaction joins it.
  function transaction<T>(work: () => T): T {
    if (db.isTransaction) return work();
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  const claims = claimsStore(db, transaction);
  const diagnostics = createCoordinationDiagnostics(db);
  const accounting = createTaskAccounting(db);

  // Attach a scope with a baseline of recorded usage. Adjustments keep that baseline (even if disabled).
  function setBudget(id: string, target: BudgetTarget) {
    validateBudget(target);
    transaction(() => {
      const baseline = db
        .prepare(`WITH RECURSIVE tree(id) AS (SELECT ? UNION ALL SELECT t.id FROM tree JOIN trajectories t ON t.started_by=tree.id)
        SELECT coalesce(sum(u.cost),0) AS usd, coalesce(sum(u.responses),0) AS responses,
          coalesce(sum((SELECT count(*) FROM entry_usage e WHERE e.trajectory_id=tree.id AND e.cost IS NULL)),0) AS unknown
        FROM tree JOIN usage_totals u ON u.trajectory_id=tree.id`)
        .get(id)!;
      db.prepare(`INSERT INTO budgets (trajectory_id, usd, responses, baseline_usd, baseline_responses, baseline_unknown, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(trajectory_id) DO UPDATE SET usd=excluded.usd, responses=excluded.responses,
        warned_usd=CASE WHEN budgets.usd IS excluded.usd THEN budgets.warned_usd ELSE 0 END,
        warned_responses=CASE WHEN budgets.responses IS excluded.responses THEN budgets.warned_responses ELSE 0 END`).run(
        id,
        target.usd ?? null,
        target.responses ?? null,
        baseline.usd!,
        baseline.responses!,
        baseline.unknown!,
        now(),
      );
    });
  }

  const hasBudgets = db.prepare("SELECT 1 FROM budgets WHERE usd IS NOT NULL OR responses IS NOT NULL LIMIT 1");
  function budgetReadings(id: string, inFlight: ReadonlySet<string> = new Set()) {
    if (!hasBudgets.get()) return [];
    // Walk up spending ancestry first. Filtering the grouped budget_readings view
    // instead expands *every* enabled subtree, even for an unrelated trajectory.
    const rows = db
      .prepare(`WITH RECURSIVE ancestors(id) AS (
      SELECT ? UNION ALL SELECT t.started_by FROM ancestors a JOIN trajectories t ON t.id=a.id WHERE t.started_by IS NOT NULL
    ), members(scope_id, trajectory_id) AS (
      SELECT a.id, a.id FROM ancestors a JOIN budgets b ON b.trajectory_id=a.id WHERE b.usd IS NOT NULL OR b.responses IS NOT NULL
      UNION ALL SELECT m.scope_id, t.id FROM members m JOIN trajectories t ON t.started_by=m.trajectory_id
    ) ${budgetColumns}, sum(m.trajectory_id IN (SELECT value FROM json_each(?))) AS in_flight
    FROM members m CROSS JOIN budgets b ON b.trajectory_id=m.scope_id
    CROSS JOIN trajectories t ON t.id=b.trajectory_id CROSS JOIN usage_totals u ON u.trajectory_id=m.trajectory_id
    GROUP BY b.trajectory_id ORDER BY b.trajectory_id`)
      .all(id, JSON.stringify([...inFlight]));
    return rows.map((row) => ({ ...row }) as BudgetReading);
  }

  const rosterBudgets = rosterBudgetReader(db);

  // Whether a query returns a row, read on this connection: it is compiled under an authorizer that lets it only read
  // and runs with query_only set, so it can change nothing.
  function holds(sql: string, params: SQLInputValue[]) {
    db.setAuthorizer(authorizeRead);
    let statement;
    try {
      statement = db.prepare(sql);
    } finally {
      db.setAuthorizer(null);
    }
    db.exec("PRAGMA query_only = ON");
    try {
      return statement.get(...params) !== undefined;
    } finally {
      db.exec("PRAGMA query_only = OFF");
    }
  }

  const agentMarks = (ids: string[], on: string, off: string) => readMarks(db, ids, on, off);
  const agentDetachments = (ids: string[]) => readDetachments(db, ids);

  // Resolve inherited browser links under a detached record's own name without
  // changing authorship for evidence or permissions.
  function detachedEntry(trajectory: string, id: string) {
    const t = record(trajectory);
    if (!t?.parent_id || !agentDetachments([t.id]).get(t.id)) return;
    const row = db.prepare("SELECT seq FROM transcript WHERE trajectory_id = ? AND entry_id = ?").get(t.id, id.trim());
    if (row) return { trajectory: t.name, id: t.id, retired_at: t.retired_at, seq: Number(row.seq) };
    return;
  }

  // The agents that are not retired.
  const trajectories = () =>
    db
      .prepare("SELECT * FROM trajectories WHERE retired_at IS NULL AND id != 'workspace' ORDER BY created_at")
      .all() as unknown as Trajectory[];
  // Local-only operations accept the exact qualified addresses returned by peers,
  // but never reinterpret another host's name as a local agent.
  let localPrefix: string | undefined;
  let canonicalAddress = (value: string) => value.trim();
  // A record is read by immutable id, retired or not, or by a name held now.
  function record(key: string) {
    const qualified = key.includes("/");
    if (qualified) {
      key = canonicalAddress(key);
      if (!localPrefix || !key.startsWith(localPrefix)) return;
      key = key.slice(localPrefix.length);
    }
    const agent = bareName(key);
    if (qualified && agent === "workspace") return;
    return db
      .prepare(
        `SELECT * FROM trajectories WHERE id = ?1 OR (name = ?2 AND retired_at IS NULL AND id != 'workspace') ORDER BY id = ?1 DESC LIMIT 1`,
      )
      .get(isAgentId(agent) ? agent.toLowerCase() : key, agent) as unknown as Trajectory | undefined;
  }
  const trajectory = (name: string) => {
    const found = record(name);
    return found?.retired_at || found?.id === "workspace" ? undefined : found;
  };
  const idOf = (key: string) => record(key)?.id ?? null;

  const actorId = (name: string) => (name === "human" ? null : name === WORKSPACE ? WORKSPACE : trajectory(name)!.id);

  const latestStack = db.prepare(
    "SELECT max(id) AS id FROM stack_versions WHERE trajectory_id = ? AND id NOT IN (SELECT repair_version FROM context_recoveries)",
  );
  const latestStackVersionId = (trajectoryId: string) => latestStack.get(trajectoryId)!.id as number;

  function stackVersion(id: number): StackVersion {
    const row = db
      .prepare("SELECT id, trajectory_id, base_seq, messages, origin, note FROM stack_versions WHERE id = ?")
      .get(id) as any;
    return { ...row, messages: JSON.parse(row.messages) };
  }

  function addStackVersion(version: Omit<StackVersion, "id">) {
    return transaction(() => {
      const createdAt = now();
      const id = Number(
        db
          .prepare(
            "INSERT INTO stack_versions (trajectory_id, base_seq, messages, origin, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .run(
            version.trajectory_id,
            version.base_seq,
            JSON.stringify(version.messages),
            version.origin,
            version.note,
            createdAt,
          ).lastInsertRowid,
      );
      headers.stack.run(
        id,
        version.trajectory_id,
        version.base_seq,
        version.messages.length,
        version.origin,
        version.note,
        createdAt,
      );
      return id;
    });
  }

  function addLink(link: {
    from: Reference;
    relation: string;
    to: Reference;
    note: string | null;
    author_id: string | null;
    source_entry_id: string | null;
    script_call_id: number | null;
  }) {
    const { from, to } = link;
    // Keep historical nested decisions readable, but never let an old client undo a detachment.
    if (
      link.author_id === null &&
      from.kind === "human" &&
      link.relation === "nested" &&
      to.kind === "trajectory" &&
      to.revision === null &&
      to.fragment === null
    )
      throw new Error("Detaching an agent is permanent.");
    return Number(
      db
        .prepare(
          `INSERT INTO links (from_ref, relation, to_ref, note, author_id, source_entry_id, script_call_id, created_at, from_kind, from_key, from_agent, from_revision, from_fragment, to_kind, to_key, to_agent, to_revision, to_fragment)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          from.ref,
          link.relation,
          to.ref,
          link.note,
          link.author_id,
          link.source_entry_id,
          link.script_call_id,
          now(),
          from.kind,
          from.key,
          from.agent,
          from.revision,
          from.fragment,
          to.kind,
          to.key,
          to.agent,
          to.revision,
          to.fragment,
        ).lastInsertRowid,
    );
  }

  function recordEntryUsage(trajectoryId: string, seq: number, entry: SessionEntry) {
    if (entry.type === "message" && entry.message.role === "assistant") {
      // Historical persisted messages may omit usage fields despite the current SDK type.
      const {
        input = null,
        output = null,
        cacheRead = null,
        cacheWrite = null,
        cost,
      } = (entry.message.usage ?? {}) as Partial<typeof entry.message.usage>;
      const usage = [input, output, cacheRead, cacheWrite, cost?.total ?? null];
      db.prepare("INSERT INTO entry_usage VALUES (?, ?, ?, ?, ?, ?, ?)").run(trajectoryId, seq, ...usage);
      db.prepare(
        `UPDATE usage_totals SET responses = responses + 1, input_tokens = input_tokens + coalesce(?, 0), output_tokens = output_tokens + coalesce(?, 0),
               cache_read_tokens = cache_read_tokens + coalesce(?, 0), cache_write_tokens = cache_write_tokens + coalesce(?, 0), cost = cost + coalesce(?, 0) WHERE trajectory_id = ?`,
      ).run(...usage, trajectoryId);
    }
  }

  function attachEntry(trajectoryId: string, entry: SessionEntry) {
    const messageId =
      entry.type === "custom_message" ? (entry.details as { messageId?: number } | undefined)?.messageId : undefined;
    if (messageId !== undefined)
      db.prepare("UPDATE deliveries SET entry_id = ? WHERE message_id = ? AND trajectory_id = ?").run(
        entry.id,
        messageId,
        trajectoryId,
      );
    // The entry holding a command's result: the tool result of a foreground call, the exit note of a background one.
    const resultOf =
      entry.type === "message" && entry.message.role === "toolResult"
        ? db
            .prepare("SELECT id FROM commands WHERE trajectory_id = ? AND call_id = ? AND background = 0")
            .get(trajectoryId, entry.message.toolCallId)
        : messageId !== undefined
          ? db.prepare("SELECT command_id AS id FROM messages WHERE id = ? AND kind = 'note'").get(messageId)
          : undefined;
    if (resultOf?.id != null)
      db.prepare("UPDATE commands SET fork_entry_id = ? WHERE id = ? AND mismatch = 1 AND fork_entry_id IS NULL").run(
        entry.id,
        resultOf.id as number,
      );
  }

  type NewTrajectory = { detach?: boolean } & Pick<Trajectory, "id" | "name" | "started_by" | "cwd"> &
    Partial<Pick<Trajectory, "parent_id" | "parent_seq" | "model" | "effort" | "held" | "held_by" | "name_index">>;

  function insertTrajectory(trajectory: NewTrajectory) {
    db.prepare(
      "INSERT INTO trajectories (id, name, started_by, cwd, created_at, idle_since, parent_id, parent_seq, model, effort, held, held_by, name_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      trajectory.id,
      trajectory.name,
      trajectory.started_by,
      trajectory.cwd,
      now(),
      now(),
      trajectory.parent_id ?? null,
      trajectory.parent_seq ?? null,
      trajectory.model ?? null,
      trajectory.effort ?? null,
      trajectory.held ?? 0,
      trajectory.held_by ?? null,
      trajectory.name_index ?? null,
    );
  }

  type NewMessage = Omit<MessageRow, "id" | "created_at">;

  function attachmentPurpose(ids: string | null | undefined) {
    const attachments = ids ? (JSON.parse(ids) as string[]) : [];
    return attachments.length ? `Attached ${attachments.length} ${attachments.length === 1 ? "file" : "files"}` : "";
  }

  function deliverMessage(id: number, message: NewMessage, audience: Audience[]) {
    // A retired agent and the workspace are written to by nothing.
    const insert = db.prepare(
      "INSERT OR IGNORE INTO deliveries (message_id, trajectory_id, reason, wake) SELECT ?, id, ?, ? FROM trajectories WHERE id = ? AND retired_at IS NULL AND id != 'workspace'",
    );
    for (const { trajectory_id, reason, wake } of audience) insert.run(id, reason, wake ? 1 : 0, trajectory_id);
    if (message.kind !== "message") return;
    const purpose = message.body.trimStart().split("\n")[0] || attachmentPurpose(message.attachments);
    const setPurpose = db.prepare(
      "UPDATE trajectories SET purpose = ? WHERE id = ? AND purpose IS NULL AND started_by IS ?",
    );
    for (const { trajectory_id, reason, wake } of audience)
      if (reason !== "participant" || wake) setPurpose.run(purpose, trajectory_id, message.sender_id);
  }

  // The Supervisor family delegates internally, but observes ordinary work via transcripts.
  function canMessage(sender: string | null, target: string | null) {
    return !target || !supervisor.isSupervisor(target) || (!!sender && supervisor.isSupervisor(sender));
  }

  function settleMessageDebts(message: NewMessage, audience: Audience[]) {
    // An agent's message pays its debts to its audience. A waking one opens each recipient's debt to it, unless it
    // answers a request or, other than a request, pays that recipient's debt.
    if (message.kind !== "message" || !message.sender_id || message.sender_id === WORKSPACE) return;
    const payDebt = db.prepare("DELETE FROM debts WHERE debtor_id = ? AND creditor_id = ?");
    const openDebt = db.prepare(
      "INSERT OR IGNORE INTO debts SELECT id, ?1 FROM trajectories WHERE id = ?2 AND id != ?1 AND retired_at IS NULL AND id != 'workspace'",
    );
    for (const { trajectory_id, wake } of audience) {
      // A waking handoff only expects a response if the reverse route exists.
      if (!canMessage(trajectory_id, message.sender_id)) continue;
      const paid = payDebt.run(message.sender_id, trajectory_id).changes;
      if (wake && message.answers === null && (!paid || message.is_request))
        openDebt.run(message.sender_id, trajectory_id);
    }
  }

  function endMessageHolds(message: NewMessage, audience: Audience[]) {
    // An owner, or the agent whose Stop holds it, writing to a trajectory or answering its request ends its hold.
    if (message.kind !== "message" || (!message.sender_id && currentPerson()?.role === "member")) return;
    const release = db.prepare(
      "UPDATE trajectories SET held = 0, held_by = NULL WHERE id = ?1 AND (?2 IS NULL OR held_by = ?2)",
    );
    for (const { trajectory_id, reason } of audience)
      if (reason !== "participant" && reason !== "closer") release.run(trajectory_id, message.sender_id);
  }

  function attachmentMetadata(id: string): Attachment | undefined {
    const row = db.prepare("SELECT id, name, mimeType, size FROM attachments WHERE id = ?").get(id) as unknown as
      | Attachment
      | undefined;
    return row && { ...row };
  }

  function validateAudience(message: NewMessage, audience: Audience[]) {
    if (message.kind !== "message") return;
    if (audience.some(({ trajectory_id }) => !canMessage(message.sender_id, trajectory_id)))
      throw new Error("Supervisor works in the background. Leave updates in your transcript instead of sending mail.");
    if (message.is_request && !canMessage(message.responder_id, message.sender_id))
      throw new Error("Supervisor cannot receive replies. Send a handoff instead or use elicit for a human decision.");
  }

  function validateMessage(message: NewMessage) {
    if (message.is_request && (!message.sender_id || !message.responder_id))
      throw new Error("Mail requests are between agents. Use elicit for human input.");
    if (message.answers !== null) mail.validateAnswer(message.answers, message.sender_id);
    if (message.attachments != null) validateAttachmentSelection(JSON.parse(message.attachments), attachmentMetadata);
  }

  function recordPeople(id: number, message: NewMessage) {
    mail.record(
      id,
      message.sender_id === null && (message.kind === "message" || message.kind === "notice"),
      message.humanRecipients ?? [],
    );
  }

  // Accepts one message with its audience and a link from it, by its sender, to each reference it cites. A send ID
  // that was already accepted returns the original message and records nothing.
  function acceptMessage(
    message: Omit<MessageRow, "id" | "created_at">,
    audience: Audience[],
    cites: Reference[] = [],
  ) {
    return transaction(() => {
      const existing = message.send_id
        ? (db.prepare("SELECT id FROM messages WHERE send_id = ?").get(message.send_id) as { id: number } | undefined)
        : undefined;
      if (existing) return { id: existing.id, accepted: false };
      validateAudience(message, audience);
      validateMessage(message);
      const id = Number(
        db
          .prepare(
            "INSERT INTO messages (send_id, sender_id, task_id, kind, body, is_request, responder_id, answers, command_id, created_at, refs, attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
            message.refs ?? null,
            message.attachments ?? null,
          ).lastInsertRowid,
      );
      recordPeople(id, message);
      deliverMessage(id, message, audience);
      settleMessageDebts(message, audience);
      const from = {
        ref: `message:${id}`,
        kind: "message",
        key: String(id),
        agent: null,
        revision: null,
        fragment: null,
      };
      for (const to of cites)
        addLink({
          from,
          relation: "cites",
          to,
          note: null,
          author_id: message.sender_id,
          source_entry_id: null,
          script_call_id: null,
        });
      endMessageHolds(message, audience);
      return { id, accepted: true };
    });
  }

  const elicitations = elicitationStore(db, transaction, (trajectory_id, body) => {
    acceptMessage(
      {
        send_id: null,
        sender_id: null,
        task_id: null,
        kind: "note",
        body,
        is_request: false,
        responder_id: null,
        answers: null,
      },
      [{ trajectory_id, reason: "to", wake: true }],
    );
    taskExecutionStore(db).defer(trajectory_id);
  });

  // End membership and only focus on this task. Preserve assignment and execution history.
  function releaseClosedTask(taskId: number, title: string, actor: string | null, summary: string, at: string) {
    elicitations.cancelTask(taskId);
    const audience = db
      .prepare(`SELECT trajectory_id FROM participation WHERE task_id=?1 AND left_at IS NULL
      UNION SELECT s.trajectory_id FROM spawn_task_owners s WHERE s.task_id=?1
        AND NOT EXISTS (SELECT 1 FROM released_spawn_task_owners x WHERE x.trajectory_id=s.trajectory_id)
        AND NOT EXISTS (SELECT 1 FROM focus f WHERE f.trajectory_id=s.trajectory_id)`)
      .all(taskId)
      .map((row): Audience => ({ trajectory_id: String(row.trajectory_id), reason: "participant", wake: false }));
    db.prepare("UPDATE participation SET left_at=? WHERE task_id=? AND left_at IS NULL").run(at, taskId);
    db.prepare(`UPDATE focus SET ended_at=?, end_seq=max(start_seq, (SELECT coalesce(max(e.seq), -1) FROM entries e WHERE e.trajectory_id=focus.trajectory_id))
      WHERE task_id=? AND ended_at IS NULL`).run(at, taskId);
    db.prepare(`INSERT OR IGNORE INTO released_spawn_task_owners
      SELECT trajectory_id, ? FROM spawn_task_owners WHERE task_id=?`).run(at, taskId);
    return acceptMessage(
      {
        send_id: null,
        sender_id: actor,
        task_id: taskId,
        kind: "notice",
        body: `${summary} Task ${taskId} “${title}” is closed; your participation or assignment has ended.`,
        is_request: false,
        responder_id: null,
        answers: null,
      },
      audience,
    ).id;
  }

  // Upgrade pre-release records without reopening tasks or rewriting completion history.
  if (!writer)
    transaction(() => {
      const stale = db
        .prepare(`SELECT id, title FROM tasks t WHERE status='closed' AND (
      EXISTS (SELECT 1 FROM participation p WHERE p.task_id=t.id AND p.left_at IS NULL) OR
      EXISTS (SELECT 1 FROM focus f WHERE f.task_id=t.id AND f.ended_at IS NULL) OR
      EXISTS (SELECT 1 FROM spawn_task_owners s WHERE s.task_id=t.id AND NOT EXISTS
        (SELECT 1 FROM released_spawn_task_owners x WHERE x.trajectory_id=s.trajectory_id)))`)
        .all();
      for (const task of stale) releaseClosedTask(Number(task.id), String(task.title), null, "Status closed.", now());
    });

  function checkTaskJoin(taskId: number, pickup: boolean, when?: { sql: string; params: SQLInputValue[] }) {
    const task = db.prepare("SELECT status FROM tasks WHERE id = ?").get(taskId);
    if (!task) throw new Error(`No task ${taskId}.`);
    if (task.status === "closed") throw new Error(`Task ${taskId} is closed; reopen it before joining.`);
    const occupied = db.prepare("SELECT 1 FROM participation WHERE task_id = ? AND left_at IS NULL").get(taskId);
    if (pickup && (occupied || task.status !== "ready"))
      throw new Error(`Task ${taskId} is not ready and unoccupied; nothing changed.`);
    if (when && !holds(when.sql, when.params))
      throw new Error(`Task ${taskId}: the condition returned no row; nothing changed.`);
  }

  function checkBlocker(status: TaskStatus, blocker?: { reason: string; refs: string[] }) {
    if (status === "blocked" && !blocker?.reason.trim()) throw new Error("A blocked task requires a nonblank reason.");
    if (status !== "blocked" && blocker !== undefined) throw new Error("Blocker metadata is only for blocked tasks.");
  }

  const taskCompletion = taskCompletionStore(db);
  const bases = baseDirectories(db);
  const rules = referenceRuleStore(db);
  return {
    path,
    ...supervisor,
    canMessage,
    people,
    humanMail: mail.inbox,
    bases,
    ...taskCompletion,
    ...stateStore(db, transaction),
    direction: directionLedger(db),
    ideas: ideaReader(db),
    ...claims,
    coordination: diagnostics,
    accounting,
    usageHistory: (period: UsagePeriod, group: UsageGroup, now?: Date) => usageHistory(db, period, group, now),
    catchUpSummary: (at: number, id: number, person?: string) => catchUpSummary(db, at, id, person),
    workReturns: (before?: number, at?: number, id?: number, unreadOnly?: boolean, person?: string) =>
      workReturns(db, before, at, id, unreadOnly, person),
    readReturns: (runId: number, all: boolean, person?: string) => readReturns(db, runId, all, person),
    workReturn: (id: number, person?: string) => workReturn(db, id, person),
    readChatReplies: (trajectory: string, entries: string[], person: string) =>
      readChatReplies(db, trajectory, entries, person),
    runCompletions: diagnostics.runCompletions,
    ...selectStore(db),
    ...networkMail,
    ...rules,
    canonicalReference: (value: string) => canonicalReference(value, canonicalAddress, rules.referenceRules().rules),
    setLocalPeer(id: string, resolve: (value: string) => string) {
      canonicalAddress = resolve;
      localPrefix = `${id}/`;
    },
    networkTranscript: transcriptReader(db),
    networkSpawn: spawnReceipts(db),
    taskExecution: taskExecutionStore(db),
    elicitations,
    canvases: canvasStore(db, transaction),
    consultations: consultationStore(db),
    decisions: decisionHistoryStore(db),
    rooms: decisionRoomStore(db, transaction),
    messageWork: (id: number) => messageWork(db, id),
    decisionAnchors: (requester: string, from: number, through: number) =>
      decisionAnchors(db, requester, from, through),

    transaction,
    inTransaction: () => db.isTransaction,
    // Only the running host enables this, with a separate connection doing passive checkpoints.
    backgroundWrites: (enabled: boolean) =>
      db.exec(enabled ? "PRAGMA busy_timeout=5000; PRAGMA wal_autocheckpoint=0" : "PRAGMA wal_autocheckpoint=1000"),

    // Records the host unless a running host owns the database, in one step, and returns the earlier hosts that
    // never recorded their stop.
    claimHost(
      host: { id: string; hostname: string; pid: number; state_dir: string },
      running: (pid: number) => boolean,
    ) {
      const unowned = () => {
        const unstopped = db.prepare("SELECT id, pid FROM hosts WHERE stopped_at IS NULL").all() as {
          id: string;
          pid: number;
        }[];
        const owner = unstopped.find((other) => running(other.pid));
        if (owner) throw new Refusal(`State directory ${host.state_dir} is owned by running host pid ${owner.pid}.`);
        return unstopped;
      };
      const claim = () =>
        transaction(() => {
          const unstopped = unowned();
          finishApps(db, path);
          const started_at = now();
          db.prepare("INSERT INTO hosts (id, hostname, pid, state_dir, started_at) VALUES (?, ?, ?, ?, ?)").run(
            host.id,
            host.hostname,
            host.pid,
            host.state_dir,
            started_at,
          );
          return { identity: { ...host, started_at }, crashed: unstopped.map((other) => other.id) };
        });
      try {
        if (path !== ":memory:")
          transaction(() => {
            if (
              db.prepare("PRAGMA user_version").get()!.user_version !== beforeApps &&
              db.prepare("SELECT 1 FROM hosts LIMIT 1").get()
            )
              return;
            if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='app_moves'").get()) return;
            unowned();
            planApps(db, path);
            db.exec(`PRAGMA user_version = ${recordFormat}`);
          });
        return claim();
      } catch (error) {
        // SQLITE_BUSY: another host holds the write lock while it claims the database.
        if ((error as { errcode?: number }).errcode === 5)
          throw new Refusal(`State directory ${host.state_dir} is being claimed by another host.`);
        throw error;
      }
    },

    markHostStopped: (id: string, stop: "deliberate" | "crash") =>
      db.prepare("UPDATE hosts SET stopped_at = ?, stop = ? WHERE id = ?").run(now(), stop, id),

    host: (id: string) =>
      db.prepare("SELECT * FROM hosts WHERE id = ?").get(id) as {
        id: string;
        hostname: string;
        pid: number;
        state_dir: string;
        started_at: string;
        stopped_at: string;
        stop: string;
      },

    trajectories,

    // On every change inspect only timed agents and participants of relevant tasks.
    attentionCandidates: (members: string[]) =>
      db
        .prepare(`SELECT * FROM trajectories WHERE retired_at IS NULL AND id != 'workspace' AND id IN (
          SELECT id FROM trajectories WHERE retired_at IS NULL AND idle_wake_ms IS NOT NULL
          UNION ALL SELECT value FROM json_each(?)
        ) ORDER BY created_at, rowid`)
        .all(JSON.stringify(members)) as unknown as Trajectory[],

    trajectory,

    trajectoryById: (id: string) =>
      db.prepare("SELECT * FROM trajectories WHERE id = ?").get(id) as unknown as Trajectory | undefined,

    record,

    // Each position of the name list that an agent has held: whether an agent that is not retired holds it, and when its
    // last holder was retired.
    listedNames: (count: number) =>
      db
        .prepare(
          "SELECT name_index AS position, count(*) > count(retired_at) AS held, max(retired_at) AS retired_at FROM trajectories WHERE name_index < ? GROUP BY name_index",
        )
        .all(count) as { position: number; held: 0 | 1; retired_at: string | null }[],

    nextNameIndex: () =>
      (db.prepare("SELECT coalesce(max(name_index), -1) + 1 AS next FROM trajectories").get() as { next: number }).next,

    requireTrajectory(name: string, mode: "active" | "history" = "active") {
      const found = mode === "history" ? record(name) : trajectory(name);
      if (!found || found.id === "workspace")
        throw new Error(
          `No trajectory named ${name}; ${nearestOf(
            bareName(name),
            trajectories().map((t) => t.name),
          )}.`,
        );
      return found;
    },

    // Creates the trajectory with its first stack version: empty for a fresh start, the cut's stack for a fork.
    addTrajectory(
      trajectory: NewTrajectory,
      stack: Pick<StackVersion, "base_seq" | "messages" | "origin" | "note">,
      budget?: BudgetTarget,
      task?: number,
    ) {
      transaction(() => {
        insertTrajectory(trajectory);
        if (trajectory.detach)
          db.prepare("INSERT INTO detached_trajectories (trajectory_id) VALUES (?)").run(trajectory.id);
        networkMail.network.inherit(trajectory.id, trajectory.parent_id);
        bases.accept(trajectory);
        accounting.captureSpawn(trajectory.id, trajectory.started_by ?? null, task);
        addStackVersion({ trajectory_id: trajectory.id, ...stack });
        db.prepare(
          "INSERT INTO lineage SELECT ?1, ?1, NULL UNION ALL SELECT ?1, ancestor_id, min(coalesce(through_seq, ?3), ?3) FROM lineage WHERE trajectory_id = ?2",
        ).run(trajectory.id, trajectory.parent_id ?? null, trajectory.parent_seq ?? null);
        db.prepare("INSERT INTO usage_totals (trajectory_id) VALUES (?)").run(trajectory.id);
        if (budget) setBudget(trajectory.id, budget);
      });
    },

    setDeadline(
      target: { trajectory?: string; task?: number },
      deadline: string | null,
      author: string | null,
      entryId: string | null = null,
      callId: number | null = null,
    ) {
      db.prepare(
        "INSERT INTO deadline_events (trajectory_id, task_id, deadline, changed_by, source_entry_id, script_call_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(target.trajectory ?? null, target.task ?? null, deadline, author, entryId, callId, now());
    },
    trajectoryDeadline: (id: string) =>
      (db.prepare("SELECT deadline FROM deadline_events WHERE trajectory_id=? ORDER BY id DESC LIMIT 1").get(id)
        ?.deadline as string | null | undefined) ?? null,
    taskDeadline: (id: number) =>
      (db.prepare("SELECT deadline FROM deadline_events WHERE task_id=? ORDER BY id DESC LIMIT 1").get(id)?.deadline as
        | string
        | null
        | undefined) ?? null,
    ancestorDeadlines: (id: string) =>
      db
        .prepare(`WITH RECURSIVE ancestors(id) AS (SELECT started_by FROM trajectories WHERE id=? UNION ALL SELECT t.started_by FROM trajectories t JOIN ancestors a ON t.id=a.id)
      SELECT t.name, d.deadline FROM ancestors a CROSS JOIN trajectories t ON t.id=a.id CROSS JOIN deadline_events d ON d.id=(SELECT id FROM deadline_events WHERE trajectory_id=t.id ORDER BY id DESC LIMIT 1) WHERE d.deadline IS NOT NULL`)
        .all(id) as { name: string; deadline: string }[],
    activeTaskDeadlines: (id: string) =>
      db
        .prepare(
          "SELECT t.id, d.deadline FROM participation p JOIN tasks t ON t.id=p.task_id JOIN deadline_events d ON d.id=(SELECT id FROM deadline_events WHERE task_id=t.id ORDER BY id DESC LIMIT 1) WHERE p.trajectory_id=? AND p.left_at IS NULL AND t.status!='closed' AND d.deadline IS NOT NULL ORDER BY t.id",
        )
        .all(id) as { id: number; deadline: string }[],
    focusedTask: (id: string) =>
      db
        .prepare(
          "SELECT t.id, t.created_at FROM tasks t JOIN focus f ON f.task_id=t.id WHERE f.trajectory_id=? AND f.ended_at IS NULL AND t.status!='closed'",
        )
        .get(id) as { id: number; created_at: string } | undefined,
    setBudget,
    budgetReadings,
    rosterBudgets,
    // Thresholds are durable and quiet. Once per dimension and level until the human changes that target.
    budgetCrossings(id: string) {
      return transaction(() =>
        budgetReadings(id).flatMap((b) => {
          const old = db
            .prepare("SELECT warned_usd, warned_responses FROM budgets WHERE trajectory_id=?")
            .get(b.trajectory_id)!;
          const level = (used: number, target: number | null) =>
            target === null ? 0 : used >= target ? 100 : used >= target * 0.8 ? 80 : 0;
          const usd = level(b.spent, b.usd),
            responses = level(b.completed, b.responses);
          const crossings = [
            usd > Number(old.warned_usd) && `USD ${usd}%`,
            responses > Number(old.warned_responses) && `responses ${responses}%`,
          ].filter(Boolean);
          if (!crossings.length) return [];
          db.prepare(
            "UPDATE budgets SET warned_usd=max(warned_usd,?), warned_responses=max(warned_responses,?) WHERE trajectory_id=?",
          ).run(usd, responses, b.trajectory_id);
          return [{ ...b, crossings }];
        }),
      );
    },

    // No transcript payloads for an operation's position, including a fresh fork at its parent cut.
    lastSeq: (id: string) =>
      Number(
        db
          .prepare(`SELECT coalesce((SELECT max(seq) FROM entries WHERE trajectory_id=?1),
      (SELECT parent_seq FROM trajectories WHERE id=?1), -1) AS seq`)
          .get(id)!.seq,
      ),
    lastAssistantSeq: (id: string) => lastAssistantSeq(db, id),
    systemState,
    sessionRows: (id: string, role: "system" | "toolResult", after = -1) => sessionRows(db, id, role, after),
    sessionMarker: (id: string, type: "model_change" | "thinking_level_change" | "custom_message") =>
      sessionMarker(db, id, type),
    sessionIdCheck: (id: string) => sessionIdCheck(db, id),
    sessionAtLeaf(id: string, seq: number, leaf: string) {
      const last = db.prepare("SELECT seq, id FROM entries WHERE trajectory_id=? ORDER BY seq DESC LIMIT 1").get(id);
      return last?.seq === seq && last.id === leaf;
    },
    entryById: (id: string, entry: string) => entryById(db, id, entry),
    entries: (id: string, after?: number, through?: number) => readEntries(db, id, after, through),

    addStackVersion,

    stackVersion,

    recoveries,
    latestStackVersionId,
    latestStackVersion: (trajectoryId: string) => stackVersion(latestStackVersionId(trajectoryId)),

    // The latest version that is not an unproven edit: a host-made version (including an explicit human rewind),
    // or an edit the provider answered. A later provider refusal must never silently restore a discarded tail.
    knownGoodStackVersion: (trajectoryId: string) =>
      stackVersion(
        (
          db
            .prepare(
              `SELECT max(v.id) AS id FROM stack_versions v WHERE v.trajectory_id = ? AND v.id NOT IN (SELECT repair_version FROM context_recoveries) AND (v.origin != 'edit' OR v.note LIKE 'context_rewind %' OR EXISTS
                 (SELECT 1 FROM inferences i WHERE i.stack_version_id = v.id AND i.stop_reason IN ('stop', 'toolUse', 'length')))`,
            )
            .get(trajectoryId) as { id: number }
        ).id,
      ),

    addEntry(trajectoryId: string, seq: number, entry: SessionEntry): StoredEntry {
      return transaction(() => {
        if (seq <= (recorded.get(trajectoryId)?.seq ?? -1)) recorded.delete(trajectoryId);
        const source = sourceOf(entry);
        const role = entry.type === "message" ? entry.message.role : null;
        const versionId = recoveries.branch(trajectoryId, role) ?? latestStackVersionId(trajectoryId);
        db.prepare(
          "INSERT INTO entries (trajectory_id, seq, id, parent_id, type, role, source, entry, stack_version_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).run(trajectoryId, seq, entry.id, entry.parentId, entry.type, role, source, JSON.stringify(entry), versionId);
        headers.entry(trajectoryId, seq, source, versionId, entry);
        if (role === "system") systemState(trajectoryId, seq);
        db.prepare("INSERT INTO entry_times VALUES (?, ?, ?, ?)").run(trajectoryId, seq, entry.timestamp, role);
        db.prepare(searchable("e.trajectory_id = ? AND e.seq = ?")).run(trajectoryId, seq);
        recordEntryUsage(trajectoryId, seq, entry);
        if (role === "assistant") accounting.captureEntry(trajectoryId, seq);
        attachEntry(trajectoryId, entry);
        return { seq, source, entry, stack_version_id: versionId };
      });
    },

    contextBaseline: contextGauge.baseline,
    linkContext: contextGauge.link,

    addInference(inference: {
      created_at?: string;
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
      calibration?: { raw: number; baseline: number } | undefined;
      ambient?: AmbientSnapshot;
      retainReadings?: boolean;
    }) {
      return transaction(() => {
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
            inference.created_at ?? now(),
          );
        const id = Number(result.lastInsertRowid);
        accounting.captureInference(inference.trajectory_id, id);
        if (inference.calibration) contextGauge.record(id, inference.calibration);
        if (inference.retainReadings) db.prepare("INSERT INTO retained_readings VALUES (?)").run(id);
        if (inference.ambient)
          db.prepare("INSERT INTO ambient_contexts (inference_id, snapshot) VALUES (?, ?)").run(
            id,
            JSON.stringify(inference.ambient),
          );
        return id;
      });
    },

    setInferenceOutcome: (id: number, stopReason: string, error: string | null) =>
      db.prepare("UPDATE inferences SET stop_reason = ?, error = ? WHERE id = ?").run(stopReason, error, id),

    // Inferences of the trajectory dispatched on that host whose response was never recorded.
    openInferences: (trajectoryId: string, hostId: string) =>
      db
        .prepare(
          "SELECT id, created_at FROM inferences WHERE trajectory_id = ? AND host_id = ? AND stop_reason IS NULL ORDER BY id",
        )
        .all(trajectoryId, hostId) as {
        id: number;
        created_at: string;
      }[],

    // Pipes of the trajectory on that host that never ended.
    openPipes: (trajectoryId: string, hostId: string) =>
      db
        .prepare(
          "SELECT id, command, state FROM commands WHERE trajectory_id = ? AND host_id = ? AND background = 1 AND state IN ('queued', 'running') ORDER BY id",
        )
        .all(trajectoryId, hostId) as { id: number; command: string; state: "queued" | "running" }[],

    putAttachment(input: AttachmentInput): Attachment {
      const { bytes, ...attachment } = decodeAttachment(input);
      db.prepare("INSERT INTO attachments (id, name, mimeType, size, bytes) VALUES (?, ?, ?, ?, ?)").run(
        attachment.id,
        attachment.name,
        attachment.mimeType,
        attachment.size,
        bytes,
      );
      return attachment;
    },
    attachmentMetadata,
    attachment(id: string): (Attachment & { bytes: Buffer }) | undefined {
      const row = db
        .prepare("SELECT id, name, mimeType, size, bytes FROM attachments WHERE id = ?")
        .get(id) as unknown as (Attachment & { bytes: Uint8Array }) | undefined;
      return row && { ...row, bytes: Buffer.from(row.bytes) };
    },
    acceptMessage,

    // Records a host fact for one trajectory, or as one message for several; wake starts an idle trajectory for it.
    addFact: (
      trajectoryIds: string | string[],
      body: string,
      {
        kind = "note",
        wake = false,
        command = null,
      }: { kind?: "note" | "interruption"; wake?: boolean; command?: number | null } = {},
    ) =>
      acceptMessage(
        {
          send_id: null,
          sender_id: null,
          task_id: null,
          kind,
          body,
          is_request: false,
          responder_id: null,
          answers: null,
          command_id: command,
        },
        [trajectoryIds].flat().map((trajectory_id) => ({ trajectory_id, reason: "to" as const, wake })),
      ),

    message: (id: number) =>
      db
        .prepare(`SELECT m.*,p.person_id,p.person_name,p.responder_person_id,
        (SELECT decision_id FROM legacy_request_decisions WHERE message_id=m.id) AS decision_id,
        (SELECT json_group_array(address) FROM human_mail_addresses WHERE message_id=m.id AND direction='to') AS recipients,
        d.person_id AS dismissed_by_person_id,d.person_name AS dismissed_by_person_name
        FROM messages m LEFT JOIN message_people p ON p.message_id=m.id LEFT JOIN request_passes d ON d.message_id=m.id WHERE m.id=?`)
        .get(id) as unknown as (MessageRow & { decision_id: number | null }) | undefined,

    pendingDeliveries: (trajectoryId: string) =>
      db
        .prepare(
          `SELECT m.id, m.kind, m.body, m.refs, m.attachments, m.command_id, c.pgid AS pid, m.task_id, m.answers, i.sender AS network_sender, chat.owner AS chat_owner, pub.message_id IS NOT NULL AS published, pub.advisor, i.answers AS network_answers, s.name AS sender, m.is_request, coalesce(r.name, 'person:' || p.responder_person_id) AS responder, d.reason, d.wake, p.person_id, p.person_name, p.responder_person_id
           FROM deliveries d JOIN messages m ON m.id = d.message_id LEFT JOIN message_people p ON p.message_id=m.id LEFT JOIN commands c ON c.id = m.command_id
           LEFT JOIN network_attribution i ON i.message_id=m.id LEFT JOIN network_chat chat ON chat.message_id=m.id
           LEFT JOIN network_chat_publications pub ON pub.message_id=m.id
           LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
           WHERE d.trajectory_id = ? AND d.entry_id IS NULL ORDER BY m.id`,
        )
        .all(trajectoryId) as unknown as Delivery[],

    taskMessages: (taskId: number, page?: { before: number; query: string; limit: number }) => {
      const match = page?.query ? "AND message_matches(s.name,p.person_name,m.id,m.body,?)" : "";
      const params = page
        ? [taskId, page.before, ...(page.query ? [page.query.toLowerCase()] : []), page.limit]
        : [taskId];
      return db
        .prepare(
          `SELECT m.id, m.kind, m.body, m.refs, m.attachments, m.answers, m.created_at, s.name AS sender, IIF(m.is_request, coalesce(r.name, 'person:' || p.responder_person_id, 'human'), NULL) AS responder,
             p.person_id,p.person_name,p.responder_person_id,pass.person_id AS dismissed_by_person_id,pass.person_name AS dismissed_by_person_name,
             (SELECT d.dismissed_at FROM request_dismissals d WHERE d.message_id = m.id) AS dismissed_at,
             (SELECT decision_id FROM legacy_request_decisions WHERE message_id=m.id) AS decision_id,
             (SELECT min(a.id) FROM messages a WHERE a.answers = m.id) AS answered_by,
             (SELECT json_group_array(json_object('name', name, 'reason', reason, 'delivered', delivered, 'wake', wake)) FROM (
               SELECT t.name AS name, d.reason AS reason, d.entry_id IS NOT NULL AS delivered, d.wake
               FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id WHERE d.message_id = m.id
               UNION ALL
               SELECT address, IIF(m.is_request AND m.responder_id IS NULL AND address=coalesce('person:' || p.responder_person_id,'human'), 'responder', 'to'), 1, NULL
               FROM human_mail_addresses WHERE message_id=m.id AND direction='to')) AS audience
           FROM messages m LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
           LEFT JOIN message_people p ON p.message_id=m.id LEFT JOIN request_passes pass ON pass.message_id=m.id
           WHERE m.task_id = ? ${page ? `AND m.id < ? ${match} ORDER BY m.id DESC LIMIT ?` : "ORDER BY m.id"}`,
        )
        .all(...params)
        .map((row) => ({ ...row, audience: JSON.parse(row.audience as string) })) as unknown as TaskMessage[];
    },

    addTask(
      task: {
        title: string;
        dir: string | null;
        parent_id: number | null;
        created_by: string | null;
        source_entry_id?: string | null;
        workspace?: string | null;
        origin: string;
      },
      defaultRoot: string,
    ) {
      return transaction(() => {
        const id = Number(
          db
            .prepare(
              `INSERT INTO tasks (title, dir, parent_id, status, created_by, created_at, source_entry_id, source_task_id)
               VALUES (?1, '', ?2, 'draft', ?3, ?4, ?5, (SELECT task_id FROM focus WHERE trajectory_id = ?3 AND ended_at IS NULL))`,
            )
            .run(task.title, task.parent_id, task.created_by, now(), task.source_entry_id ?? null).lastInsertRowid,
        );
        const dir = task.dir ?? join(defaultRoot, String(id));
        db.prepare("UPDATE tasks SET dir = ? WHERE id = ?").run(dir, id);
        db.prepare("INSERT INTO direction_task_roots (task_id, root) VALUES (?, ?)").run(id, task.origin);
        if (task.workspace !== undefined && task.workspace !== null)
          db.prepare("INSERT INTO task_workspaces (task_id, path) VALUES (?, ?)").run(id, task.workspace);
        return { id, dir };
      });
    },

    configuredTaskWorkspace(taskId: number): string | null {
      return (
        (db.prepare("SELECT path FROM task_workspaces WHERE task_id = ?").get(taskId)?.path as string | undefined) ??
        null
      );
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

    // Joins a task and focuses it. With pickup, the task must be ready and have no participants; with a condition, its
    // query must return a row. Either is checked in the transaction that joins; if it fails, nothing changes.
    joinTask(
      taskId: number,
      trajectoryId: string,
      seq: number,
      pickup: boolean,
      when?: { sql: string; params: SQLInputValue[] },
    ) {
      return transaction(() => {
        checkTaskJoin(taskId, pickup, when);
        const at = now();
        const member = db
          .prepare("SELECT 1 FROM participation WHERE task_id = ? AND trajectory_id = ? AND left_at IS NULL")
          .get(taskId, trajectoryId);
        if (!member)
          db.prepare("INSERT INTO participation (task_id, trajectory_id, joined_at) VALUES (?, ?, ?)").run(
            taskId,
            trajectoryId,
            at,
          );
        const focus = db
          .prepare("SELECT id, task_id FROM focus WHERE trajectory_id = ? AND ended_at IS NULL")
          .get(trajectoryId) as { id: number; task_id: number } | undefined;
        if (focus?.task_id !== taskId) {
          if (focus) db.prepare("UPDATE focus SET ended_at = ?, end_seq = ? WHERE id = ?").run(at, seq, focus.id);
          db.prepare("INSERT INTO focus (trajectory_id, task_id, started_at, start_seq) VALUES (?, ?, ?, ?)").run(
            trajectoryId,
            taskId,
            at,
            seq,
          );
        }
        return { joined: !member };
      });
    },

    leaveTask(taskId: number, trajectoryId: string, seq: number) {
      return transaction(() => {
        const at = now();
        const left = db
          .prepare("UPDATE participation SET left_at = ? WHERE task_id = ? AND trajectory_id = ? AND left_at IS NULL")
          .run(at, taskId, trajectoryId);
        db.prepare(
          "UPDATE focus SET ended_at = ?, end_seq = ? WHERE trajectory_id = ? AND task_id = ? AND ended_at IS NULL",
        ).run(at, seq, trajectoryId, taskId);
        return left.changes > 0;
      });
    },

    setTaskStatus: (
      taskId: number,
      status: TaskStatus,
      changedBy: string | null,
      completion?: ExplicitTaskOutcome,
      result?: unknown,
      blocker?: { reason: string; refs: string[] },
      { expected, refs: inputs = [] }: { expected?: string[] | undefined; refs?: string[] | undefined } = {},
    ) =>
      transaction(() => {
        checkBlocker(status, blocker);
        requireExpected(db, expected);
        checkAttachments(db, inputs);
        const reason = blocker?.reason ?? null;
        const refs = blocker ? JSON.stringify(blocker.refs) : null;
        db.prepare(
          "UPDATE tasks SET status = ?1, quiescent_since = CASE WHEN ?1 = 'ready' THEN quiescent_since END, blocked_reason = ?3, blocked_refs = ?4 WHERE id = ?2",
        ).run(status, taskId, reason, refs);
        const at = now();
        const transition = db
          .prepare(
            "INSERT INTO task_status (task_id, status, changed_by, created_at, reason, refs) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .run(taskId, status, changedBy, at, reason, refs);
        if (status === "closed") {
          if (!completion) throw new Error("Closing a task needs completion.");
          taskCompletion.recordTaskCompletion(transition.lastInsertRowid, completion, result);
          for (const input of inputs)
            db.prepare("INSERT OR IGNORE INTO work_citations(source,input) VALUES(?,?)").run(
              `task:${taskId}@${transition.lastInsertRowid}`,
              input,
            );
          const title = String(db.prepare("SELECT title FROM tasks WHERE id=?").get(taskId)!.title);
          return {
            notice: releaseClosedTask(taskId, title, changedBy, `Status closed: ${completion}.`, at),
          };
        }
        return {};
      }),

    // The task's requests that have no disposition.
    openDecisions: (taskId: number) =>
      db
        .prepare(`SELECT id, coalesce('person:' || json_extract(target_person,'$.id'),'human') AS responder
        FROM elicitations WHERE task_id=? AND status='pending' ORDER BY id`)
        .all(taskId) as { id: number; responder: string }[],

    openRequests: (taskId: number) =>
      db
        .prepare(
          `SELECT m.id, r.name AS responder FROM open_requests m JOIN trajectories r ON r.id = m.responder_id
           WHERE m.task_id = ? ORDER BY m.id`,
        )
        .all(taskId) as { id: number; responder: string }[],

    children: (taskId: number) =>
      db.prepare("SELECT id, title, status FROM tasks WHERE parent_id = ? ORDER BY id").all(taskId) as Pick<
        Task,
        "id" | "title" | "status"
      >[],

    // Participants with their state; held: stopped until written to.
    members: (taskId: number) =>
      db
        .prepare(
          `SELECT t.name, t.state, t.held, EXISTS (SELECT 1 FROM focus f WHERE f.trajectory_id = t.id AND f.task_id = p.task_id AND f.ended_at IS NULL) AS focused
           FROM participation p JOIN trajectories t ON t.id = p.trajectory_id WHERE p.task_id = ? AND p.left_at IS NULL ORDER BY p.id`,
        )
        .all(taskId) as { name: string; state: Trajectory["state"]; held: number; focused: number }[],

    linkCounts: (taskId: number) =>
      db
        .prepare(
          "SELECT count(*) FILTER (WHERE from_kind = 'task' AND from_key = ?1) AS out, count(*) FILTER (WHERE to_kind = 'task' AND to_key = ?1) AS inbound FROM links WHERE (from_kind = 'task' AND from_key = ?1) OR (to_kind = 'task' AND to_key = ?1)",
        )
        .get(String(taskId)) as { out: number; inbound: number },

    // Records task.md as read; returns whether the row changed.
    setDescription: (taskId: number, d: Description) =>
      db
        .prepare(
          `UPDATE tasks SET description_revision = ?2, description_changed_at = ?3, description_lines = ?4, meta = ?5 WHERE id = ?1
           AND (description_revision, description_changed_at, description_lines, meta) IS NOT (?2, ?3, ?4, ?5)`,
        )
        .run(taskId, d.description_revision, d.description_changed_at, d.description_lines, d.meta).changes > 0,

    setTaskTitle: (taskId: number, title: string) =>
      db.prepare("UPDATE tasks SET title = ? WHERE id = ?").run(title, taskId),

    workObjects: workObjectReader(db, rules.referenceRules),

    // The newest links with the task at either end, read by their parsed ends, and how many there are in all.
    taskLinks(taskId: number, count: number) {
      const key = String(taskId);
      const links = db
        .prepare(
          `SELECT l.id, l.relation, l.note, l.created_at, a.name AS author, p.person_name, l.from_kind = 'task' AND l.from_key = ?1 AS outbound,
             IIF(l.from_kind = 'task' AND l.from_key = ?1, l.from_ref, l.to_ref) AS task_ref,
             IIF(l.from_kind = 'task' AND l.from_key = ?1, l.to_ref, l.from_ref) AS other
           FROM links l LEFT JOIN trajectories a ON a.id = l.author_id LEFT JOIN link_people p ON p.link_id=l.id
           WHERE (l.from_kind = 'task' AND l.from_key = ?1) OR (l.to_kind = 'task' AND l.to_key = ?1) ORDER BY l.id DESC LIMIT ?2`,
        )
        .all(key, count) as {
        id: number;
        relation: string;
        note: string | null;
        created_at: string;
        author: string | null;
        person_name: string | null;
        outbound: number;
        task_ref: string;
        other: string;
      }[];
      const { total } = db
        .prepare(
          "SELECT count(*) AS total FROM links WHERE (from_kind = 'task' AND from_key = ?1) OR (to_kind = 'task' AND to_key = ?1)",
        )
        .get(key) as { total: number };
      return { links, total };
    },

    latestStatus: (taskId: number) =>
      (db
        .prepare(
          "SELECT s.status, s.outcome, s.reason, s.refs, s.created_at, t.name AS changed_by FROM task_status s LEFT JOIN trajectories t ON t.id = s.changed_by WHERE s.task_id = ? ORDER BY s.id DESC LIMIT 1",
        )
        .get(taskId) as
        | {
            status: TaskStatus;
            outcome: string | null;
            reason: string | null;
            refs: string | null;
            created_at: string;
            changed_by: string | null;
          }
        | undefined) ?? null,

    lastCloser: (taskId: number) =>
      (
        db
          .prepare(
            "SELECT changed_by FROM task_status WHERE task_id = ? AND status = 'closed' ORDER BY id DESC LIMIT 1",
          )
          .get(taskId) as { changed_by: string | null } | undefined
      )?.changed_by ?? null,

    addLink(link: Parameters<typeof addLink>[0]) {
      const person = link.author_id === null ? currentPerson() : undefined;
      if (!person) return addLink(link);
      return transaction(() => {
        const id = addLink(link);
        db.prepare("INSERT INTO link_people(link_id,person_id,person_name) VALUES(?,?,?)").run(
          id,
          person.id,
          person.name,
        );
        return id;
      });
    },
    addObservation(
      observation: {
        body: string;
        subject?: string;
        refs: string[];
        author_id: string | null;
        source_entry_id: string | null;
        script_call_id: number | null;
      },
      subject: Reference | undefined,
      cites: Reference[],
      expected?: string[],
    ) {
      return transaction(() => {
        requireExpected(db, expected);
        checkAttachments(db, observation.refs);
        const { body, refs, author_id, source_entry_id, script_call_id } = observation;
        const id = Number(
          db
            .prepare(`INSERT INTO observations (body, subject, refs, author_id, source_entry_id, script_call_id, created_at, context_inference_id, focused_task_id)
          VALUES (?, ?, ?, ?4, ?, ?, ?, (SELECT id FROM inferences WHERE trajectory_id = ?4 ORDER BY id DESC LIMIT 1),
            (SELECT f.task_id FROM focus f JOIN tasks t ON t.id=f.task_id WHERE f.trajectory_id = ?4 AND f.ended_at IS NULL AND t.status != 'closed'))`)
            .run(
              body,
              observation.subject ?? null,
              JSON.stringify(refs),
              author_id,
              source_entry_id,
              script_call_id,
              now(),
            ).lastInsertRowid,
        );
        const from: Reference = {
          ref: `observation:${id}`,
          kind: "observation",
          key: String(id),
          agent: null,
          revision: null,
          fragment: null,
        };
        const attribution = { from, note: null, author_id, source_entry_id, script_call_id };
        if (subject) addLink({ ...attribution, relation: "about", to: subject });
        for (const to of cites) addLink({ ...attribution, relation: "cites", to });
        return id;
      });
    },
    observations(before?: number, id?: number) {
      const bound = id ?? before;
      const where = id !== undefined ? "WHERE o.id = ?" : before !== undefined ? "WHERE o.id < ?" : "";
      const rows = db
        .prepare(`SELECT o.*, a.name AS author, i.model FROM observations o LEFT JOIN trajectories a ON a.id = o.author_id
        LEFT JOIN inferences i ON i.id = o.context_inference_id ${where} ORDER BY o.id DESC LIMIT 50`)
        .all(...(bound === undefined ? [] : [bound])) as unknown as {
        id: number;
        body: string;
        subject: string | null;
        refs: string;
        author_id: string | null;
        author: string | null;
        source_entry_id: string | null;
        script_call_id: number | null;
        created_at: string;
        context_inference_id: number | null;
        focused_task_id: number | null;
        model: string | null;
      }[];
      return rows.map((row) => ({ ...row, refs: JSON.parse(row.refs) as string[] }));
    },

    workerEvents: workerEvents(db),
    appHistory: history,
    appTrust: {
      list: (person: string) =>
        db.prepare("SELECT id,path,owner,revision,direct FROM app_trust WHERE person=?").all(person) as TrustedApp[],
      clear: (path: string) => db.prepare("DELETE FROM app_trust WHERE path=?").run(path),
      replace(person: string, path: string, expected: string | null, next: TrustedApp | null) {
        if (!next)
          return !!db.prepare("DELETE FROM app_trust WHERE person=? AND path=? AND id=?").run(person, path, expected)
            .changes;
        const { id, owner, revision, direct } = next;
        if (expected)
          return !!db
            .prepare("UPDATE app_trust SET id=?,owner=?,revision=?,direct=? WHERE person=? AND path=? AND id=?")
            .run(id, owner, revision, direct, person, path, expected).changes;
        return !!db
          .prepare("INSERT OR IGNORE INTO app_trust (person,path,id,owner,revision,direct) VALUES (?,?,?,?,?,?)")
          .run(person, path, id, owner, revision, direct).changes;
      },
    },
    appTrash: {
      add({ undo, trajectory, name, revision, pinned, deleted }: DeletedApp) {
        db.prepare(
          "INSERT INTO deleted_apps (undo, trajectory, name, revision, pinned, deleted) VALUES (?,?,?,?,?,?)",
        ).run(undo, trajectory, name, revision, pinned, deleted);
      },
      list: () => db.prepare("SELECT * FROM deleted_apps ORDER BY deleted DESC").all() as DeletedApp[],
      get: (undo: string) => db.prepare("SELECT * FROM deleted_apps WHERE undo=?").get(undo) as DeletedApp | undefined,
      remove: (undo: string) => db.prepare("DELETE FROM deleted_apps WHERE undo=?").run(undo),
    },

    // Of these files, those the human keeps pinned, each with the id of its pin: their latest pinned or unpinned link to it.
    pinnedFiles(paths: string[]) {
      const pins = new Map<string, number>();
      const links = db
        .prepare(
          `SELECT id, to_key AS path, relation FROM links WHERE to_kind = 'file' AND to_key IN (SELECT value FROM json_each(?))
           AND relation IN ('pinned', 'unpinned') AND from_kind = 'human' AND author_id IS NULL ORDER BY id`,
        )
        .all(JSON.stringify(paths)) as { id: number; path: string; relation: string }[];
      for (const { id, path, relation } of links) relation === "pinned" ? pins.set(path, id) : pins.delete(path);
      return pins;
    },

    agentPins: (ids: string[]) => agentMarks(ids, "pinned", "unpinned"),
    agentDetachments,

    // The human's choices on any revision of a view, by the kind and key of its reference, oldest first.
    choices: (kind: string, key: string) =>
      db
        .prepare(
          `SELECT id, to_revision AS revision, to_fragment AS fragment, note, created_at, person_id, person_name
           FROM links LEFT JOIN link_people ON link_id=links.id
           WHERE to_kind = ? AND to_key = ? AND relation = 'chose' AND from_kind = 'human' AND author_id IS NULL ORDER BY id`,
        )
        .all(kind, key) as {
        id: number;
        revision: string | null;
        fragment: string | null;
        person_id: string | null;
        person_name: string | null;
        note: string | null;
        created_at: string;
      }[],

    addScriptCall: (
      trajectoryId: string | null,
      name: string,
      args: unknown,
      seq: number,
      app?: { appId: string; path: string; revision: string; runId: number | undefined },
    ) => {
      const insert = () =>
        Number(
          db
            .prepare(
              "INSERT INTO script_calls (trajectory_id, name, arguments, seq, created_at) VALUES (?, ?, ?, ?, ?)",
            )
            .run(trajectoryId, name, JSON.stringify(args), seq, now()).lastInsertRowid,
        );
      if (!app) return insert();
      return transaction(() => {
        const id = insert();
        db.prepare("INSERT INTO app_calls VALUES (?,?,?,?,?)").run(
          id,
          app.appId,
          app.path,
          app.revision,
          app.runId ?? null,
        );
        return id;
      });
    },

    progressScriptCall: (id: number, progress: string) =>
      db.prepare("UPDATE script_calls SET result=? WHERE id=? AND is_error IS NULL").run(progress, id),
    interruptMcp: () =>
      db
        .prepare(
          "UPDATE script_calls SET result='Host interrupted. Outcome unknown; verify before retrying.', is_error=1 WHERE name GLOB 'mcp/*/*' AND is_error IS NULL",
        )
        .run(),
    // The decision epoch includes invitations, contributions, revisions and settlements.
    alertEpoch() {
      const row = db
        .prepare(`SELECT revision, (SELECT json_group_array(path) FROM (
        SELECT path FROM extension_files WHERE kind='service' AND state='waiting' ORDER BY path
      )) AS services FROM decision_history_epoch WHERE id=1`)
        .get()!;
      return { revision: Number(row.revision), services: String(row.services) };
    },

    // One narrow read for the whole catalog, including retired owners. Never reuse across host changes.
    extensionOwners: (ids: string[]) =>
      db
        .prepare("SELECT id,name,held,retired_at FROM trajectories WHERE id IN (SELECT value FROM json_each(?))")
        .all(JSON.stringify(ids)) as unknown as Pick<Trajectory, "id" | "name" | "held" | "retired_at">[],
    extensionFiles: () => db.prepare("SELECT * FROM extension_files ORDER BY id").all() as unknown as ExtensionFile[],

    addExtensionFile: (file: Pick<ExtensionFile, "kind" | "name" | "path" | "owner_id" | "task_id" | "revision">) =>
      db
        .prepare(
          "INSERT INTO extension_files (kind, name, path, owner_id, task_id, revision, state, found_at) VALUES (?, ?, ?, ?, ?, ?, 'live', ?)",
        )
        .run(file.kind, file.name, file.path, file.owner_id, file.task_id, file.revision, now()),

    updateExtensionFile: (
      id: number,
      change: Partial<Pick<ExtensionFile, "owner_id" | "revision" | "state" | "note" | "fact_id" | "command_id">>,
    ) =>
      db
        .prepare(
          `UPDATE extension_files SET ${Object.keys(change)
            .map((key) => `${key} = ?`)
            .join(", ")} WHERE id = ?`,
        )
        .run(...(Object.values(change) as (string | number | null)[]), id),

    removeExtensionFile: (id: number) => db.prepare("DELETE FROM extension_files WHERE id = ?").run(id),

    // Whether this workspace ever ran the command recorded under the call id, such as a file's revision.
    ran: (callId: string) =>
      db.prepare("SELECT 1 FROM commands WHERE call_id = ? AND started_at IS NOT NULL").get(callId) !== undefined,

    addWorkspace: (cwd: string) =>
      db
        .prepare("INSERT OR IGNORE INTO trajectories (id, name, cwd, created_at) VALUES (?1, ?1, ?2, ?3)")
        .run(WORKSPACE, cwd, now()),

    // How the host before this one stopped.
    previousStop: (hostId: string) =>
      (
        db.prepare("SELECT stop FROM hosts WHERE id != ? ORDER BY started_at DESC LIMIT 1").get(hostId) as
          | { stop: string | null }
          | undefined
      )?.stop ?? null,

    scriptCalls: (trajectory: string) => inspection.scriptCalls(db, idOf(trajectory)),
    inferences: (trajectory: string) => inspection.inferences(db, idOf(trajectory)),
    commands: (trajectory: string) => inspection.commands(db, idOf(trajectory)),

    // Readings dispatched after the version's base, including same-entry attempts on this or a later version.
    retainedReadings: (version: StackVersion, throughSeq: number, beforeId = Number.MAX_SAFE_INTEGER) =>
      replayReadings.all(
        version.trajectory_id,
        beforeId,
        version.base_seq,
        throughSeq,
        version.base_seq,
        version.id,
      ) as {
        id: number;
        through_seq: number;
        readings: string;
      }[],

    // What an inference's request is rebuilt from.
    inferenceRequest: (id: number) =>
      db
        .prepare(
          "SELECT trajectory_id, stack_version_id, through_seq, readings, request_sha256, wire_sha256 FROM inferences WHERE id = ?",
        )
        .get(id) as
        | {
            trajectory_id: string;
            stack_version_id: number;
            through_seq: number;
            readings: string;
            request_sha256: string;
            wire_sha256: string | null;
          }
        | undefined,

    ambientContext: (id: number) => {
      const row = db.prepare("SELECT snapshot FROM ambient_contexts WHERE inference_id = ?").get(id);
      return row ? (JSON.parse(row.snapshot as string) as AmbientSnapshot) : undefined;
    },

    setWireSha256: (id: number, sha256: string) =>
      db.prepare("UPDATE inferences SET wire_sha256 = ? WHERE id = ?").run(sha256, id),

    addDroppedEntries: (stackVersionId: number, seqs: number[]) =>
      transaction(() =>
        seqs.forEach((seq) =>
          db.prepare("INSERT INTO dropped_entries (stack_version_id, seq) VALUES (?, ?)").run(stackVersionId, seq),
        ),
      ),

    endScriptCall: (id: number, result: string, isError: boolean, structured?: unknown) =>
      db
        .prepare("UPDATE script_calls SET result = ?, is_error = ?, result_json = ? WHERE id = ?")
        .run(result, isError ? 1 : 0, structured === undefined ? null : JSON.stringify(structured), id),

    mentions: (text: string) => inspection.mentions(db, text),

    // The trajectory that recorded an entry, and the entry's position in it, from [entry:]<trajectory>/<id>: of the agents
    // that held the name, retired ones included, the one that recorded that entry id.
    entryOwner(reference: string, forDisplay = false) {
      const [, trajectory, id] = /^(?:entry:)?(.+)\/([^/]+)$/.exec(reference) ?? [];
      if (forDisplay && trajectory && id) {
        const owner = detachedEntry(trajectory, id);
        if (owner) return owner;
      }
      return db
        .prepare(
          `SELECT t.name AS trajectory, t.id, t.retired_at, e.seq FROM trajectories t JOIN entries e ON e.trajectory_id = t.id AND e.id = ?2
           WHERE t.id = ?1 OR t.name = ?1 ORDER BY t.retired_at IS NOT NULL, t.created_at DESC LIMIT 1`,
        )
        .get(trajectory === undefined ? null : bareName(trajectory), id?.trim() ?? null) as
        | { trajectory: string; id: string; retired_at: string | null; seq: number }
        | undefined;
    },

    wasAddressed: (id: string) =>
      Boolean(
        db
          .prepare(
            `SELECT 1 FROM deliveries d JOIN messages m ON m.id = d.message_id WHERE d.trajectory_id = ? AND m.sender_id IS NULL AND m.kind = 'message' AND ${addressedDelivery} LIMIT 1`,
          )
          .get(id),
      ),

    trajectorySummaries,

    taskSummaries: taskSummaryReader(db),

    // Terminal actors are given and read as trajectory names, or "human".
    addTerminal(terminal: { id: string; host_id: string; cwd: string; opened_by: string }) {
      return transaction(() => {
        const opener = actorId(terminal.opened_by);
        db.prepare(
          "INSERT INTO terminals (id, host_id, cwd, opened_by, controlled, controller, state, created_at) VALUES (?, ?, ?, ?, 1, ?, 'live', ?)",
        ).run(terminal.id, terminal.host_id, terminal.cwd, opener, opener, now());
        accounting.captureTerminal(opener, terminal.id);
      });
    },

    // controller: a trajectory name, "human", or null for nobody.
    setTerminal: (id: string, controller: string | null, state: "live" | "private") =>
      db
        .prepare("UPDATE terminals SET controlled = ?, controller = ?, state = ? WHERE id = ?")
        .run(controller === null ? 0 : 1, controller === null ? null : actorId(controller), state, id),

    endTerminal: (id: string, reason: string, exitCode: number | null) =>
      transaction(() => {
        db.prepare("UPDATE terminals SET state = 'ended', exit_code = ?, ended_at = ? WHERE id = ?").run(
          exitCode,
          now(),
          id,
        );
        db.prepare(
          "INSERT INTO terminal_events (terminal_id, actor, event, note, created_at) VALUES (?, NULL, 'ended', ?, ?)",
        ).run(id, reason, now());
      }),

    // Terminals of other hosts cannot be live here, whatever their last recorded state.
    endForeignTerminals: (hostId: string) =>
      transaction(() => {
        db.prepare(
          "INSERT INTO terminal_events (terminal_id, actor, event, note, created_at) SELECT id, NULL, 'ended', 'ended with its host', ? FROM terminals WHERE ended_at IS NULL AND host_id != ?",
        ).run(now(), hostId);
        db.prepare("UPDATE terminals SET state = 'ended', ended_at = ? WHERE ended_at IS NULL AND host_id != ?").run(
          now(),
          hostId,
        );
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
        const limit = accounting.commandLimit(command.trajectory_id, command.call_id);
        if (limit) throw new Error(limit);
        const id = Number(
          db
            .prepare(
              `INSERT INTO commands (trajectory_id, host_id, call_id, command, background, steer_lines, load, expect, state, stdout_path, stderr_path, queued_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', '', '', ?)`,
            )
            .run(
              command.trajectory_id,
              command.host_id,
              command.call_id,
              command.command,
              command.background ? 1 : 0,
              command.steer_lines ? 1 : 0,
              command.load,
              command.expect,
              now(),
            ).lastInsertRowid,
        );
        accounting.captureCommand(command.trajectory_id, id, command.call_id);
        const paths = outputPaths(command.dir, id);
        db.prepare("UPDATE commands SET stdout_path = ?, stderr_path = ? WHERE id = ?").run(
          paths.stdout,
          paths.stderr,
          id,
        );
        return { id, ...paths };
      });
    },

    // A view source's one row, made at its first run and reset to queued, with its output in its runner's directory, for each later one.
    viewCommand(command: {
      trajectory_id: string;
      host_id: string;
      call_id: string;
      command: string;
      args: string[];
      dir: string;
    }) {
      const found = db.prepare("SELECT id FROM commands WHERE call_id = ?").get(command.call_id) as
        | { id: number }
        | undefined;
      const id =
        found?.id ?? this.addCommand({ ...command, background: false, steer_lines: false, load: 1, expect: null }).id;
      const paths = outputPaths(command.dir, id);
      db.prepare(
        "UPDATE commands SET trajectory_id = ?, host_id = ?, command = ?, args = ?, state = 'queued', pgid = NULL, exit_code = NULL, stdout_path = ?, stderr_path = ?, queued_at = ?, started_at = NULL, ended_at = NULL WHERE id = ?",
      ).run(
        command.trajectory_id,
        command.host_id,
        command.command,
        JSON.stringify(command.args),
        paths.stdout,
        paths.stderr,
        now(),
        id,
      );
      return { id, ...paths };
    },

    startCommand: (id: number) =>
      db.prepare("UPDATE commands SET state = 'running', started_at = ? WHERE id = ?").run(now(), id),

    setCommandPgid: (id: number, pgid: number) => db.prepare("UPDATE commands SET pgid = ? WHERE id = ?").run(pgid, id),

    stoppedCommands: (ids: number[], message: number) =>
      transaction(() =>
        ids.forEach((id) => db.prepare("UPDATE commands SET stop_message = ? WHERE id = ?").run(message, id)),
      ),

    endCommand: (id: number, state: string, exitCode: number | null, mismatch: boolean | null) =>
      db
        .prepare("UPDATE commands SET state = ?, exit_code = ?, mismatch = ?, ended_at = ? WHERE id = ?")
        .run(state, exitCode, mismatch === null ? null : mismatch ? 1 : 0, now(), id),

    // Commands of earlier hosts that never ended were interrupted; nothing reruns them.
    interruptForeignCommands: (hostId: string) =>
      db
        .prepare(
          "UPDATE commands SET state = 'interrupted', ended_at = ? WHERE state IN ('queued', 'running') AND host_id != ?",
        )
        .run(now(), hostId),

    activeCommands: (hostId: string) =>
      db
        .prepare(
          `SELECT c.id, t.name AS trajectory, c.command, c.background, c.steer_lines, c.load, c.state, c.pgid, c.queued_at, c.started_at
           FROM commands c JOIN trajectories t ON t.id = c.trajectory_id WHERE c.host_id = ? AND c.state IN ('queued', 'running') ORDER BY c.id`,
        )
        .all(hostId) as unknown as Command[],

    setBashReading: (hostId: string, reading: { reserved: number; total: number; queued: number }) =>
      db
        .prepare("UPDATE hosts SET bash_reserved = ?, bash_total = ?, bash_queued = ? WHERE id = ?")
        .run(reading.reserved, reading.total, reading.queued, hostId),

    setTrajectoryState: (id: string, state: Trajectory["state"]) =>
      db
        .prepare(`UPDATE trajectories SET idle_since = CASE WHEN ?1 = 'idle' THEN
        CASE WHEN state = 'idle' THEN coalesce(idle_since, ?2) ELSE ?2 END END, state = ?1 WHERE id = ?3`)
        .run(state, now(), id),

    setIdleWake: (id: string, ms: number | null) =>
      db
        .prepare(`UPDATE trajectories SET idle_wake_ms = ?1,
        idle_since = CASE WHEN state = 'idle' THEN ?2 END, idle_last_wake_at = NULL
        WHERE id = ?3 AND idle_wake_ms IS NOT ?1`)
        .run(ms, now(), id),

    recordIdleWake: (id: string, at: string) =>
      db.prepare("UPDATE trajectories SET idle_last_wake_at = ? WHERE id = ?").run(at, id),

    setTaskQuiescent: (id: number, since: string | null) =>
      db.prepare("UPDATE tasks SET quiescent_since = ? WHERE id = ?").run(since, id),

    recordQuiescenceWake: (id: number, recipient: string, at: string) =>
      db
        .prepare("UPDATE tasks SET quiescence_last_wake_at = ?, quiescence_last_recipient = ? WHERE id = ?")
        .run(at, recipient, id),

    // A hold by the human is not taken over by an agent's Stop.
    hold: (ids: string[], by: string | null = null) =>
      transaction(() =>
        ids.forEach((id) =>
          db
            .prepare(
              "UPDATE trajectories SET held_by = IIF(held = 1 AND held_by IS NULL, NULL, ?), held = 1 WHERE id = ?",
            )
            .run(by, id),
        ),
      ),

    releaseHold: (id: string) => db.prepare("UPDATE trajectories SET held = 0, held_by = NULL WHERE id = ?").run(id),

    // Retires the trajectories and ends their task participation and focus. Returns the participations it ended, and the
    // requests, unanswered, that one of them was to respond to, with their senders.
    retire: (ids: string[]) =>
      transaction(() => {
        const [at, retired] = [now(), JSON.stringify(ids)];
        for (const id of ids) {
          recorded.delete(id);
          delivered.delete(id);
        }
        claims.releaseRetiredClaims(ids, at);
        db.prepare("DELETE FROM select_waits WHERE trajectory_id IN (SELECT value FROM json_each(?))").run(retired);
        db.prepare(
          "UPDATE trajectories SET retired_at = ?, state = 'idle' WHERE id IN (SELECT value FROM json_each(?))",
        ).run(at, retired);
        const left = db
          .prepare(
            "UPDATE participation SET left_at = ? WHERE left_at IS NULL AND trajectory_id IN (SELECT value FROM json_each(?)) RETURNING task_id, trajectory_id",
          )
          .all(at, retired) as { task_id: number; trajectory_id: string }[];
        db.prepare(
          `UPDATE focus SET ended_at = ?, end_seq = (SELECT coalesce(max(e.seq), -1) FROM entries e WHERE e.trajectory_id = focus.trajectory_id)
           WHERE ended_at IS NULL AND trajectory_id IN (SELECT value FROM json_each(?))`,
        ).run(at, retired);
        db.prepare(
          "DELETE FROM debts WHERE debtor_id IN (SELECT value FROM json_each(?1)) OR creditor_id IN (SELECT value FROM json_each(?1))",
        ).run(retired);
        const requests = db
          .prepare(
            `SELECT m.id, m.sender_id FROM open_requests m WHERE m.responder_id IN (SELECT value FROM json_each(?)) ORDER BY m.id`,
          )
          .all(retired) as { id: number; sender_id: string | null }[];
        // Only direct, unconsumed mail to stopped recipients. System facts have no
        // sender, and unanswered requests already get the no-responder notice.
        // Query after marking the whole batch retired so we never bounce within it.
        const bounces = db
          .prepare(`SELECT m.sender_id, t.name, group_concat(m.id, ', ' ORDER BY m.id) AS messages
          FROM deliveries d JOIN trajectories t ON t.id=d.trajectory_id
          JOIN messages m ON m.id=d.message_id JOIN trajectories s ON s.id=m.sender_id
          WHERE d.trajectory_id IN (SELECT value FROM json_each(?)) AND t.held AND d.entry_id IS NULL
            AND d.reason='to' AND m.kind='message' AND s.retired_at IS NULL AND s.id!='workspace'
            AND NOT EXISTS (SELECT 1 FROM open_requests r WHERE r.id=m.id AND r.responder_id=t.id)
          GROUP BY m.sender_id,t.id`)
          .all(retired) as { sender_id: string; name: string; messages: string }[];
        return { left, requests, bounces };
      }),

    idleTrajectories: () =>
      db
        .prepare(`UPDATE trajectories SET idle_since =
      CASE WHEN state = 'idle' THEN coalesce(idle_since, ?1) ELSE ?1 END, state = 'idle'`)
        .run(now()),

    // The debts whose debtor ended its last run itself, without a provider failure, is not held and waits on nothing the
    // host knows will wake it: a pending waking message or interruption, a pipe, a service, an unanswered request, or
    // an agent that owes it a word.
    brokenDebts: () =>
      db
        .prepare(
          `SELECT d.debtor_id, b.name AS debtor, d.creditor_id FROM debts d CROSS JOIN trajectories b ON b.id = d.debtor_id
           WHERE b.state = 'idle' AND NOT b.held
             AND (SELECT i.stop_reason IN ('stop','length') AND i.stack_version_id NOT IN (SELECT repair_version FROM context_recoveries)
                  FROM inferences i WHERE i.trajectory_id = b.id ORDER BY i.id DESC LIMIT 1)
             AND NOT EXISTS (SELECT 1 FROM deliveries p JOIN messages m ON m.id = p.message_id WHERE p.trajectory_id = b.id AND p.entry_id IS NULL AND (p.wake OR m.kind = 'interruption'))
             AND b.id NOT IN (SELECT trajectory_id FROM commands WHERE state IN ('queued', 'running') AND background)
             AND NOT EXISTS (SELECT 1 FROM extension_files f WHERE f.owner_id = b.id AND f.kind = 'service' AND f.state = 'running')
             AND NOT EXISTS (SELECT 1 FROM open_requests r WHERE r.sender_id = b.id)
             AND NOT EXISTS (SELECT 1 FROM debts o WHERE o.creditor_id = b.id)
             AND NOT EXISTS (SELECT 1 FROM elicitations e WHERE e.requester_id=b.id AND e.status='pending')`,
        )
        .all() as { debtor_id: string; debtor: string; creditor_id: string }[],

    payDebt: (debtorId: string, creditorId: string) =>
      db.prepare("DELETE FROM debts WHERE debtor_id = ? AND creditor_id = ?").run(debtorId, creditorId),

    // The trajectory's own latest assistant entry.
    lastReply: (trajectoryId: string) =>
      db
        .prepare(
          "SELECT id, entry FROM entries WHERE trajectory_id = ? AND role = 'assistant' ORDER BY seq DESC LIMIT 1",
        )
        .get(trajectoryId) as { id: string; entry: string } | undefined,

    setTrajectoryModel: (id: string, model: string | null, effort: string | null) =>
      db.prepare("UPDATE trajectories SET model = ?, effort = ? WHERE id = ?").run(model, effort, id),

    usage: (trajectoryId: string) =>
      db
        .prepare(
          "SELECT responses, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost FROM usage_totals WHERE trajectory_id = ?",
        )
        .get(trajectoryId) as {
        responses: number;
        input_tokens: number;
        output_tokens: number;
        cache_read_tokens: number;
        cache_write_tokens: number;
        cost: number;
      },

    transcriptWindow: (id: string, at: WindowAt, count: number) => readWindow(db, id, at, count),

    stackEdits: (id: string) => inspection.stackEdits(db, id),
    score: (span: { from?: number; to?: number }, buckets: number, pitch: number) =>
      inspection.score(db, span, buckets, pitch),
    timeline: () => inspection.timeline(db),

    close: () => {
      history.close();
      db.exec("PRAGMA optimize");
      db.close();
    },
  };
}

export type Store = ReturnType<typeof openStore>;
