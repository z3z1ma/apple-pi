import { expandReference, parseReference, agentReferenceKey, formatAgentReference } from "../src/references.ts";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Group } from "./peers.ts";
import { listClaims, listTaskCompletions, listTasks, groupTaskState } from "./tasks.ts";
import { diagnosticRows } from "./readings.ts";
import { completionHistory, runCursor, runsByTask } from "./completions.ts";
import { taskExecution } from "./task-execution.ts";
import { profileProblem } from "./profile.ts";

/** The native counterpart of a harness reference. Agent identity is the group's canonical name. */
interface NativeReference {
  ref: string;
  kind: string;
  key: string;
  agent: string | null;
  /** Native session identity at resolution time; names alone can be reused. */
  session_id: string | null;
  revision: string | null;
  fragment: string | null;
}

interface NativeLink {
  id: number;
  from_ref: string;
  relation: string;
  to_ref: string;
  note: string | null;
  /** The group member who made the assertion; this is independent of either reference. */
  author: string;
  author_session_id: string | null;
  /** Name-based reference qualified by the immutable native session identity. */
  author_ref: string | null;
  /** The native session entry containing the link tool call, when one is available. */
  source_entry_id: string | null;
  created_at: string;
  from_kind: string;
  from_key: string;
  from_agent: string | null;
  from_session_id: string | null;
  from_revision: string | null;
  from_fragment: string | null;
  to_kind: string;
  to_key: string;
  to_agent: string | null;
  to_session_id: string | null;
  to_revision: string | null;
  to_fragment: string | null;
}

type Scalar = string | number | boolean | null;
type Row = Record<string, Scalar>;
type Source = (typeof SOURCES)[number];
export interface NativeQuery {
  source: Source;
  select?: string[];
  where?: Record<string, Scalar>;
  order_by?: string;
  descending?: boolean;
  limit?: number;
  offset?: number;
}
interface NativeEntryRow extends Row {
  trajectory: string;
  session_id: string;
  seq: number;
  id: string;
  parent_id: string | null;
  type: string;
  role: string | null;
  timestamp: string;
  tool_name: string | null;
  tool_call_id: string | null;
  text: string;
  entry: string;
}

