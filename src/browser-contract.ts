import type { AppMetadata, WorkerInfo } from "./core/page-api.d.ts";
// Browser wire contract for the host state and event stream. This slice is shared by lockstep host and page;
// it describes the existing JSON shape, not persistence queries or live host objects. SDK entries and partial
// events retain their SDK types because they cross this boundary unchanged.
import type { AgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Elicitation, DecisionPeople } from "./core/elicitation.ts";
import type { Consultation, ConsultationPhase } from "./core/consultation.ts";
import type { PageState } from "./core/page-api.d.ts";
import type { BudgetReading } from "./budgets.ts";

export interface AdmissionReading {
  reserved: number;
  total: number;
  queued: number;
}

export type Source = "human" | "peer" | "tool" | "self" | "note" | "watcher";

export interface StoredEntry {
  seq: number;
  source: Source;
  entry: SessionEntry;
  stack_version_id: number;
}

export type EntryMention = { seq: number; id: string; label: string };

export type TaskStatus = "draft" | "ready" | "blocked" | "closed";

export interface Task {
  id: number;
  title: string;
  dir: string;
  parent_id: number | null;
  status: TaskStatus;
  blocked_reason: string | null;
  blocked_refs: string | null;
  created_by: string | null;
  created_at: string;
  source_entry_id: string | null;
  source_task_id: number | null;
  description_revision: string | null;
  description_changed_at: string | null;
  description_lines: number | null;
  meta: string | null;
  quiescent_since: string | null;
  quiescence_last_wake_at: string | null;
  quiescence_last_recipient: string | null;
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

interface HostIdentity {
  id: string;
  hostname: string;
  pid: number;
  state_dir: string;
  started_at: string;
}

export type RunOutcome = "success" | "failure" | "cancelled" | "suspended" | "interrupted";
export type CompletionSummary = { runId: string; outcome: RunOutcome; completedAt: string };

export interface TrajectoryInfo {
  id: string;
  /** Presentation only: an ordinary fork shown in a side panel rather than the agent rail. */
  sideThread?: true;
  // null means no durable pin decision yet (for importing legacy browser pins).
  pinned?: boolean | null;
  detached?: boolean;
  /** Inherited history is read-only even when no fork is displayed. */
  inheritedThrough?: number;
  starterRetired?: true;
  name: string;
  purpose: string | null;
  started_by: string | null;
  parent: string | null;
  parent_seq: number | null;
  inference: Inference | null;
  last_text: string | null;
  last_text_id?: string;
  last_text_at?: string;
  last_entry_at: string | null;
  last_seq: number | null;
  created_at: string;
  state: "running" | "idle";
  idle_wake_ms: number | null;
  idle_since: string | null;
  idle_last_wake_at: string | null;
  pending: number;
  written: number;
  addressed: boolean;
  /** Latest local human message delivered to this agent, by person ID (including queued mail). */
  lastSent?: Record<string, number>;
  model: string | null;
  effort: string | null;
  cwd: string;
  directoryError?: string;
  cost: number;
  /** Membership and initial readings. In the browser resolve current values with agentBudgets(state, row). */
  budgets: BudgetReading[];
  deadline: string | null;
  interrupted: boolean;
  held: boolean;
  last_completion?: CompletionSummary | null;
  select_wait?: {
    mode: "any" | "all";
    conditions: number;
    deadline_ms: number | null;
    armed_at?: string;
    agents?: string[];
  } | null;
}

export type TaskInfo = Task & {
  // Older peers may not send register facts. Absence is not evidence of success or admission.
  execution_mode?: "enabled" | "paused" | "cancelled";
  outcome?: import("./core/task-outcome.ts").TaskOutcome | null;
  status_changed_at?: string | null;
  deadline: string | null;
  creator: string | null;
  participants: { id: string; name: string; focused: number }[];
};

export interface HumanMail {
  recipients: string[];
  answers: number | null;
  is_request: 0 | 1;
  person_id?: string | null;
  person_name?: string | null;
  responder_person_id?: string | null;
  id: number;
  sender: string | null;
  task_id: number | null;
  body: string;
  refs: string | null;
  created_at: string;
}

// A view source can reuse the same command row even within a single clock tick.
export const isCommandGeneration = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);

export interface Command {
  id: number;
  // Per launch, stable from queue to exit. Without this field the row is read-only.
  generation?: string;
  trajectory: string;
  command: string;
  background: number;
  steer_lines: number;
  load: number;
  state: string;
  pgid: number | null;
  queued_at: string;
  started_at: string | null;
}

