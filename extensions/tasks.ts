import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Group } from "./peers.ts";
import { profileProblem } from "./profile.ts";

/** Native, file-backed tasks shared by every member of one live peer group. */
type TaskStatus = "draft" | "ready" | "closed";
interface TaskParticipation {
  name: string;
  /** Native session identity: a later peer that reuses name is a different participant. */
  session_id: string;
  joined_at: string;
  left_at: string | null;
}
interface TaskStatusChange {
  status: TaskStatus;
  outcome: string | null;
  changed_by: string;
  changed_session_id: string;
  changed_at: string;
}
export interface TaskRecord {
  version: 1;
  id: number;
  title: string;
  dir: string;
  parent_id: number | null;
  status: TaskStatus;
  created_by: string;
  created_session_id: string;
  created_at: string;
  source_entry_id: string | null;
  source_task_id: number | null;
  outcome: string | null;
  updated_at: string;
  participants: TaskParticipation[];
  status_history: TaskStatusChange[];
}
interface TaskFocus {
  name: string;
  session_id: string;
  task: number;
}
export interface TaskDetails extends TaskRecord {
  file: string;
  /** null means task.md was removed after creation. */
  description: string | null;
  /** Current group members who have not left; participants remains full history. */
  current_participants: TaskParticipation[];
  /** All durable focus records, including disconnected native sessions. */
  focus: TaskFocus[];
  /** Names focused in the current group generation only. */
  focused: string[];
}
export type TaskCurrent = () => { group: Group; name: string } | undefined;

/** Native state is separate from lifecycle metadata and task.md. */
type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue };
export interface TaskState {
  task_id: number;
  key: string;
  value: JSONValue;
  revision: number;
  updated_by: string;
  updated_session_id: string;
  updated_at: string;
}
interface StateFile {
  version: 1;
  revision: number;
  states: TaskState[];
}
export interface Claim {
  id: string;
  resource: string;
  task_id: number | null;
  owner_id: string;
  owner: string;
  acquired_at: string;
}

const OBJECT = { additionalProperties: false } as const;
const ID = Type.Integer({ minimum: 1 });
const STATUS = Type.Union([Type.Literal("draft"), Type.Literal("ready"), Type.Literal("closed")]);
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const now = () => new Date().toISOString();
const lineCount = (text: string) => (text ? text.replace(/\n$/, "").split("\n").length : 0);
const text = (value: string, details?: unknown) => ({ content: [{ type: "text" as const, text: value }], details });

export function tasksRoot(group: Group): string {
  return join(group.dir, "tasks");
}
function metadataFile(group: Group, id: number): string {
  return join(tasksRoot(group), String(id), "task.json");
}
function focusFile(group: Group): string {
  return join(tasksRoot(group), "focus.json");
}

function atomicWrite(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(file), `.${randomUUID()}.tmp`);
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  try {
    renameSync(temporary, file);
  } finally {
    try {
      unlinkSync(temporary);
    } catch {
      /* already renamed */
    }
  }
}

function readOptionalFile<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