const OBJECT = { additionalProperties: false } as const;
const SOURCES = [
  "trajectories",
  "peers",
  "entries",
  "messages",
  "links",
  "tasks",
  "task_completions",
  "task_state",
  "task_state_events",
  "stats",
  "run_results",
  "run_cursors",
  "task_runs",
  "task_execution",
  "claims",
  "schema",
] as const;
const LINK_COLUMNS = [
  "id",
  "from_ref",
  "relation",
  "to_ref",
  "note",
  "author",
  "author_session_id",
  "author_ref",
  "source_entry_id",
  "created_at",
  "from_kind",
  "from_key",
  "from_agent",
  "from_session_id",
  "from_revision",
  "from_fragment",
  "to_kind",
  "to_key",
  "to_agent",
  "to_session_id",
  "to_revision",
  "to_fragment",
] as const;
const SCHEMA: Record<Exclude<Source, "peers">, Record<string, string>> = {
  trajectories: {
    name: "string",
    state: "string",
    started_by: "string|null",
    cwd: "string",
    session_id: "string|null",
    session_file: "string",
    pending: "number",
    stopped: "boolean",
  },
  entries: {
    trajectory: "string",
    session_id: "string",
    seq: "number",
    id: "string",
    parent_id: "string|null",
    type: "string",
    role: "string|null",
    timestamp: "string",
    tool_name: "string|null",
    tool_call_id: "string|null",
    text: "string",
    entry: "json",
  },
  messages: {
    id: "string",
    sender: "string",
    recipient: "string",
    body: "string",
    entry_id: "string",
    created_at: "string",
  },
  links: Object.fromEntries(
    LINK_COLUMNS.map((column) => [
      column,
      column === "id"
        ? "number"
        : [
              "note",
              "author_session_id",
              "author_ref",
              "source_entry_id",
              "from_agent",
              "from_session_id",
              "from_revision",
              "from_fragment",
              "to_agent",
              "to_session_id",
              "to_revision",
              "to_fragment",
            ].includes(column)
          ? "string|null"
          : "string",
    ]),
  ),
  tasks: {
    version: "number",
    id: "number",
    title: "string",
    dir: "string",
    workspace: "string",
    parent_id: "number|null",
    status: "string",
    created_by: "string",
    created_session_id: "string",
    created_at: "string",
    source_entry_id: "string|null",
    source_task_id: "number|null",
    outcome: "string|null",
    blocked_reason: "string|null",
    blocked_refs: "string|null",
    updated_at: "string",
    participants: "json",
    status_history: "json",
  },
  task_completions: {
    id: "string",
    task: "number",
    outcome: "string",
    result: "json",
    detail: "string|null",
    changedBy: "string|null",
    completedAt: "string",
  },
  task_state: {
    task_id: "number",
    key: "string",
    value: "json",
    revision: "number",
    updated_by: "string",
    updated_session_id: "string",
    updated_at: "string",
  },
  task_state_events: {
    task_id: "number",
    key: "string",
    value: "json|null",
    revision: "number",
    updated_by: "string",
    updated_session_id: "string",
    updated_at: "string",
    removed: "boolean",
  },
  stats: {
    trajectory: "string",
    sessionId: "string",
    sampledAt: "string",
    contextPath: "string",
    acceptedContextRevision: "string|null",
    lastProjectionEstimate: "number|null",
    lastProjectionWindow: "number|null",
    requests: "number",
    observedSinceLoad: "json",
    settledRuns: "number",
    peerWakeRuns: "number",
    peerWakeNoToolRuns: "number",
    peerWakeNoToolCost: "number",
    taskMilestones: "json",
    scope: "string",
  },
  run_cursors: { cursor: "string" },
  run_results: {
    agent: "string",
    runId: "string",
    sessionId: "string",
    taskId: "number|null",
    startedAt: "string",
    completedAt: "string",
    outcome: "string",
    status: "string|null",
    message: "string|null",
    refs: "json|null",
    result: "json|null",
  },
  task_runs: {
    task: "number",
    runId: "string",
    agent: "string",
    sessionId: "string",
    startedAt: "string",
    completedAt: "string|null",
    outcome: "string|null",
    usage: "json|null",
  },
  task_execution: {
    task: "number",
    mode: "string",
    state: "string",
    idle: "boolean",
    budget: "json",
    active: "json",
    runs: "number",
    usage: "json",
    directUsage: "json",
    remaining: "json",
    scope: "string",
  },
  claims: {
    id: "string",
    resource: "string",
    task_id: "number|null",
    owner_id: "string",
    owner: "string",
    acquired_at: "string",
    mode: "string",
    expires_at: "string|null",
  },
  schema: { source: "string", column: "string", type: "string" },
};

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: undefined });
const key = (name: string) => name.replace(/^@/, "").toLowerCase();
type Member = Group["members"] extends Map<string, infer M> ? M : never;
function memberSessionId(group: Group, member: Member): string | null {
  return member.session?.sessionManager.getSessionId() ?? (member.origin === null ? group.sessionId : null);
}

/** Parse and canonicalize the harness reference grammar without resolving or opening its target. */
function nativeReference(written: string, group: Group): NativeReference {
  const parsed = parseReference(expandReference(written));
  const { kind, key, revision, fragment } = parsed;
  if (kind !== "trajectory" && kind !== "entry") return { ...parsed, agent: null, session_id: null };
  return memberReference(group, kind, key, revision, fragment);
}

function memberReference(
  group: Group,
  kind: string,
  referenceKey: string,
  revision: string | null,
  fragment: string | null,
): NativeReference {
  const [name, entry] = agentReferenceKey(referenceKey);
  const member = group.members.get(key(name));
  if (!member) throw Error(`No agent ${name} in this group; the reference was not recorded.`);
  const stored = formatAgentReference(kind, member.name, entry, revision, fragment);
  return {
    ref: stored,
    kind,
    key: entry ?? member.name,
    agent: member.name,
    session_id: memberSessionId(group, member),
    revision,
    fragment,
  };
}

