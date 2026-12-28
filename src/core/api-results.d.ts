// Stable JSON fields of page reads. Embedded verbatim in standalone declarations; keep import-free.

// The workspace file browser's paths are slash-separated, relative to the selected project directory;
// the empty path denotes its root directory.
export type CodebaseEntry = { path: string; name: string; dir: boolean };
export type CodebaseEntries = { entries: CodebaseEntry[]; total: number };
export type CodebaseFile = {
  preview?: { project: boolean; image?: string | undefined; size: number };
  identity?: string;
  path: string;
  text: string;
  revision: string;
};
// Match offsets are zero-based Unicode code point positions in the original path.
export type CodebaseSearch = { paths: string[]; matches: Record<string, number[]> };

// One hit per matching line. Column is one-based in the original line; ranges are zero-based,
// half-open offsets into text. Both count UTF-16 code units (as JS string slicing does).
export type CodebaseGrepMatch = {
  path: string;
  line: number;
  column: number;
  text: string;
  ranges: [number, number][];
};
export type CodebaseGrep = { matches: CodebaseGrepMatch[]; truncated: boolean };

export type ChangeSource = "unstaged" | "staged" | "untracked" | "revisions";
export type RevisionPair = { base: string; target: string };
export type WorkspaceChange = { path: string; status: string };
export type WorkspaceChangesList = {
  project: string; // canonical directory compared with the Git root for a nested or aliased explorer
  root: string;
  source: ChangeSource;
  revisions?: RevisionPair;
  files: WorkspaceChange[];
  mutationState: GitMutationState | null;
  truncated: boolean;
  readAt: string;
};

export type GitCommit = {
  id: string;
  parents: string[];
  subject: string;
  author: string;
  date: string; // ISO author date
  committedAt?: string; // ISO committer date; older hosts only report the author date
  body?: string;
};
export type GitRef = {
  name: string;
  shortName: string;
  kind: "local" | "remote" | "tag";
  commit: string;
  symbolicTarget?: string;
};
export type WorkspaceHistory = {
  sync?: {
    remotes: string[];
    upstream: { remote: string; branch: string; ahead: number | null; behind: number | null } | null;
    token: string; // Opaque snapshot of effective config and remote-tracking refs, not an authorization.
  };
  root: string;
  head: string | null;
  currentBranch: string | null;
  scope?: string; // resolved tip when the history is scoped to a ref/commit
  commits: GitCommit[];
  refs: GitRef[];
  workingFiles?: Record<"staged" | "unstaged" | "untracked", WorkspaceChange[] | null>;
  workingTree: Record<"staged" | "unstaged" | "untracked", number | null>;
  mutationState: GitMutationState | null;
  truncated: boolean;
  refsTruncated: boolean;
  shallow: boolean;
  readAt: string;
};

// An optimistic guard on the repository, checked-out ref and semantic index contents. It does
// not freeze live worktree bytes or prevent a separate Git process from starting afterwards.
export type GitMutationState = {
  root: string;
  head: string | null;
  currentBranch: string | null;
  index: string;
};

export type AttributionEvidence = {
  kind: "revision-link" | "path-link" | "write-command" | "path-command" | "git-name";
  ref: string;
  reason: string;
  assertsAuthorship?: boolean;
  recordedAt?: string;
};
export type AttributionCandidate = {
  agentId: string;
  agentName: string;
  retired: boolean;
  evidence: AttributionEvidence[];
  entry?: string;
};
export type GitAuthorEvidence = {
  commit: string;
  name: string;
  email: string;
  date: string;
  lines?: { from: number; to: number }[];
};
export type AttributionRecommendation = {
  agentId: string;
  agentName: string;
  entry?: string;
  kind: "evidence" | "fallback";
  reason: string;
  ambiguous: boolean;
};
export type WorkspaceAttribution = {
  revision: string;
  file: string;
  source: ChangeSource;
  scope: "file" | "lines";
  gitAuthors: GitAuthorEvidence[];
  candidates: AttributionCandidate[];
  recommended: AttributionRecommendation | null;
  status: "candidates" | "no-match";
  limitations: string[];
  truncated: boolean;
};

export type UsageGroup = "agent" | "task" | "model" | "day";
export type UsageMeasure = {
  responses: number;
  cost: number;
  unknownCost: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  unknownTokens: number;
  dispatches: number;
  errors: number;
  contextSum: number;
  contextMax: number | null;
};