function stateFile(group: Group): string {
  return join(tasksRoot(group), "state.json");
}
function claimFile(group: Group): string {
  return join(tasksRoot(group), "claims.json");
}
function stateData(group: Group): StateFile {
  const data: StateFile = readOptionalFile(stateFile(group), { version: 1, revision: 0, states: [] });
  if (data.version !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0 || !Array.isArray(data.states))
    throw Error(`Invalid task state: ${stateFile(group)}`);
  return data;
}
export function listTaskStates(group: Group, id: number): TaskState[] {
  record(group, id);
  return stateData(group).states.filter((state) => state.task_id === id);
}
export function readTaskState(group: Group, id: number, key: string): TaskState | null {
  return listTaskStates(group, id).find((state) => state.key === key) ?? null;
}
function checkedKey(key: string): string {
  if (typeof key !== "string" || !key.trim()) throw Error("A nonempty key or resource is required.");
  return key;
}
interface StateOptions {
  key?: string | undefined;
  value?: unknown;
  remove?: boolean | undefined;
  expected?: number | null | undefined;
}
function jsonValue(value: unknown): value is JSONValue {
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(jsonValue);
  if (typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === null || prototype === Object.prototype) && Object.values(value).every(jsonValue);
}
function stateMutation(options: StateOptions): boolean {
  const { key, value, remove, expected } = options;
  const write = value !== undefined || remove === true;
  if (remove && value !== undefined) throw Error("Specify value or remove, not both.");
  if ((write || expected !== undefined) && key === undefined) throw Error("State mutations need a key.");
  if (expected !== undefined && !write) throw Error("Expected revision applies only to state mutations.");
  return write;
}
function checkExpected(expected: StateOptions["expected"]): void {
  if (expected !== undefined && expected !== null && (!Number.isSafeInteger(expected) || expected < 1))
    throw Error("Expected revision must be a positive integer or null (absent).");
}
function taskState(group: Group, actor: Actor, id: number, options: StateOptions) {
  const write = stateMutation(options);
  checkExpected(options.expected);
  record(group, id);
  const data = stateData(group);
  const states = data.states.filter((state) => state.task_id === id);
  if (options.key === undefined) return { states };
  const key = checkedKey(options.key);
  const current = states.find((state) => state.key === key) ?? null;
  if (!write) return { current };
  return applyState(group, data, actor, id, key, options, current);
}
function applyState(
  group: Group,
  data: StateFile,
  actor: Actor,
  id: number,
  key: string,
  options: StateOptions,
  current: TaskState | null,
) {
  if (options.expected !== undefined && (current?.revision ?? null) !== options.expected)
    return { applied: false, current };
  if (options.remove && !current) return { applied: true, current: null };
  return { applied: true, current: writeState(group, data, actor, id, key, options) };
}
function writeState(
  group: Group,
  data: StateFile,
  actor: Actor,
  id: number,
  key: string,
  options: StateOptions,
): TaskState | null {
  if (!options.remove && !jsonValue(options.value)) throw Error("Task state needs a JSON value.");
  const revision = data.revision + 1;
  if (!Number.isSafeInteger(revision)) throw Error("Task state revision exhausted.");
  const next: TaskState | null = options.remove
    ? null
    : {
        task_id: id,
        key,
        value: options.value as JSONValue,
        revision,
        updated_by: actor.name,
        updated_session_id: actor.sessionId,
        updated_at: now(),
      };
  data.revision = revision;
  data.states = data.states.filter((state) => state.task_id !== id || state.key !== key);
  if (next) data.states.push(next);
  atomicWrite(stateFile(group), data);
  group.changed?.();
  return next;
}
function rawClaims(group: Group): Claim[] {
  const data = readOptionalFile(claimFile(group), { version: 1, claims: [] as Claim[] });
  if (data.version !== 1 || !Array.isArray(data.claims)) throw Error(`Invalid task claims: ${claimFile(group)}`);
  return data.claims;
}
/** Claim ownership is native session identity; disconnected generations cannot hold a live claim. */
export function listClaims(group: Group): Claim[] {
  const live = currentSessionIds(group);
  return rawClaims(group).filter((claim) => live.has(claim.owner_id));
}
export function inspectClaim(group: Group, resource: string): Claim | null {
  return listClaims(group).find((claim) => claim.resource === resource) ?? null;
}
function saveClaims(group: Group, claims: Claim[]): void {
  atomicWrite(claimFile(group), { version: 1, claims });
  group.changed?.();
}
export function releaseClaims(group: Group, sessionId: string): void {
  const claims = rawClaims(group);
  const remaining = claims.filter((claim) => claim.owner_id !== sessionId);
  if (claims.length !== remaining.length) saveClaims(group, remaining);
}
/** Check and mutate with no async boundary: all peers in a live Group share one JS event loop. */
function claimResource(group: Group, actor: Actor, resource: string, task?: number, release = false) {
  checkedKey(resource);
  if (task !== undefined) record(group, task);
  const claims = listClaims(group);
  const claim = claims.find((candidate) => candidate.resource === resource) ?? null;
  if (release) {
    if (!claim || (actor.sessionId !== HUMAN.sessionId && claim.owner_id !== actor.sessionId))
      return { released: false, claim };
    saveClaims(
      group,
      claims.filter((candidate) => candidate !== claim),
    );
    return { released: true, claim: null };
  }
  if (claim) return { acquired: claim.owner_id === actor.sessionId, claim };
  const next: Claim = {
    id: randomUUID(),
    resource,
    task_id: task ?? null,
    owner_id: actor.sessionId,
    owner: actor.name,
    acquired_at: now(),
  };
  saveClaims(group, [...claims, next]);
  return { acquired: true, claim: next };
}