function linksPath(group: Group): string {
  return join(group.dir, "records", "links.jsonl");
}

function readLinks(group: Group): NativeLink[] {
  const file = linksPath(group);
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").split("\n");
  // A final partial append is not yet a record. Any complete malformed line is explicit corruption.
  if (lines.at(-1) !== "") lines.pop();
  return lines
    .filter((line) => line.length)
    .map((line, index) => {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw Error(`Cannot introspect ${file}: malformed JSON at line ${index + 1}.`);
      }
      if (!value || typeof value !== "object" || !Number.isSafeInteger((value as NativeLink).id)) {
        throw Error(`Cannot introspect ${file}: invalid link at line ${index + 1}.`);
      }
      const link = value as NativeLink;
      // Additive fields are null for records written before stable session provenance.
      link.author_session_id ??= null;
      link.author_ref ??= null;
      link.from_session_id ??= null;
      link.to_session_id ??= null;
      return link;
    });
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block && typeof block === "object" && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
}

function entryText(entry: SessionEntry): string {
  if (entry.type === "message") return "content" in entry.message ? contentText(entry.message.content) : "";
  if (entry.type === "custom_message") return contentText(entry.content);
  if (entry.type === "compaction" || entry.type === "branch_summary") return entry.summary;
  return "";
}