export type CoordinationHistory = {
  limited: boolean;
  limit: number | null;
  runs: number;
  open: number;
  aborted: number;
  peer: number;
  watcher: number;
  noTool: number;
  peerOrWatcherNoTool: number;
  unclassified: number;
};

export type UsageHistory = {
  asOf: string;
  since: string | null;
  group: UsageGroup;
  // Older hosts may return only recent events and the leading groups. Null means no event cap.
  sampleLimit: number | null;
  responseLimited: boolean;
  dispatchLimited: boolean;
  total: UsageMeasure;
  // Sparse UTC days (YYYY-MM-DD), oldest first; every day with a response or dispatch in total.
  daily: Array<UsageMeasure & { key: string; label: string }>;
  coordination: CoordinationHistory;
  omittedGroups: number;
  rows: Array<UsageMeasure & { key: string; label: string }>;
};

type ApiDecision = {
  id: number;
  task: number | null;
  targetPerson?: { id: string; name: string } | undefined;
  resolvedBy?: { id: string; name: string } | undefined;
  requester?: string | null;
  requesterId?: string | null;
  createdAt: string;
  resolvedAt: string | null;
};
type ApiDecisionRow = ApiDecision & {
  type: "elicitation" | "consultation";
  title: string;
  status: "pending" | "answered" | "cancelled" | "complete";
  phase?: string;
  revision?: number;
  contributionCount?: number;
  updateCount?: number;
};
type ApiJudgment = { participantId: string; recommendation: string; rationale: string; dissent?: string | undefined };
type ApiDecisionDetail = {
  updates?: {
    observation: number;
    kind: "implementation" | "concern" | "outcome" | "revisited";
    authorId: string;
    author: string;
    body: string;
    createdAt: string;
    refs: string[];
    successor: string | null;
  }[];
} & (
  | {
      type: "elicitation";
      record: ApiDecision & {
        status: "pending" | "answered" | "cancelled";
        revision?: number;
        spec: {
          title: string;
          description?: string;
          refs?: string[];
          fields: { id: string; kind: string; label: string; options?: { label: string; value: string }[] }[];
        };
        answer: Record<string, string | string[] | number | boolean> | null;
        dismissed?: true;
        feedback?: { rationale?: string; fields?: Record<string, string> };
        room?: {
          revisions: { revision: number; createdAt: string }[];
          contributions: { id: number; revision: number; body: string; refs: string[] }[];
        };
      };
    }
  | {
      type: "consultation";
      record: ApiDecision & {
        task: number;
        title: string;
        phase: string;
        description?: string | undefined;
        participants: { id: string; name: string }[];
        judgments: ApiJudgment[];
        reviews: ApiJudgment[];
        decisionReviews: ApiJudgment[];
        contributions?: { id: number; text: string; kind: string; createdAt: string }[];
        decision: unknown;
        elicitationId: number | null;
      };
    }
);

type ApiCanvas = { id: string; title: string; revision: number; archived: boolean; updatedAt: string; author: string };
type ApiPoint = { x: number; y: number };
type ApiCanvasItem = { id: string; text?: string | undefined; color?: string | undefined } & (
  | { type: "arrow"; from: string | ApiPoint; to: string | ApiPoint }
  | { type: "pen"; points: ApiPoint[] }
  | (ApiPoint & { type: "rect" | "ellipse" | "diamond" | "note" | "text" | "frame" | "database"; w: number; h: number })
);

type ApiContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "toolCall"; name: string; id: string; arguments: Record<string, unknown> }
  | { type: "thinking"; thinking: string };