interface ViewInfo extends AppMetadata {
  trajectory: string;
  agent: string;
  path: string;
  revision: string;
  created: string;
  changed: string;
  pinned: boolean;
}

interface ExtensionInfo {
  id: number;
  kind: "view" | "service";
  name: string;
  path: string;
  owner: string | null;
  task: number | null;
  revision: string;
  state: string;
}

export interface TerminalInfo {
  id: string;
  host: string;
  host_id: string;
  cwd: string;
  opened_by: string;
  opened_at: string;
  controller: string | null;
  returns_to: { name: string; since: string } | null;
  private: boolean;
  foreground: string;
  command_line: string;
  load: number;
  cols: number;
  rows: number;
}

export type ViewerEvent =
  | { type: "state"; terminal: TerminalInfo; you: boolean }
  | { type: "reset"; screen: string }
  | { type: "data"; data: string }
  | { type: "gone"; reason: string };

export interface AttentionEvent {
  personId?: string;
  id: number;
  kind: "reply" | "send" | "need";
  agent: string;
}

export type DecisionType = "elicitation" | "consultation";
type DecisionStatus = "pending" | "answered" | "complete" | "cancelled";
export interface DecisionHistoryFilter {
  requesterId?: string;
  task?: number | "none";
  query?: string;
  status?: DecisionStatus | "settled";
  type?: DecisionType;
  offset?: number;
  limit?: number;
}
export interface DecisionHistoryRow extends DecisionPeople {
  revision?: number;
  contributionCount?: number;
  requester?: string | null;
  requesterId?: string | null;
  updateCount?: number;
  type: DecisionType;
  id: number;
  title: string;
  status: DecisionStatus;
  phase?: ConsultationPhase;
  task: number | null;
  createdAt: string;
  resolvedAt: string | null;
}
// Header of a canonical decision at its original entry position. No bodies cross this bounded record read.
export type DecisionAnchor = DecisionHistoryRow & { seq: number };
export interface DecisionHistoryPage {
  rows: DecisionHistoryRow[];
  total: number;
  tasks: { task: number | null; count: number }[];
}
export interface DecisionUpdate {
  observation: number;
  kind: "implementation" | "concern" | "outcome" | "revisited";
  body: string;
  refs: string[];
  successor: string | null;
  authorId: string;
  author: string;
  createdAt: string;
}
export type DecisionDetail = { updates?: DecisionUpdate[] } & (
  | { type: "elicitation"; record: Elicitation }
  | { type: "consultation"; record: Consultation }
);

export interface BrowserInfo {
  id: string;
  opened_by: string;
  url: string;
  title: string;
  driver: string | null;
}
// Negotiated via Accept. Each record starts with an 8-byte big-endian header:
// u32 payload length, u16 CSS width and height. Zero dimensions mean a UTF-8
// control event; otherwise the payload is a JPEG, without base64 or JSON.
export const browserMediaType = "application/vnd.apple-pi.browser-v1";
export type BrowserEvent =
  | { type: "frame"; data: string; width: number; height: number }
  | {
      type: "status";
      title: string;
      url: string;
      driver: string | null;
      control: boolean;
      width: number;
      height: number;
      loading?: boolean;
      scale?: number;
    }
  | { type: "error"; error: string }
  | { type: "disconnected" }
  | { type: "closed" };

export interface SupervisorReview {
  reason?: string;
  contextIssues?: {
    inference: number;
    at: string;
    model: string;
    estimate: number;
    error?: string;
    overflow?: { prompt: number; limit: number };
    repairSteps?: number;
    rejectedReview?: number;
    replacementVersion?: number;
    failure?: string;
  }[];
  limitMinutes?: number;
  id: string;
  agent?: string;
  agentName?: string;
  task?: number;
  trigger: "manual" | "settled" | "periodic" | "output" | "legacy";
  requested: string;
  started?: string;
  ended?: string;
  status: "queued" | "running" | "reported" | "dismissed" | "interrupted" | "failed" | "finished";
  supervisor?: string;
  entry?: string;
  body?: string;
  refs?: string[];
  reply?: string;
  publication?: number;
  subjects?: string[];
  usd: number;
  inferences: number;
  commands: number;
  tools: { name: string; count: number }[];
  shell: { id: number; command: string }[];
  steering: { id: number; at: string; body: string; recipients: { id: string; name: string; entry?: string }[] }[];
}