function record(group: Group, id: number): TaskRecord {
  if (!Number.isSafeInteger(id) || id < 1) throw Error(`Invalid task ID ${id}.`);
  const file = metadataFile(group, id);
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw Error(`No task ${id} in this group.`);
    throw Error(`Task ${id} metadata is unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const task = value as TaskRecord;
  if (!validTask(task, id)) throw Error(`Task ${id} metadata is invalid: ${file}`);
  return task;
}

function validTask(task: TaskRecord, id: number): boolean {
  return (
    !!task &&
    task.version === 1 &&
    task.id === id &&
    typeof task.title === "string" &&
    typeof task.dir === "string" &&
    ["draft", "ready", "closed"].includes(task.status) &&
    Array.isArray(task.participants) &&
    Array.isArray(task.status_history)
  );
}

function focused(group: Group): TaskFocus[] {
  try {
    const value: unknown = JSON.parse(readFileSync(focusFile(group), "utf8"));
    const entries =
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (value as { version?: unknown }).version === 1 &&
      Array.isArray((value as { focus?: unknown }).focus)
        ? (value as { focus: unknown[] }).focus
        : undefined;
    if (!entries) throw Error("focus.json needs {version:1,focus:[...]}; name-only focus is not safely attributable");
    return entries.map((entry: unknown) => {
      const focus = entry as TaskFocus;
      if (
        !focus ||
        typeof focus.name !== "string" ||
        typeof focus.session_id !== "string" ||
        !Number.isSafeInteger(focus.task) ||
        focus.task < 1
      )
        throw Error("Invalid focus entry");
      return { name: focus.name, session_id: focus.session_id, task: focus.task };
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw Error(`Task focus is unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function saveFocus(group: Group, focus: TaskFocus[]): void {
  atomicWrite(focusFile(group), { version: 1, focus });
}

function currentSessionIds(group: Group): Set<string> {
  const ids = new Set<string>();
  for (const member of group.members.values()) {
    if (member.stopped) continue;
    try {
      if (member.session) ids.add(member.session.sessionManager.getSessionId());
      else if (member.origin === null) ids.add(group.sessionId);
    } catch {
      /* a disposed stale member is not a current task identity */
    }
  }
  return ids;
}

/** A synchronous, passive projection for native record introspection and human review. */
export function listTasks(group: Group): TaskRecord[] {
  let entries;
  try {
    entries = readdirSync(tasksRoot(group), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isDirectory() && /^[1-9][0-9]*$/.test(entry.name))
    .map((entry) => record(group, Number(entry.name)))
    .sort((a, b) => a.id - b.id);
}

/** Read metadata and the current task.md without needing an ExtensionContext. */
export function readTask(group: Group, id: number): TaskDetails {
  const task = record(group, id);
  const file = join(task.dir, "task.md");
  let description: string | null;
  try {
    description = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    description = null;
  }
  const focus = focused(group);
  const live = currentSessionIds(group);
  return {
    ...task,
    file,
    description,
    current_participants: task.participants.filter((p) => !p.left_at && live.has(p.session_id)),
    focus,
    focused: focus.filter((f) => f.task === id && live.has(f.session_id)).map((f) => f.name),
  };
}

function checkedTitle(title: string): string {
  const value = title.trim();
  if (!value) throw Error("A task needs a title.");
  if (value.includes("\n") || value.includes("\r"))
    throw Error("A task's title is one line; its detail goes in body or task.md.");
  return value;
}

function nextId(group: Group): number {
  let entries;
  try {
    entries = readdirSync(tasksRoot(group), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 1;
    throw error;
  }
  return (
    entries.reduce((max, entry) => (/^[1-9][0-9]*$/.test(entry.name) ? Math.max(max, Number(entry.name)) : max), 0) + 1
  );
}

interface CreateOptions {
  body?: string | undefined;
  path?: string | undefined;
  parent?: number | undefined;
  sourceEntryId?: string | null;
}
interface Actor {
  name: string;
  sessionId: string;
}
const HUMAN: Actor = { name: "human", sessionId: "human" };
function initializeTaskDirectory(group: Group, id: number, dir: string, body: string | undefined): void {
  const file = join(dir, "task.md");
  if (body !== undefined && existsSync(file)) throw Error(`${file} already exists; nothing was done.`);
  const metadataDir = join(tasksRoot(group), String(id));
  mkdirSync(tasksRoot(group), { recursive: true, mode: 0o700 });
  // Reserving the numeric directory before any await makes ID allocation atomic in this process.
  mkdirSync(metadataDir, { recursive: false, mode: 0o700 });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (body !== undefined || !existsSync(file)) writeFileSync(file, body ?? "", { mode: 0o600, flag: "wx" });
}

function createTask(group: Group, actor: Actor, title: string, options: CreateOptions): TaskDetails {
  title = checkedTitle(title);
  if (options.parent !== undefined) record(group, options.parent);
  const id = nextId(group);
  const dir = options.path === undefined ? join(tasksRoot(group), String(id)) : resolve(group.cwd, options.path);
  initializeTaskDirectory(group, id, dir, options.body);
  const timestamp = now();
  const task: TaskRecord = {
    version: 1,
    id,
    title,
    dir,
    parent_id: options.parent ?? null,
    status: "draft",
    created_by: actor.name,
    created_session_id: actor.sessionId,
    created_at: timestamp,
    source_entry_id: options.sourceEntryId ?? null,
    source_task_id: focused(group).find((f) => f.session_id === actor.sessionId)?.task ?? null,
    outcome: null,
    updated_at: timestamp,
    participants: [],
    status_history: [],
  };
  atomicWrite(metadataFile(group, id), task);
  return readTask(group, id);
}

function save(group: Group, task: TaskRecord): void {
  task.updated_at = now();
  atomicWrite(metadataFile(group, task.id), task);
}

function workOn(group: Group, actor: Actor, id: number, pickup: boolean): { task: TaskDetails; joined: boolean } {
  const task = record(group, id);
  const live = currentSessionIds(group);
  const current = task.participants.filter((p) => !p.left_at && live.has(p.session_id));
  if (pickup && (task.status !== "ready" || current.length))
    throw Error(`Task ${id} is not ready and unoccupied; nothing changed.`);
  let participation = task.participants.find((p) => !p.left_at && p.session_id === actor.sessionId);
  const joined = !participation;
  if (!participation) {
    participation = { name: actor.name, session_id: actor.sessionId, joined_at: now(), left_at: null };
    task.participants.push(participation);
    save(group, task);
  }
  const focus = focused(group);
  const existing = focus.find((f) => f.session_id === actor.sessionId);
  if (existing) {
    existing.name = actor.name;
    existing.task = id;
  } else focus.push({ name: actor.name, session_id: actor.sessionId, task: id });
  saveFocus(group, focus);
  return { task: readTask(group, id), joined };
}

function leaveTask(group: Group, actor: Actor, id: number): void {
  const task = record(group, id);
  const participation = task.participants.find((p) => !p.left_at && p.session_id === actor.sessionId);
  if (!participation) throw Error(`You are not a participant in task ${id}.`);
  participation.left_at = now();
  save(group, task);
  const focus = focused(group);
  const remaining = focus.filter((f) => !(f.session_id === actor.sessionId && f.task === id));
  if (remaining.length !== focus.length) saveFocus(group, remaining);
}

function setTitle(group: Group, id: number, title: string): TaskDetails {
  const task = record(group, id);
  title = checkedTitle(title);
  if (title === task.title) throw Error(`Task ${id} already has this title; nothing changed.`);
  task.title = title;
  save(group, task);
  return readTask(group, id);
}

function setStatus(group: Group, actor: Actor, id: number, status: TaskStatus, outcome?: string): TaskDetails {
  const task = record(group, id);
  if (task.status === status) throw Error(`Task ${id} is already ${status}.`);
  if (status === "closed" && !outcome?.trim()) throw Error("Closing a task needs an outcome or reference.");
  task.status = status;
  task.outcome = status === "closed" ? outcome!.trim() : null;
  task.status_history.push({
    status,
    outcome: task.outcome,
    changed_by: actor.name,
    changed_session_id: actor.sessionId,
    changed_at: now(),
  });
  save(group, task);
  group.changed?.();
  return readTask(group, id);
}

function currentParticipants(group: Group, task: TaskRecord): TaskParticipation[] {
  const live = currentSessionIds(group);
  return task.participants.filter((p) => !p.left_at && live.has(p.session_id));
}

function summary(group: Group, task: TaskDetails): string {
  const active = currentParticipants(group, task).map(
    (p) => `${p.name}${task.focused.some((n) => sameName(n, p.name)) ? " (focused)" : ""}`,
  );
  return [
    `Task ${task.id} “${task.title}” · ${task.status} · ${task.dir}`,
    `${task.file}: ${task.description === null ? "no file" : task.description ? `${lineCount(task.description)} line${lineCount(task.description) === 1 ? "" : "s"}` : "empty"}`,
    `On it: ${active.join(", ") || "nobody"}`,
    task.parent_id !== null && `Part of task ${task.parent_id}`,
    task.outcome && `Outcome: ${task.outcome}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function listing(group: Group): string {
  const tasks = listTasks(group);
  if (!tasks.length) return "No tasks.";
  const focus = focused(group);
  const live = currentSessionIds(group);
  return tasks
    .map((task) => {
      const people = currentParticipants(group, task).map((p) => p.name);
      const focusedBy = focus.filter((f) => f.task === task.id && live.has(f.session_id)).map((f) => f.name);
      return `${task.id}\t${task.status}\t${task.title}\t${task.dir}\tparticipants ${people.join(",") || "none"}\tfocus ${focusedBy.join(",") || "none"}`;
    })
    .join("\n");
}

function full(group: Group, task: TaskDetails): string {
  return `${summary(group, task)}\n\n${task.description === null ? `Description file is missing: ${task.file}` : task.description || "(empty description)"}`;
}

function taskSessionId(
  group: Group,
  member: Group["members"] extends Map<string, infer M> ? M : never,
): string | undefined {
  return member.session
    ? member.session.sessionManager.getSessionId()
    : member.origin === null
      ? group.sessionId
      : undefined;
}

function need(pi: ExtensionAPI, current: TaskCurrent, ctx: ExtensionContext): { group: Group; actor: Actor } {
  const problem = profileProblem(pi, ctx);
  if (problem) throw Error(problem);
  const me = current();
  if (!me || me.group.closed) throw Error("No live Apple Pi peer group in this session.");
  const member = me.group.members.get(me.name.toLowerCase());
  if (member?.stopped || member?.stopping) throw Error(`${me.name} is stopped and cannot manage tasks.`);
  if (!member) throw Error(`${me.name} is not a member of this peer group.`);
  const sessionId = taskSessionId(me.group, member);
  if (!sessionId) throw Error(`${me.name} has no native session identity for task participation.`);
  return { group: me.group, actor: { name: me.name, sessionId } };
}

function commandGroup(pi: ExtensionAPI, current: TaskCurrent, ctx: ExtensionCommandContext): Group | undefined {
  if (!ctx.hasUI || (ctx.mode !== "tui" && ctx.mode !== "rpc")) {
    ctx.ui.notify("Apple Pi task commands require interactive TUI or RPC mode.", "warning");
    return undefined;
  }
  const problem = profileProblem(pi, ctx);
  if (problem) {
    ctx.ui.notify(problem, "warning");
    return undefined;
  }
  const me = current();
  if (!me || me.group.closed) {
    ctx.ui.notify("No live Apple Pi peer group in this session.", "warning");
    return undefined;
  }
  return me.group;
}

function commandError(ctx: ExtensionCommandContext, error: unknown): void {
  ctx.ui.notify(error instanceof Error ? error.message : String(error), "warning");
}

/** Direct task management only: no messages, scheduling, delegation, host or SQLite. */
export function installTasks(pi: ExtensionAPI, current: TaskCurrent): void {
  pi.registerTool({
    name: "create_task",
    label: "Create task",
    description:
      "Create a shared task with a one-line title and a directory. task.md is its full Markdown description; body writes it, while an existing task.md at path is kept. It starts as draft with no participants. parent makes it part of another task. Creation starts no agent.",
    parameters: Type.Object(
      {
        title: Type.String(),
        body: Type.Optional(Type.String()),
        path: Type.Optional(Type.String()),
        parent: Type.Optional(ID),
      },
      OBJECT,
    ),
    async execute(_id, { title, body, path, parent }, _signal, _update, ctx) {
      const { group, actor } = need(pi, current, ctx);
      const task = createTask(group, actor, title, {
        body,
        path,
        parent,
        sourceEntryId: ctx.sessionManager.getLeafId(),
      });
      const lines = task.description ? lineCount(task.description) : 0;
      return text(
        `Created task ${task.id}. Its directory is ${task.dir}; its description is ${task.file} (${task.description ? `${lines} line${lines === 1 ? "" : "s"}` : "empty"}).`,
        { task },
      );
    },
  });
  pi.registerTool({
    name: "set_task_title",
    label: "Set task title",
    description:
      "Set a shared task's one-line title. Edit task.md to change its description. This changes no participation and wakes no agent.",
    parameters: Type.Object({ task: ID, title: Type.String() }, OBJECT),
    async execute(_id, { task: id, title }, _signal, _update, ctx) {
      const { group } = need(pi, current, ctx);
      const task = setTitle(group, id, title);
      return text(`Task ${id} is titled ${task.title}.`, { task });
    },
  });
  pi.registerTool({
    name: "work_on",
    label: "Work on task",
    description:
      "Join a shared task and make it your focus; your identity is your native session ID, not a reusable display name. Other participants are unaffected. With pickup, join only if it is ready and unoccupied. The result states the task's facts. No agent is started or woken.",
    parameters: Type.Object({ task: ID, pickup: Type.Optional(Type.Boolean()) }, OBJECT),
    async execute(_id, { task: id, pickup = false }, _signal, _update, ctx) {
      const { group, actor } = need(pi, current, ctx);
      const { task, joined } = workOn(group, actor, id, pickup);
      return text(
        `${joined ? `Joined task ${id}; it is your focus.` : `Task ${id} is your focus.`}\n${summary(group, task)}`,
        { task, joined },
      );
    },
  });
  pi.registerTool({
    name: "leave_task",
    label: "Leave task",
    description:
      "End your participation in a shared task and clear it as your focus if applicable. Its status does not change, even when the last participant leaves.",
    parameters: Type.Object({ task: ID }, OBJECT),
    async execute(_id, { task: id }, _signal, _update, ctx) {
      const { group, actor } = need(pi, current, ctx);
      leaveTask(group, actor, id);
      return text(`Left task ${id}.`, { task: readTask(group, id) });
    },
  });
  pi.registerTool({
    name: "set_task_status",
    label: "Set task status",
    description:
      "Set a shared task to draft, ready or closed. Closing needs an outcome or reference; draft or ready reopens it. The result names non-closed child tasks. No agent is started or woken.",
    parameters: Type.Object({ task: ID, status: STATUS, outcome: Type.Optional(Type.String()) }, OBJECT),
    async execute(_id, { task: id, status, outcome }, _signal, _update, ctx) {
      const { group, actor } = need(pi, current, ctx);
      const task = setStatus(group, actor, id, status, outcome);
      const children = listTasks(group)
        .filter((child) => child.parent_id === id && child.status !== "closed")
        .map((child) => `${child.id} (${child.status})`);
      const suffix = status === "closed" ? ` Tasks in it not closed: ${children.join(", ") || "none"}.` : "";
      return text(`Task ${id} is ${status}.${suffix}`, { task, openChildren: children });
    },
  });
  pi.registerTool({
    name: "task_state",
    label: "Task state",
    description:
      "List or read task-local JSON state, or write value / remove:true. Optional expected revision (null means absent) makes a write conditional and atomic; a failed compare changes nothing. State has no built-in workflow meaning.",
    parameters: Type.Object(
      {
        task: ID,
        key: Type.Optional(Type.String()),
        value: Type.Optional(Type.Unknown()),
        remove: Type.Optional(Type.Boolean()),
        expected: Type.Optional(Type.Union([ID, Type.Null()])),
      },
      OBJECT,
    ),
    async execute(_id, { task, ...options }, _signal, _update, ctx) {
      const { group, actor } = need(pi, current, ctx);
      const result = taskState(group, actor, task, options);
      return text(JSON.stringify(result), result);
    },
  });
  pi.registerTool({
    name: "claim",
    label: "Claim resource",
    description:
      "Acquire an exact group-wide resource name exclusively, optionally associating it with a task. Returns the current holder on contention; release:true releases your claim. Advisory only; no execution starts, and no OS access is enforced.",
    parameters: Type.Object(
      { resource: Type.String(), task: Type.Optional(ID), release: Type.Optional(Type.Boolean()) },
      OBJECT,
    ),
    async execute(_id, { resource, task, release }, _signal, _update, ctx) {
      const { group, actor } = need(pi, current, ctx);
      const result = claimResource(group, actor, resource, task, release);
      return text(JSON.stringify(result), result);
    },
  });
  pi.registerTool({
    name: "tasks",
    label: "List tasks",
    description:
      "List this peer group's shared file-backed tasks: ID, status, title, directory, current participants and focus. This is direct inspection, not a query or scheduler.",
    parameters: Type.Object({}, OBJECT),
    async execute(_id, _params, _signal, _update, ctx) {
      const { group } = need(pi, current, ctx);
      return text(listing(group), { tasks: listTasks(group), focus: focused(group) });
    },
  });
  pi.registerTool({
    name: "read_task",
    label: "Read task",
    description: "Read one shared task's metadata and current task.md description, including participants and focus.",
    parameters: Type.Object({ task: ID }, OBJECT),
    async execute(_id, { task: id }, _signal, _update, ctx) {
      const { group } = need(pi, current, ctx);
      const task = readTask(group, id);
      return text(full(group, task), { task });
    },
  });

  pi.registerCommand("ap-task-state", {
    description: "Read task-local JSON state: /ap-task-state <id>",
    handler: async (args, ctx) => {
      const group = commandGroup(pi, current, ctx);
      if (!group) return;
      try {
        const match = /^([1-9][0-9]*)$/.exec(args.trim());
        if (!match) throw Error("Usage: /ap-task-state <id>.");
        ctx.ui.notify(JSON.stringify(listTaskStates(group, Number(match[1])), null, 2), "info");
      } catch (error) {
        commandError(ctx, error);
      }
    },
  });
  pi.registerCommand("ap-claims", {
    description: "List current native advisory resource claims",
    handler: async (_args, ctx) => {
      const group = commandGroup(pi, current, ctx);
      if (!group) return;
      try {
        ctx.ui.notify(JSON.stringify(listClaims(group), null, 2), "info");
      } catch (error) {
        commandError(ctx, error);
      }
    },
  });
  pi.registerCommand("ap-claim-release", {
    description: "Clear a native advisory resource claim: /ap-claim-release <resource>",
    handler: async (args, ctx) => {
      const group = commandGroup(pi, current, ctx);
      if (!group) return;
      try {
        const resource = checkedKey(args.trim());
        const claim = inspectClaim(group, resource);
        if (!claim) throw Error(`No active claim for ${resource}.`);
        const confirmed = await ctx.ui.confirm("Release Apple Pi claim?", JSON.stringify(claim));
        if (!confirmed) return;
        if (inspectClaim(group, resource)?.id !== claim.id) throw Error("Claim changed; nothing was released.");
        ctx.ui.notify(JSON.stringify(claimResource(group, HUMAN, resource, undefined, true)), "info");
      } catch (error) {
        commandError(ctx, error);
      }
    },
  });
  pi.registerCommand("ap-tasks", {
    description: "List shared Apple Pi tasks",
    handler: async (_args, ctx) => {
      const group = commandGroup(pi, current, ctx);
      if (!group) return;
      try {
        ctx.ui.notify(listing(group), "info");
      } catch (error) {
        commandError(ctx, error);
      }
    },
  });
  pi.registerCommand("ap-task", {
    description: "Read a shared task: /ap-task <id>",
    handler: async (args, ctx) => {
      const group = commandGroup(pi, current, ctx);
      if (!group) return;
      try {
        const match = /^([1-9][0-9]*)$/.exec(args.trim());
        if (!match) throw Error("Usage: /ap-task <id>.");
        ctx.ui.notify(full(group, readTask(group, Number(match[1]))), "info");
      } catch (error) {
        commandError(ctx, error);
      }
    },
  });
  pi.registerCommand("ap-task-new", {
    description: "Create a draft task: /ap-task-new <title>",
    handler: async (args, ctx) => {
      const group = commandGroup(pi, current, ctx);
      if (!group) return;
      try {
        const task = createTask(group, HUMAN, args, {});
        ctx.ui.notify(`Created task ${task.id}: ${task.title}\n${task.dir}`, "info");
      } catch (error) {
        commandError(ctx, error);
      }
    },
  });
  pi.registerCommand("ap-task-title", {
    description: "Retitle a task: /ap-task-title <id> <title>",
    handler: async (args, ctx) => {
      const group = commandGroup(pi, current, ctx);
      if (!group) return;
      try {
        const match = /^([1-9][0-9]*)\s+([\s\S]+)$/.exec(args.trim());
        if (!match) throw Error("Usage: /ap-task-title <id> <title>.");
        const task = setTitle(group, Number(match[1]), match[2]!);
        ctx.ui.notify(`Task ${task.id} is titled ${task.title}.`, "info");
      } catch (error) {
        commandError(ctx, error);
      }
    },
  });
  pi.registerCommand("ap-task-status", {
    description: "Set task status: /ap-task-status <id> <draft|ready|closed> [outcome]",
    handler: async (args, ctx) => {
      const group = commandGroup(pi, current, ctx);
      if (!group) return;
      try {
        const match = /^([1-9][0-9]*)\s+(draft|ready|closed)(?:\s+([\s\S]+))?$/.exec(args.trim());
        if (!match)
          throw Error("Usage: /ap-task-status <id> <draft|ready|closed> [outcome]. Closing needs an outcome.");
        const id = Number(match[1]);
        const status = match[2] as TaskStatus;
        const outcome = match[3];
        if (status === "closed") {
          const task = readTask(group, id);
          if (!outcome?.trim()) throw Error("Closing a task needs an outcome or reference.");
          if (
            !(await ctx.ui.confirm("Close Apple Pi task?", `Task ${id} “${task.title}”\nOutcome: ${outcome.trim()}`))
          ) {
            ctx.ui.notify(`Task ${id} was not closed; nothing changed.`, "info");
            return;
          }
        }
        const task = setStatus(group, HUMAN, id, status, outcome);
        ctx.ui.notify(`Task ${id} is ${task.status}.${task.outcome ? ` Outcome: ${task.outcome}` : ""}`, "info");
      } catch (error) {
        commandError(ctx, error);
      }
    },
  });
}