type ApiEntryMessage = {
  role: string;
  content?: string | ApiContent[];
  timestamp: number;
  model?: string;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
};
type ApiStackMessage = ApiEntryMessage & {
  role: "system" | "assistant" | "user" | "toolResult";
  content: string | ApiContent[];
};
type ApiSource = "human" | "peer" | "tool" | "self" | "note" | "watcher";
type ApiOutcome = "success" | "failure" | "cancelled" | "suspended" | "interrupted";
type ApiMessageKind = "message" | "notice" | "watcher" | "note" | "interruption";
type ApiUsage = {
  runs: number;
  active_runs: number;
  inferences: number;
  responses: number;
  unknown_cost: number;
  usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  commands: number;
  active_commands: number;
  bash_load_seconds: number;
  terminals: number;
  active_terminals: number;
};
type ApiScoreEntry = { lane: string; seq: number; id: string; at: number };
type ApiApp = { name: string; path: string; revision: string };
type ApiObservation = {
  id: number;
  body: string;
  subject: string | null;
  author_id: string | null;
  author: string | null;
  source_entry_id: string | null;
  script_call_id: number | null;
  created_at: string;
  context_inference_id: number | null;
  focused_task_id: number | null;
  model: string | null;
  refs: string[];
};
type ApiCommand = {
  id: number;
  call_id: string;
  command: string;
  background: number;
  steer_lines: number;
  load: number;
  expect: "failure" | "success" | null;
  state: string;
  pgid: number | null;
  exit_code: number | null;
  mismatch: number | null;
  fork_entry_id: string | null;
  queued_at: string;
  started_at: string | null;
  ended_at: string | null;
};
type ApiTaskMessage = {
  person_id?: string | null;
  person_name?: string | null;
  responder_person_id?: string | null;
  decision_id: number | null;
  dismissed_by_person_id?: string | null;
  dismissed_by_person_name?: string | null;
  id: number;
  kind: ApiMessageKind;
  body: string;
  refs: string | null;
  attachments: string | null;
  answers: number | null;
  created_at: string;
  sender: string | null;
  responder: string | null;
  answered_by: number | null;
  dismissed_at: string | null;
  audience: {
    name: string;
    reason: "closer" | "participant" | "responder" | "to";
    delivered: 0 | 1;
    wake: 0 | 1 | null;
  }[];
};