export type SupervisorSummary = Omit<
  SupervisorReview,
  | "body"
  | "refs"
  | "subjects"
  | "tools"
  | "shell"
  | "steering"
  | "commands"
  | "supervisor"
  | "entry"
  | "reply"
  | "contextIssues"
> & {
  excerpt?: string;
  hasReport: boolean;
  sent: number;
};
export interface SupervisorInbox {
  queued?: number;
  reviews: SupervisorSummary[];
  activity: SupervisorSummary[];
  latest?: SupervisorSummary;
  active?: SupervisorSummary;
  hasMore: boolean;
  cursor?: string;
}

export interface Supervision {
  reviews: SupervisorReview[];
  hasMore: boolean;
  cursor?: string;
}

export interface SupervisorSettings {
  enabled: boolean;
  intervalMinutes: number;
  warningMinutes: number;
  limitMinutes: number;
  outputTokens: number;
  settled: boolean;
  model: string;
  effort: string;
}

export const taskViewBatchSize = 128;

export type ReferenceRules = { revision: number; rules: import("./core/reference-rules.ts").ReferenceRule[] };

export interface ModelSettings {
  model: string;
  effort: string;
  allowed: string[];
  models: string[];
  revision: number;
}

export interface HostState extends PageState {
  /** Without this, broadcasting as a human could wake every participant. */
  passiveChannel?: true;
  appApi?: { tools: string[]; controls: string[] };
  referenceRules?: ReferenceRules;
  supervisorSettings?: SupervisorSettings;
  workspaceReport?: string | null;
  supervisorRevision?: string;
  supervisorPaused?: boolean;
  supervisorRunning?: boolean;
  workspaceCreatedAt?: string;
  trustRevision?: number;
  network?: boolean;
  host: HostIdentity;
  home?: string;
  cwd: string;
  model: string;
  modelRevision: number;
  defaultEffort: string;
  trajectories: TrajectoryInfo[];
  humanMail?: HumanMail[];
  /** Open forms and live consultations; settled records are retrieved from decision history. */
  elicitations?: Elicitation[];
  consultations?: Consultation[];
  decisionRevision?: number;
  decisionCounts?: Record<string, number>;
  attention: AttentionEvent[];
  bash: AdmissionReading;
  commands: Command[];
  tasks: TaskInfo[];
  /** Directly owned active runs, keyed by task ID. Older hosts omit this projection. */
  taskRuns?: { id: number; count: number; owners?: string[] }[];
  /** Owner-only invalidations since host startup; an empty list also advertises batch discovery. */
  taskViewChanges?: { id: number; revision: number }[];
  views: ViewInfo[];
  appWorkers?: WorkerInfo[];
  appStateRevision?: number;
  appSettingsRevision?: number;
  terminals: TerminalInfo[];
  browsers?: BrowserInfo[];
  extensions: ExtensionInfo[];
}

export type HostEvent =
  | { type: "state"; state: HostState }
  | { type: "entry"; trajectory: string; entry: StoredEntry }
  | { type: "partial"; trajectory: string; event: AgentSessionEvent | null };

type Id = string | number;
export type Item = { id: Id };
// The list's order is sent only when keeping the old order and adding new items at the end would not give it.
export type ListChange = { set: Item[]; removed: Id[]; order?: Id[] };
export type StateChanges = { fields: Partial<HostState>; lists: Record<string, ListChange> };

// The first state is whole, subsequent states are changes; other events are sent unchanged.
// Opt-in direct browser streams only. Positions refer to the last delivered
// snapshot; insertions, removals and reorders always use the normal list delta.
export type BrowserChanges = StateChanges & {
  roster?: { rows: [number, Partial<TrajectoryInfo>, (keyof TrajectoryInfo)[]][]; scopes: BudgetReading[] };
};
export type HostStreamEvent = HostEvent | { type: "state"; changes: BrowserChanges };

export type { Skill } from "./core/tool-results.d.ts";

// Explicit, editable prompt library entries (never part of ambient agent context).
export interface PromptTemplate {
  id: string;
  name: string;
  description: string;
  source: "core" | "personal" | "workspace" | "state";
}

export interface PromptContent extends PromptTemplate {
  text: string;
}

export interface Person {
  id: string;
  name: string;
  role: "owner" | "member";
}

// sessionId is a connection correlation ID, not a credential.
export interface BrowserSession {
  person: Person;
  people: Person[];
  sessionId: string;
  cwd: string;
}