function nativeFile(member: Member): { sessionId: string; entries: SessionEntry[] } {
  const sessionId = member.session?.sessionManager.getSessionId() ?? "(unknown)";
  if (member.sessionFile === "(in memory)" || !existsSync(member.sessionFile)) {
    return { sessionId, entries: member.session?.sessionManager.getEntries() ?? [] };
  }
  let source: string;
  try {
    source = readFileSync(member.sessionFile, "utf8");
  } catch (error) {
    throw Error(
      `Cannot introspect ${member.name}'s native session: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseNativeFile(member.sessionFile, source, sessionId);
}

function parseNativeFile(
  file: string,
  source: string,
  sessionId: string,
): { sessionId: string; entries: SessionEntry[] } {
  const lines = source.split("\n");
  if (lines.at(-1) !== "") lines.pop();
  let session = sessionId;
  const entries: SessionEntry[] = [];
  for (const [index, line] of lines.entries()) {
    if (!line) continue;
    let record: { type?: unknown; id?: unknown } | null;
    try {
      record = JSON.parse(line);
    } catch {
      throw Error(`Cannot introspect ${file}: malformed JSON at line ${index + 1}.`);
    }
    if (!record || typeof record.type !== "string" || typeof record.id !== "string") continue;
    if (record.type === "session") session = record.id;
    else entries.push(record as SessionEntry);
  }
  return { sessionId: session, entries };
}

function trajectoryRows(group: Group): Row[] {
  return [...group.members.values()].map((member) => ({
    name: member.name,
    state: member.stopped ? "stopped" : member.stopping ? "stopping" : member.idle() ? "idle" : "running",
    started_by: member.origin,
    cwd: member.cwd ?? group.cwd,
    session_id: memberSessionId(group, member),
    session_file: member.sessionFile,
    pending: member.mailbox.length,
    stopped: member.stopped,
  }));
}

// Read each session once. Messages should not require serializing and parsing
// every tool payload, image and context revision in the peer group.
function* nativeSessions(group: Group) {
  const seen = new Set<string>();
  for (const member of group.members.values()) {
    if (seen.has(member.sessionFile)) continue;
    seen.add(member.sessionFile);
    yield { trajectory: member.name, ...nativeFile(member) };
  }
}

function entryRow(trajectory: string, sessionId: string, entry: SessionEntry, seq: number): NativeEntryRow {
  const message = entry.type === "message" ? entry.message : undefined;
  const toolResult = message?.role === "toolResult" ? message : undefined;
  // Queries can filter, sort or project on either field. Only compute it on
  // first access (normally after filtering, ordering and slicing the page).
  let text: string | undefined;
  let json: string | undefined;
  return {
    trajectory,
    session_id: sessionId,
    seq,
    id: entry.id,
    parent_id: entry.parentId,
    type: entry.type,
    role: message?.role ?? null,
    timestamp: entry.timestamp,
    tool_name: toolResult?.toolName ?? null,
    tool_call_id: toolResult?.toolCallId ?? null,
    get text() {
      return (text ??= entryText(entry));
    },
    get entry() {
      return (json ??= JSON.stringify(entry));
    },
  };
}
function entryRows(group: Group): NativeEntryRow[] {
  const rows: NativeEntryRow[] = [];
  for (const { trajectory, sessionId, entries } of nativeSessions(group)) {
    entries.forEach((entry, seq) => rows.push(entryRow(trajectory, sessionId, entry, seq)));
  }
  return rows;
}

function selectedMessageRows(trajectory: string, entry: Extract<SessionEntry, { type: "message" }>): Row[] {
  if (entry.message.role !== "toolResult" || entry.message.toolName !== "select") return [];
  const details = entry.message.details as
    | { messages?: { id: string; from: string; text: string; refs?: string[] }[] }
    | undefined;
  return (details?.messages ?? []).map((message) => ({
    id: message.id,
    sender: message.from,
    recipient: trajectory,
    body: `From: ${message.from}\n${message.text}${message.refs?.length ? `\nReferences: ${message.refs.join(", ")}` : ""}`,
    entry_id: entry.id,
    created_at: entry.timestamp,
  }));
}
function deliveredMessages(trajectory: string, entry: SessionEntry): Row[] {
  if (entry.type === "message") return selectedMessageRows(trajectory, entry);
  if (entry.type !== "custom_message" || entry.customType !== "apple-pi.message") return [];
  const details =
    entry.details && typeof entry.details === "object" ? (entry.details as { id?: unknown; from?: unknown }) : {};
  return [
    {
      id: typeof details.id === "string" ? details.id : entry.id,
      sender: typeof details.from === "string" ? details.from : "unknown",
      recipient: trajectory,
      body: contentText(entry.content),
      entry_id: entry.id,
      created_at: entry.timestamp,
    },
  ];
}
function messageRows(group: Group): Row[] {
  const rows: Row[] = [];
  for (const { trajectory, entries } of nativeSessions(group)) {
    for (const entry of entries) {
      for (const row of deliveredMessages(trajectory, entry)) rows.push(row);
    }
  }
  return rows;
}

function taskRows(group: Group): Row[] {
  return listTasks(group).map((task) => ({
    version: task.version,
    id: task.id,
    title: task.title,
    dir: task.dir,
    workspace: task.workspace ?? join(task.dir, "workspace"),
    parent_id: task.parent_id,
    status: task.status,
    created_by: task.created_by,
    created_session_id: task.created_session_id,
    created_at: task.created_at,
    source_entry_id: task.source_entry_id,
    source_task_id: task.source_task_id,
    outcome: task.outcome,
    blocked_reason: task.blocked_reason,
    blocked_refs: task.blocked_refs === null ? null : JSON.stringify(task.blocked_refs),
    updated_at: task.updated_at,
    participants: JSON.stringify(task.participants),
    status_history: JSON.stringify(task.status_history),
  }));
}

function schemaRows(): Row[] {
  return Object.entries(SCHEMA).flatMap(([source, columns]) =>
    Object.entries(columns).map(([column, type]) => ({ source, column, type })),
  );
}

function compare(a: Scalar | undefined, b: Scalar | undefined): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

const ROWS: Record<Exclude<Source, "peers">, (group: Group) => Row[]> = {
  trajectories: trajectoryRows,
  entries: entryRows,
  messages: messageRows,
  links: (group) => readLinks(group) as unknown as Row[],
  tasks: taskRows,
  task_completions: (group) =>
    listTaskCompletions(group).map((completion) => ({
      ...completion,
      result: JSON.stringify(completion.result),
    })),
  task_state: (group) =>
    groupTaskState(group).states.map((state) => ({ ...state, value: JSON.stringify(state.value) })),
  task_state_events: (group) =>
    groupTaskState(group).events.map((event) => ({
      ...event,
      value: event.removed ? null : JSON.stringify(event.value),
    })),
  stats: diagnosticRows,
  run_cursors: (group) => [{ cursor: runCursor(group) }],
  run_results: (group) =>
    completionHistory(group).map((run) => ({
      ...run,
      taskId: run.taskId ?? null,
      status: run.status ?? null,
      message: run.message ?? null,
      refs: JSON.stringify(run.refs) ?? null,
      result: JSON.stringify(run.result) ?? null,
    })),
  task_runs: (group) => executionRows(group, "task_runs"),
  task_execution: (group) => executionRows(group, "task_execution"),
  claims: (group) => listClaims(group) as unknown as Row[],
  schema: schemaRows,
};

function rowsForSource(group: Group, source: Exclude<Source, "peers">): Row[] {
  return ROWS[source](group);
}

function executionRows(group: Group, source: "task_runs" | "task_execution"): Row[] {
  const tasks = listTasks(group);
  if (!tasks.length) return [];
  const journal = runsByTask(group);
  if (source === "task_runs")
    return tasks.flatMap((task) =>
      (journal.get(task.id) ?? []).map(({ run, completion, usage }) => ({
        task: task.id,
        runId: run.runId,
        agent: run.agent,
        sessionId: run.sessionId,
        startedAt: run.startedAt,
        completedAt: completion?.completedAt ?? null,
        outcome: completion?.outcome ?? null,
        usage: usage ? JSON.stringify(usage) : null,
      })),
    );
  return tasks.map(({ id }) => {
    const { budget, active, usage, directUsage, remaining, ...execution } = taskExecution(group, id, {
      tasks,
      journal,
    });
    return {
      ...execution,
      budget: JSON.stringify(budget),
      active: JSON.stringify(active),
      usage: JSON.stringify(usage),
      directUsage: JSON.stringify(directUsage),
      remaining: JSON.stringify(remaining),
    };
  });
}

function queryColumns(source: Exclude<Source, "peers">, query: NativeQuery): string[] {
  const available = Object.keys(SCHEMA[source]);
  for (const column of [
    ...Object.keys(query.where ?? {}),
    ...(query.select ?? []),
    ...(query.order_by ? [query.order_by] : []),
  ]) {
    if (!available.includes(column)) throw Error(`No column ${column} in ${source}. Columns: ${available.join(", ")}.`);
  }
  return query.select ?? available;
}

function projectColumn(row: Row, source: Exclude<Source, "peers">, column: string): Scalar {
  const value = row[column];
  if (value === undefined) {
    if (SCHEMA[source][column]?.endsWith("|null")) return null;
    throw Error(`Invalid ${source} record: missing column ${column}.`);
  }
  return value;
}

export function queryRecords(group: Group, query: NativeQuery): { columns: string[]; rows: Scalar[][] } {
  const source = query.source === "peers" ? "trajectories" : query.source;
  const columns = queryColumns(source, query);
  const where = Object.entries(query.where ?? {});
  const all = rowsForSource(group, source);
  const filtered = all.filter((row) => where.every(([column, value]) => row[column] === value));
  if (query.order_by) {
    const column = query.order_by;
    const direction = query.descending ? -1 : 1;
    filtered.sort((a, b) => direction * compare(a[column], b[column]));
  }
  const rows = filtered
    .slice(query.offset ?? 0, (query.offset ?? 0) + (query.limit ?? 100))
    .map((row) => columns.map((column) => projectColumn(row, source, column)));
  return { columns, rows };
}

/**
 * Passive group-local records: native session inspection and attributed links. There is deliberately
 * no SQL, host API, target resolution, notification, task mutation or other execution in a query.
 */
export function installRecords(
  pi: ExtensionAPI,
  current: () => { group: Group; name: string } | undefined,
  refreshDiagnostics: (ctx: ExtensionContext) => void,
): void {
  const need = (ctx: ExtensionContext) => {
    const problem = profileProblem(pi, ctx);
    if (problem) throw Error(problem);
    const me = current();
    if (!me || me.group.closed) throw Error("No live Apple Pi peer group in this session.");
    const member = me.group.members.get(key(me.name));
    if (member?.stopped || member?.stopping) throw Error(`${me.name} is stopped and cannot inspect or create records.`);
    return me;
  };

  pi.registerTool({
    name: "link",
    label: "Record link",
    description:
      "Record an attributed, directed assertion `from` one reference `relation` `to` another. The group records your name, the time and the current native entry; it delivers nothing and changes nothing else. References: task:<id>, trajectory:<name>, entry:<trajectory>/<id>, message:<id>, link:<id>, file:<absolute path>, concept:<name>, human, or a URL/provider ID; @<revision> and #<fragment> are retained.",
    parameters: Type.Object(
      { from: Type.String(), relation: Type.String(), to: Type.String(), note: Type.Optional(Type.String()) },
      OBJECT,
    ),
    async execute(_id, { from, relation, to, note }, _signal, _update, ctx) {
      const { group, name } = need(ctx);
      const member = group.members.get(key(name))!;
      const authorSessionId = memberSessionId(group, member);
      const source = nativeReference(from, group);
      const target = nativeReference(to, group);
      const links = readLinks(group);
      const id = links.reduce((maximum, link) => Math.max(maximum, link.id), 0) + 1;
      const link: NativeLink = {
        id,
        from_ref: source.ref,
        relation,
        to_ref: target.ref,
        note: note ?? null,
        author: name,
        author_session_id: authorSessionId,
        author_ref: authorSessionId ? `trajectory:${name}@session:${authorSessionId}` : null,
        source_entry_id: ctx.sessionManager.getEntries().at(-1)?.id ?? null,
        created_at: new Date().toISOString(),
        from_kind: source.kind,
        from_key: source.key,
        from_agent: source.agent,
        from_session_id: source.session_id,
        from_revision: source.revision,
        from_fragment: source.fragment,
        to_kind: target.kind,
        to_key: target.key,
        to_agent: target.agent,
        to_session_id: target.session_id,
        to_revision: target.revision,
        to_fragment: target.fragment,
      };
      const file = linksPath(group);
      mkdirSync(join(group.dir, "records"), { recursive: true, mode: 0o700 });
      // One synchronous append and no intervening await: peer tool calls in this process cannot duplicate an id.
      appendFileSync(file, JSON.stringify(link) + "\n", { encoding: "utf8", mode: 0o600 });
      return text(`Recorded link:${id}.`);
    },
  });

  pi.registerTool({
    name: "introspect",
    label: "Inspect native records",
    description:
      "Query local records (not SQL). source:schema lists columns; where matches exact values. Default limit 100. run_results: current sessions, newest first; run_cursors: one group-wide dispatch cursor. stats: observed since extension load. Returns {columns,rows}.",
    parameters: Type.Object(
      {
        source: Type.Enum([...SOURCES]),
        select: Type.Optional(Type.Array(Type.String(), { minItems: 1 })),
        where: Type.Optional(
          Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()])),
        ),
        order_by: Type.Optional(Type.String()),
        descending: Type.Optional(Type.Boolean()),
        offset: Type.Optional(Type.Integer({ minimum: 0 })),
        limit: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000 })),
      },
      OBJECT,
    ),
    async execute(_id, query, _signal, _update, ctx) {
      const { group } = need(ctx);
      if (query.source === "stats") refreshDiagnostics(ctx);
      const result = queryRecords(group, query);
      return text(
        `{"columns":${JSON.stringify(result.columns)},"rows":[\n${result.rows.map((row) => JSON.stringify(row)).join(",\n")}\n]}`,
      );
    },
  });
}