export interface ApiResults<State = unknown, Skill = unknown, Metadata = unknown> {
  state: State;
  models: { model: string; context_window: number; input_price: number; output_price: number }[];
  decisionHistory: { rows: ApiDecisionRow[]; total: number; tasks: { task: number | null; count: number }[] };
  decisionDetail: ApiDecisionDetail;
  workspaceHistory: WorkspaceHistory;
  workspaceChanges: WorkspaceChangesList;
  workspaceAttribution: WorkspaceAttribution;
  usageHistory: UsageHistory;
  attachmentMetadata: { id: string; name: string; mimeType: string; size: number };
  attachment: Response;
  skills: { skills: Skill[] };
  canvases: ApiCanvas[];
  canvas: ApiCanvas & { document: { title: string; items: ApiCanvasItem[] } };
  agentRecord: {
    id: string;
    name: string;
    started_by: string | null;
    cwd: string;
    created_at: string;
    parent_id: string | null;
    parent_seq: number | null;
    model: string | null;
    effort: string | null;
    state: "idle" | "running";
    purpose: string | null;
    retired_at: string | null;
  };
  mentionEntries: { seq: number; id: string; label: string }[];
  entries: {
    seq: number;
    source: ApiSource;
    stack_version_id: number;
    entry: {
      id: string;
      parentId: string | null;
      timestamp: string;
      type: string;
      message?: ApiEntryMessage;
    };
  }[];
  decisionAnchors: (ApiDecisionRow & { seq: number })[];
  stackEdits: {
    created_at: string;
    before: number | null;
    after: number | null;
    id: number;
    base_seq: number;
    origin: "edit" | "fork" | "rollback" | "start";
    note: string | null;
  }[];
  score: {
    from: number;
    to: number;
    first: number;
    last: number;
    working: boolean;
    agents: { id: string; name: string; parent_id: string | null; started_by: string | null; created_at: string }[];
    runs: {
      lane: string;
      kind: "background" | "command" | "private" | "work";
      from: number;
      to: number;
      words: string;
      count: number;
    }[];
    marks: {
      lane: string | null;
      kind: string;
      at: number;
      open?: boolean;
      until?: number;
      from?: string;
      entry?: ApiScoreEntry | undefined;
      label: string;
      fact: string;
      count: number;
    }[];
    entries: ApiScoreEntry[];
    edges: { kind: "fork" | "start"; from: string; to: string; at: number }[];
  };
  inferences: {
    id: number;
    leaf_entry_id: string | null;
    model: string;
    effort: string;
    readings: string;
    stop_reason: string | null;
    error: string | null;
    created_at: string;
  }[];
  commands: ApiCommand[];
  commandTail: { rows: ApiCommand[]; views: number[] };
  scriptCalls: {
    id: number;
    name: string;
    arguments: string;
    result: string | null;
    result_json: string | null;
    is_error: 0 | 1 | null;
    seq: number;
    created_at: string;
  }[];
  workReturn: {
    run_id: number;
    trajectory_id: string;
    agent: string;
    task_id: number | null;
    started_at: string;
    ended_at: string;
    outcome: ApiOutcome;
    body: string;
    authored: number | null;
    entry_id: string | null;
    usd: number | null;
    commands: number;
    surprises: number;
    asks: { id: number; body: string; author: string | null; wake: number; peer: number }[];
    moreAsks: boolean;
    changes: { ref: string; removed: boolean }[];
    files: string[];
    moreChanges: boolean;
    result: string;
    notification: boolean;
    replyEntry: string | null;
    runs: number;
    shell: {
      total: number;
      surprises: number;
      commands: {
        id: number;
        owner: number;
        expect: string | null;
        state: string;
        exit_code: number | null;
        mismatch: number | null;
        background: number;
        command: string;
        clipped: number;
        entry?: string | undefined;
        launch: boolean;
      }[];
    };
    refs: string[];
  };
  timeline: {
    trajectories: {
      id: string;
      name: string;
      parent_id: string | null;
      parent_seq: number | null;
      started_by: string | null;
      created_at: string;
      start_seq: number | null;
    }[];
    entries: {
      trajectory_id: string;
      seq: number;
      id: string;
      at: string;
      type: string;
      role: string | null;
      source: ApiSource;
      stack_version_id: number;
      tool: string | null;
      call_id: string | null;
      is_error: number | null;
      calls: string | null;
    }[];
    inferences: {
      id: number;
      trajectory_id: string;
      leaf_entry_id: string | null;
      stack_version_id: number;
      model: string;
      stop_reason: string | null;
      error: string | null;
      created_at: string;
      context: number;
    }[];
    stack_versions: {
      id: number;
      trajectory_id: string;
      base_seq: number;
      message_count: number;
      origin: "edit" | "fork" | "rollback" | "start";
      note: string | null;
      created_at: string;
    }[];
    messages: {
      id: number;
      sender_id: string | null;
      task_id: number | null;
      line: string;
      is_request: number;
      responder_id: string | null;
      answers: number | null;
      created_at: string;
      answered_at: string | null;
      dismissed_at: string | null;
      deliveries: { trajectory_id: string; seq: number | null }[];
    }[];
    script_calls: {
      id: number;
      trajectory_id: string;
      name: string;
      is_error: number | null;
      seq: number;
      created_at: string;
    }[];
    hosts: {
      id: string;
      hostname: string;
      pid: number;
      started_at: string;
      stopped_at: string | null;
      stop: "checkpoint" | "crash" | "deliberate" | null;
    }[];
  };
  exchange: {
    id: number;
    created_at: string;
    sender: string;
    is_request: number;
    responder: string;
    answers: number | null;
    body: string;
    attachments: string | null;
    deliveries: { trajectory_id: string; name: string; id: string | null; seq: number | null }[];
  }[];
  compare: {
    headers: ({ created_at: string; context: number } | null | undefined)[];
    version: { name: string; owner: string; base_seq: number; note: string | null; message_count: number };
    baseEntry?: { id: string; seq: number } | undefined;
    calls: { id: string; seq: number; call_id: string }[];
  } | null;
  stack: ApiStackMessage[];
  entryOwner: { trajectory: string; id: string; retired_at: string | null; seq: number };
  codebaseEntries: CodebaseEntries;
  codebaseSearch: CodebaseSearch;
  codebaseGrep: CodebaseGrep;
  codebaseFile: CodebaseFile;
  pathAt: { entries?: { name: string; dir: boolean }[]; revision?: string };
  mentions: {
    messages: {
      id: number;
      task_id: number | null;
      kind: ApiMessageKind;
      body: string;
      refs: string | null;
      created_at: string;
      author: string | null;
      person_id: string | null;
      person_name: string | null;
      responder_person_id: string | null;
      responder: string | null;
      decision_id: number | null;
      answered_by: number | null;
      dismissed_at: string | null;
    }[];
    links: {
      id: number;
      from_ref: string;
      person_id: string | null;
      person_name: string | null;
      from_kind: string;
      relation: string;
      to_ref: string;
      note: string | null;
      source_entry_id: string | null;
      created_at: string;
      author: string | null;
    }[];
  };
  taskSummary: {
    status: {
      status: "draft" | "ready" | "blocked" | "closed";
      outcome: string | null;
      reason: string | null;
      refs: string | null;
      created_at: string;
      changed_by: string | null;
    } | null;
    completion: {
      id: string;
      task: number;
      outcome: "cancelled" | "failure" | "success" | "unspecified";
      result: unknown;
      detail: string | null;
      changedBy: string | null;
      completedAt: string;
      refs: string[];
    } | null;
    execution: {
      task: number;
      mode: "enabled" | "paused" | "cancelled";
      idle: boolean;
      runs: { runId: string; trajectoryId: string }[];
      commands: { id: number; trajectoryId: string }[];
    };
    runReturns: { outcome: "failure" | "success"; total: number; runId: string; agent: string }[];
    usage: { task_id: number; direct: ApiUsage; subtree: ApiUsage };
    activity: { first: string; last: string; bins: { responses: number; usd: number }[] } | null;
    budgets: {
      task_id: number;
      title: string;
      usd: number | null;
      responses: number | null;
      spent: number;
      completed: number;
      unknown: number;
      active_runs: number;
      active_commands: number;
      max_concurrent_runs: number | null;
      max_active_commands: number | null;
    }[];
    workspace: string;
    state: {
      scope: string;
      key: string;
      value: string;
      revision: number;
      ref: string;
      changed_by: string | null;
      created_at: string;
      refs: string[];
    }[];
    claims: {
      id: number;
      resource: string;
      task_id: number | null;
      owner_id: string | null;
      owner: string;
      acquired_at: string;
      mode: "shared" | "exclusive";
      expires_at: string | null;
    }[];
  };
  observations: ApiObservation[];
  observation: ApiObservation;
  messageWork: {
    root: { id: number; body: string; at: string; task: number | null; author: string | null; answer: number | null };
    visits: {
      id: string;
      name: string;
      entry: string | null;
      seq: number | null;
      message: number | null;
      via: { agent: { id: string; name: string }; receipt: string; operation: "fork" | "send" | "spawn" } | null;
      run?: {
        id: number;
        start: number;
        end: number;
        outcome: ApiOutcome | null;
        ended: string | null;
        wake: number;
        wakes: number;
        task: number | null;
        accounted: number;
        commands: number;
        cost: number;
        unknown: number;
        result: number | null;
        authored: number | null;
        excerpt: string | null;
      };
      repeated?: number;
      created: { id: number; title: string; receipt: string }[];
    }[];
    links: {
      id: number;
      author: string;
      relation: string;
      from_ref: string;
      to_ref: string;
      from_agent: string | null;
      to_agent: string | null;
    }[];
    limited: boolean;
  };
  message: {
    person_id?: string | null;
    person_name?: string | null;
    responder_person_id?: string | null;
    id: number;
    send_id: string | null;
    sender_id: string | null;
    task_id: number | null;
    kind: ApiMessageKind;
    body: string;
    refs?: string | null;
    attachments?: string | null;
    is_request: boolean | 0 | 1;
    responder_id: string | null;
    answers: number | null;
    command_id?: number | null;
    created_at: string;
    decision_id: number | null;
  };
  taskMessages: ApiTaskMessage[];
  taskMailPage: { rows: ApiTaskMessage[]; more: boolean };
  taskFiles: {
    entries: { name: string; dir: boolean; size: number | null; modified: string | null }[];
    total: number;
    scopedPreview: boolean;
  };
  taskLinks: {
    links: {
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
    total: number;
  };
  taskViews: Record<number, (ApiApp & Metadata)[]>;
  apps: (ApiApp & Metadata)[];
  viewNamed: { path: string; agent: string; task: null } | { path: string; agent: null; task: number };
  viewChoices: {
    id: number;
    created_at: string;
    person_id: string | null;
    person_name: string | null;
    option: string | null;
    item?: string | undefined;
  }[];
  file: Response;
  terminalRecord: {
    terminal: {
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
    };
    events: { actor: string; event: string; note: string | null; created_at: string }[];
  };
  terminalStream: Response;
  events: Response;
  watch: Response;
}

// Query fields that switch an endpoint from a complete list to a window.
export type ApiResultKey<K, I> = K extends "taskMessages"
  ? I extends { limit: number }
    ? "taskMailPage"
    : K
  : K extends "commands"
    ? I extends { after: number }
      ? "commandTail"
      : K
    : K;
