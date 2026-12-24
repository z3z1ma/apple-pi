import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Group } from "./peers.ts";
import { profileProblem } from "./profile.ts";
import {
  explicitTaskOutcome,
  type ExplicitTaskOutcome,
  type TaskOutcome,
  type TaskCompletion,
} from "../src/core/task-outcome.ts";
export type { TaskCompletion } from "../src/core/task-outcome.ts";

/** Native, file-backed tasks shared by every member of one live peer group. */
type TaskStatus = "draft" | "ready" | "blocked" | "closed";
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
  blocked_reason?: string | null;
  blocked_refs?: string[] | null;
  changed_by: string;
  changed_session_id: string;
  changed_at: string;
  completion?: { id: string; outcome: TaskOutcome; result: unknown };
}
export interface TaskRecord {
  version: 1;
  id: number;
  title: string;
  dir: string;
  /** Launch cwd convention only; not an access boundary. */
  workspace: string | null;
  parent_id: number | null;
  status: TaskStatus;
  created_by: string;
  created_session_id: string;
  created_at: string;
  source_entry_id: string | null;
  source_task_id: number | null;
  outcome: string | null;
  blocked_reason: string | null;
  blocked_refs: string[] | null;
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
  /** Effective cwd convention, including the default when unset in metadata. */
  workspace: string;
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
export interface TaskStateEvent extends TaskState {
  removed: boolean;
}
interface StateFile {
  version: 1;
  revision: number;
  states: TaskState[];
  events: TaskStateEvent[];
}
export interface Claim {
  id: string;
  resource: string;
  task_id: number | null;
  owner_id: string;
  owner: string;
  acquired_at: string;
  mode: ClaimMode;
  expires_at: string | null;
}

const OBJECT = { additionalProperties: false } as const;
const ID = Type.Integer({ minimum: 1 });
const STATUS = Type.Union([
  Type.Literal("draft"),
  Type.Literal("ready"),
  Type.Literal("blocked"),
  Type.Literal("closed"),
]);
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const now = () => new Date().toISOString();
const lineCount = (text: string) => (text ? text.replace(/\n$/, "").split("\n").length : 0);
const text = (value: string, details?: unknown) => ({ content: [{ type: "text" as const, text: value }], details });

function tasksRoot(group: Group): string {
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
  const data: StateFile = readOptionalFile(stateFile(group), { version: 1, revision: 0, states: [], events: [] });
  if (data.version !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0 || !Array.isArray(data.states))
    throw Error(`Invalid task state: ${stateFile(group)}`);
  // Older files retain only the current projection. Preserve known revisions, but
  // never invent history for deleted or superseded keys.
  data.events ??= data.states.map((state) => ({ ...state, removed: false })).sort((a, b) => a.revision - b.revision);
  if (!Array.isArray(data.events)) throw Error(`Invalid task state history: ${stateFile(group)}`);
  return data;
}
// State and history share a single group-wide file. Project only known tasks,
// in task order, without parsing the same file once per task.
export function groupTaskState(group: Group) {
  const tasks = listTasks(group);
  const data = tasks.length ? stateData(group) : undefined;
  function ordered<T extends TaskState>(rows: T[]) {
    const byTask = Map.groupBy(rows, (row) => row.task_id);
    return tasks.flatMap(({ id }) => byTask.get(id) ?? []);
  }
  return {
    get states() {
      return ordered(data?.states ?? []);
    },
    get events() {
      return ordered(data?.events ?? []);
    },
  };
}
export function listTaskStateEvents(group: Group, id: number): TaskStateEvent[] {
  record(group, id);
  return stateData(group).events.filter((event) => event.task_id === id);
}
function listTaskStates(group: Group, id: number): TaskState[] {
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
interface StateMutation {
  key: string;
  value?: unknown;
  remove?: boolean | undefined;
  expected?: number | null | undefined;
}
interface StateOptions extends Omit<StateMutation, "key"> {
  key?: string | undefined;
  prefix?: string | undefined;
  snapshot?: boolean | undefined;
  at?: number | undefined;
  transaction?: StateMutation[] | undefined;
}
function jsonValue(value: unknown): value is JSONValue {
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(jsonValue);
  if (typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === null || prototype === Object.prototype) && Object.values(value).every(jsonValue);
}
export function stateKeyMatches(
  key: string,
  filter: { key?: string | undefined; prefix?: string | undefined },
): boolean {
  return (
    (filter.key === undefined || key === filter.key) &&
    (filter.prefix === undefined || key === filter.prefix || key.startsWith(filter.prefix + "/"))
  );
}
function checkExpected(expected: StateMutation["expected"]): void {
  if (expected !== undefined && expected !== null && (!Number.isSafeInteger(expected) || expected < 1))
    throw Error("Expected revision must be a positive integer or null (absent).");
}
function checkStateKey(key: string): void {
  checkedKey(key);
  if (key.length > 200) throw Error("State key needs 1–200 characters.");
}
function isWrite(options: Omit<StateMutation, "key">): boolean {
  return options.value !== undefined || options.remove === true;
}
function checkMutation(options: StateMutation, guardAllowed: boolean): void {
  checkStateKey(options.key);
  checkExpected(options.expected);
  if (options.remove && options.value !== undefined) throw Error("Specify value or remove, not both.");
  if (!isWrite(options) && (!guardAllowed || options.expected === undefined))
    throw Error("State mutation needs a value or removal (or an expected revision in a transaction).");
  if (
    options.value !== undefined &&
    (!jsonValue(options.value) || Buffer.byteLength(JSON.stringify(options.value)) > 16384)
  )
    throw Error("Task state needs a JSON value no larger than 16 KiB.");
}
function checkTransaction(items: StateMutation[]): void {
  if (!items.length || items.length > 128) throw Error("State transaction needs 1–128 entries.");
  const keys = new Set<string>();
  for (const item of items) {
    checkMutation(item, true);
    if (keys.has(item.key)) throw Error(`Duplicate state transaction key: ${item.key}`);
    keys.add(item.key);
  }
}
function transactionOptions(options: StateOptions): StateMutation[] {
  const { transaction, key, prefix, snapshot, at, expected } = options;
  if (
    key !== undefined ||
    prefix !== undefined ||
    snapshot ||
    at !== undefined ||
    isWrite(options) ||
    expected !== undefined
  )
    throw Error("State transaction cannot be combined with other state options.");
  checkTransaction(transaction!);
  return transaction!;
}
function checkStateScope(key?: string, prefix?: string): void {
  if (key !== undefined) checkStateKey(key);
  if (prefix !== undefined) checkStateKey(prefix);
  if (key !== undefined && prefix !== undefined) throw Error("Specify key or prefix, not both.");
}
function singleMutation(options: StateOptions): StateMutation | null {
  const { key, prefix, snapshot, at, expected } = options;
  checkStateScope(key, prefix);
  if (!isWrite(options)) {
    if (expected !== undefined) throw Error("Expected revision applies only to state mutations.");
    return null;
  }
  if (key === undefined || prefix !== undefined || snapshot || at !== undefined)
    throw Error("State mutations need a key and cannot use read options.");
  const mutation = { ...options, key };
  checkMutation(mutation, false);
  return mutation;
}
function taskState(group: Group, actor: Actor, id: number, options: StateOptions) {
  record(group, id);
  const data = stateData(group);
  if (options.transaction !== undefined) return applyTransaction(group, data, actor, id, transactionOptions(options));
  const mutation = singleMutation(options);
  if (!mutation) return readState(data, id, options);
  const result = applyTransaction(group, data, actor, id, [mutation]);
  return { applied: result.applied, current: result.records[0]!.current };
}
function projectionAt(data: StateFile, id: number, cursor: number): TaskState[] {
  const states = new Map<string, TaskState>();
  for (const { removed, ...event } of data.events) {
    if (event.task_id !== id || event.revision > cursor) continue;
    if (removed) states.delete(event.key);
    else states.set(event.key, event);
  }
  return [...states.values()];
}
function stateCursor(data: StateFile, at: number | undefined): number {
  const cursor = at ?? data.revision;
  if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > data.revision)
    throw Error("State cursor must be an existing nonnegative revision or zero.");
  return cursor;
}
function readState(data: StateFile, id: number, options: StateOptions) {
  const { snapshot, at, key } = options;
  const cursor = stateCursor(data, at);
  const states = (at === undefined ? data.states.filter((s) => s.task_id === id) : projectionAt(data, id, cursor))
    .filter((s) => stateKeyMatches(s.key, options))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  if (snapshot || at !== undefined) return { cursor, states };
  if (key !== undefined) return { current: states[0] ?? null };
  return { states };
}
function applyTransaction(group: Group, data: StateFile, actor: Actor, id: number, items: StateMutation[]) {
  const current = (key: string) => data.states.find((s) => s.task_id === id && s.key === key) ?? null;
  const conflicts = items
    .filter((item) => item.expected !== undefined && item.expected !== (current(item.key)?.revision ?? null))
    .map((item) => item.key);
  if (!conflicts.length) {
    const before = data.revision;
    const timestamp = now();
    for (const item of items) if (isWrite(item)) writeState(data, actor, id, item, current(item.key), timestamp);
    if (before !== data.revision) {
      atomicWrite(stateFile(group), data);
      group.changed?.();
    }
  }
  return {
    applied: conflicts.length === 0,
    conflicts,
    records: items.map(({ key }) => ({ key, current: current(key) })),
  };
}
function writeState(
  data: StateFile,
  actor: Actor,
  id: number,
  options: StateMutation,
  current: TaskState | null,
  timestamp: string,
): void {
  if (options.remove ? !current : current && JSON.stringify(current.value) === JSON.stringify(options.value)) return;
  const revision = data.revision + 1;
  if (!Number.isSafeInteger(revision)) throw Error("Task state revision exhausted.");
  const next: TaskState = {
    task_id: id,
    key: options.key,
    value: options.remove ? null : (options.value as JSONValue),
    revision,
    updated_by: actor.name,
    updated_session_id: actor.sessionId,
    updated_at: timestamp,
  };
  data.revision = revision;
  data.states = data.states.filter((state) => state.task_id !== id || state.key !== options.key);
  if (!options.remove) data.states.push(next);
  data.events.push({ ...next, removed: options.remove === true });
}
type ClaimMode = "exclusive" | "shared";
interface ClaimRequest {
  resource?: string | undefined;
  resources?: string[] | undefined;
  task?: number | undefined;
  mode?: ClaimMode | undefined;
}
interface ClaimOptions extends ClaimRequest {
  lease_ms?: number | undefined;
  release?: boolean | undefined;
  transfer_to?: string | undefined;
}
const CLAIM_REQUEST_FIELDS = {
  resource: Type.Optional(Type.String()),
  resources: Type.Optional(Type.Array(Type.String(), { minItems: 1, maxItems: 100 })),
  task: Type.Optional(ID),
  mode: Type.Optional(Type.Union([Type.Literal("exclusive"), Type.Literal("shared")])),
};
export const CLAIM_REQUEST = Type.Object(CLAIM_REQUEST_FIELDS, OBJECT);
export function claimResources(request: ClaimRequest): string[] {
  const { resource, resources } = request;
  if ((resource === undefined) === (resources === undefined)) throw Error("Specify resource or resources, not both.");
  const names = resources ?? [resource!];
  if (!names.length || names.length > 100 || names.some((r) => !r.trim() || r.length > 2048))
    throw Error("Provide 1–100 resources, each with 1–2048 characters.");
  if (new Set(names).size !== names.length) throw Error("Duplicate resources.");
  return names;
}
function rawClaims(group: Group): Claim[] {
  const data = readOptionalFile(claimFile(group), { version: 1, claims: [] as Claim[] });
  if (data.version !== 1 || !Array.isArray(data.claims)) throw Error(`Invalid task claims: ${claimFile(group)}`);
  // Older files omitted both fields and held only exclusive, indefinite claims.
  return data.claims.map((claim) => ({
    ...claim,
    mode: claim.mode ?? "exclusive",
    expires_at: claim.expires_at ?? null,
  }));
}
/** Claim ownership is native session identity; disconnected generations cannot hold a live claim. */
export function listClaims(group: Group): Claim[] {
  const live = currentSessionIds(group);
  live.add(HUMAN.sessionId);
  const at = now();
  return rawClaims(group).filter((claim) => live.has(claim.owner_id) && (!claim.expires_at || claim.expires_at > at));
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
function blocksClaim(claim: Claim, request: ClaimRequest, ownerId: string) {
  const mode = request.mode ?? "exclusive";
  return claim.owner_id === ownerId
    ? claim.task_id !== (request.task ?? null) || claim.mode !== mode
    : claim.mode === "exclusive" || mode === "exclusive";
}
function matchingClaims(group: Group, request: ClaimRequest) {
  const resources = claimResources(request);
  if (request.task !== undefined) record(group, request.task);
  return listClaims(group).filter((claim) => resources.includes(claim.resource));
}
export function claimBlockers(
  group: Group,
  request: ClaimRequest,
  member: Group["members"] extends Map<string, infer M> ? M : never,
): Claim[] {
  const ownerId = taskSessionId(group, member);
  if (!ownerId) throw Error("No native session identity.");
  return matchingClaims(group, request).filter((claim) => blocksClaim(claim, request, ownerId));
}
function acquireClaimSet(group: Group, actor: Actor, options: ClaimOptions, claims: Claim[]) {
  const names = claimResources(options);
  const blockers = claims.filter(
    (claim) => names.includes(claim.resource) && blocksClaim(claim, options, actor.sessionId),
  );
  if (blockers.length) return { acquired: false, claims: [], blockers, claim: blockers[0] };
  const time = Date.now();
  const acquired = names.map(
    (resource): Claim =>
      claims.find((c) => c.resource === resource && c.owner_id === actor.sessionId) ?? {
        id: randomUUID(),
        resource,
        task_id: options.task ?? null,
        owner_id: actor.sessionId,
        owner: actor.name,
        mode: options.mode ?? "exclusive",
        acquired_at: new Date(time).toISOString(),
        expires_at: options.lease_ms === undefined ? null : new Date(time + options.lease_ms).toISOString(),
      },
  );
  const added = acquired.filter((claim) => !claims.includes(claim));
  if (added.length) saveClaims(group, [...claims, ...added]);
  return { acquired: true, claims: acquired, blockers: [], claim: acquired[0] };
}
function releaseClaimSet(group: Group, actor: Actor, options: ClaimOptions, claims: Claim[]) {
  const names = claimResources(options);
  const held = claims.filter((claim) => names.includes(claim.resource));
  const mine = held.filter((claim) => actor.sessionId === HUMAN.sessionId || actor.sessionId === claim.owner_id);
  const blockers = held.filter((claim) => !mine.includes(claim));
  if (mine.length)
    saveClaims(
      group,
      claims.filter((claim) => !mine.includes(claim)),
    );
  return { released: mine.length > 0, claims: mine, blockers, claim: mine[0] ?? blockers[0] ?? null };
}
function transferTarget(group: Group, name: string): Actor {
  if (name.toLowerCase() === "human") return HUMAN;
  const member = group.members.get(name.replace(/^@/, "").toLowerCase());
  if (!member || member.stopped || member.stopping) throw Error(`No active peer ${name}.`);
  const sessionId = taskSessionId(group, member);
  if (!sessionId) throw Error(`No native session identity for ${name}.`);
  return { name: member.name, sessionId };
}
function transferClaim(group: Group, actor: Actor, resource: string, targetName: string, claims: Claim[]) {
  const target = transferTarget(group, targetName);
  const held = claims.filter((claim) => claim.resource === resource);
  const before = held.find((claim) => claim.owner_id === actor.sessionId);
  if (!before || held.some((claim) => claim.owner_id === target.sessionId))
    return { transferred: false, claim: before ?? null };
  const next = { ...before, id: randomUUID(), owner: target.name, owner_id: target.sessionId, acquired_at: now() };
  saveClaims(group, [...claims.filter((claim) => claim !== before), next]);
  return { transferred: true, claim: next };
}
function validateAcquisitionOptions({ lease_ms, mode }: ClaimOptions) {
  if (lease_ms !== undefined && (!Number.isSafeInteger(lease_ms) || lease_ms < 1 || lease_ms > 2147483647))
    throw Error("lease_ms must be 1–2147483647 milliseconds.");
  if (mode !== undefined && mode !== "exclusive" && mode !== "shared") throw Error("Invalid claim mode.");
}
function checkClaimOptions(options: ClaimOptions) {
  const names = claimResources(options);
  const { release, transfer_to } = options;
  validateAcquisitionOptions(options);
  if (release && transfer_to !== undefined) throw Error("Specify release or transfer_to, not both.");
  if (
    (release || transfer_to !== undefined) &&
    (options.lease_ms !== undefined || options.mode !== undefined || options.task !== undefined)
  )
    throw Error("Acquisition options cannot be used for release or transfer.");
  if (transfer_to !== undefined && names.length !== 1) throw Error("Transfer requires one resource.");
  return names;
}
/** Check and mutate with no async boundary: all peers in a live Group share one JS event loop. */
function claimResource(group: Group, actor: Actor, options: ClaimOptions) {
  const names = checkClaimOptions(options);
  if (options.task !== undefined) record(group, options.task);
  const claims = listClaims(group);
  if (options.release) return releaseClaimSet(group, actor, options, claims);
  if (options.transfer_to !== undefined) return transferClaim(group, actor, names[0]!, options.transfer_to, claims);
  return acquireClaimSet(group, actor, options, claims);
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
  return {
    ...task,
    workspace: task.workspace ?? null,
    blocked_reason: task.blocked_reason ?? null,
    blocked_refs: task.blocked_refs ?? null,
  };
}

/** Resolve and lazily create the opt-in task launch cwd. */
export function taskWorkspace(group: Group, id: number): string {
  const task = record(group, id);
  if (task.workspace !== null) {
    if (!statSync(task.workspace, { throwIfNoEntry: false })?.isDirectory())
      throw Error(`Task ${id} workspace is not an existing directory: ${task.workspace}`);
    return task.workspace;
  }
  const workspace = join(task.dir, "workspace");
  mkdirSync(workspace, { recursive: true, mode: 0o700 });
  return workspace;
}

function validWorkspace(workspace: unknown): boolean {
  return workspace == null || (typeof workspace === "string" && workspace.length > 0);
}

function validBlock(task: TaskRecord): boolean {
  if (task.status !== "blocked") return task.blocked_reason == null && task.blocked_refs == null;
  return (
    typeof task.blocked_reason === "string" &&
    !!task.blocked_reason.trim() &&
    (task.blocked_refs == null || validRefs(task.blocked_refs))
  );
}

function validTask(task: TaskRecord, id: number): boolean {
  return (
    !!task &&
    task.version === 1 &&
    task.id === id &&
    typeof task.title === "string" &&
    typeof task.dir === "string" &&
    validWorkspace(task.workspace) &&
    ["draft", "ready", "blocked", "closed"].includes(task.status) &&
    validBlock(task) &&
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

/** Durable focus is keyed by native session identity, never the reusable display name. */
export function focusedTask(group: Group, sessionId: string): number | null {
  return focused(group).find((entry) => entry.session_id === sessionId)?.task ?? null;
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

/** Old task files contain closed transitions but no IDs. Assign their immutable prefix
 * a deterministic sequence, then persist IDs on each new close atomically with lifecycle. */
export function listTaskCompletions(group: Group): TaskCompletion[] {
  const closed = listTasks(group).flatMap((task) =>
    task.status_history.filter((change) => change.status === "closed").map((change) => ({ task: task.id, change })),
  );
  const legacy = closed
    .filter(({ change }) => !change.completion)
    .sort((a, b) => a.change.changed_at.localeCompare(b.change.changed_at) || a.task - b.task);
  const legacyIds = new Map(legacy.map(({ change }, index) => [change, String(index + 1)]));
  return closed
    .map(({ task, change }) => ({
      id: change.completion?.id ?? legacyIds.get(change)!,
      task,
      outcome: change.completion?.outcome ?? ("unspecified" as const),
      result: change.completion?.result ?? null,
      detail: change.outcome,
      changedBy: change.changed_session_id === HUMAN.sessionId ? null : change.changed_session_id,
      completedAt: change.changed_at,
    }))
    .sort((a, b) => (BigInt(a.id) > BigInt(b.id) ? -1 : BigInt(a.id) < BigInt(b.id) ? 1 : 0));
}
export function readTaskCompletions(group: Group, id: number) {
  record(group, id);
  const completions = listTaskCompletions(group).filter((completion) => completion.task === id);
  return { task: id, cursor: completions[0]?.id ?? "0", completions };
}
export function matchTaskCompletion(
  group: Group,
  criteria: { task: number; outcome?: TaskOutcome; after?: string; completionId?: string },
) {
  if (criteria.after !== undefined && criteria.completionId !== undefined)
    throw Error("Specify completionId or after, not both.");
  return readTaskCompletions(group, criteria.task).completions.find(
    (completion) =>
      (criteria.outcome === undefined || criteria.outcome === completion.outcome) &&
      (criteria.completionId === undefined || criteria.completionId === completion.id) &&
      (criteria.after === undefined || BigInt(completion.id) > BigInt(criteria.after)),
  );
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
    workspace: task.workspace ?? join(task.dir, "workspace"),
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
  workspace?: string | undefined;
  cwd?: string | undefined;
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

function configuredWorkspace(group: Group, options: CreateOptions): string | null {
  if (options.workspace === undefined) return null;
  if (!options.workspace.trim() || options.workspace.includes("\0"))
    throw Error("Task workspace path must be nonempty and contain no NUL characters.");
  return resolve(options.cwd ?? group.cwd, options.workspace);
}

function createTask(group: Group, actor: Actor, title: string, options: CreateOptions): TaskDetails {
  title = checkedTitle(title);
  if (options.parent !== undefined) record(group, options.parent);
  const id = nextId(group);
  const dir = options.path === undefined ? join(tasksRoot(group), String(id)) : resolve(group.cwd, options.path);
  const workspace = configuredWorkspace(group, options);
  initializeTaskDirectory(group, id, dir, options.body);
  const timestamp = now();
  const task: TaskRecord = {
    version: 1,
    id,
    title,
    dir,
    workspace,
    parent_id: options.parent ?? null,
    status: "draft",
    created_by: actor.name,
    created_session_id: actor.sessionId,
    created_at: timestamp,
    source_entry_id: options.sourceEntryId ?? null,
    source_task_id: focusedTask(group, actor.sessionId),
    outcome: null,
    blocked_reason: null,
    blocked_refs: null,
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
  if (task.status === "closed") throw Error(`Task ${id} is closed; reopen it before joining.`);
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

interface StatusOptions {
  outcome?: string | undefined;
  completion?: ExplicitTaskOutcome | undefined;
  result?: unknown;
  reason?: string | undefined;
  refs?: string[] | undefined;
}
function validRefs(refs: unknown): refs is string[] {
  return Array.isArray(refs) && refs.every((ref) => typeof ref === "string");
}
function statusBlock(status: TaskStatus, options: StatusOptions) {
  if (status !== "blocked") {
    if (options.reason !== undefined || options.refs !== undefined)
      throw Error("reason and refs are valid only when blocking a task.");
    return { blocked_reason: null, blocked_refs: null };
  }
  if (typeof options.reason !== "string" || !options.reason.trim())
    throw Error("Blocking a task needs a nonblank reason.");
  if (options.refs !== undefined && !validRefs(options.refs)) throw Error("Blocked refs must be an array of strings.");
  if (options.outcome !== undefined) throw Error("outcome is valid only when closing a task.");
  return { blocked_reason: options.reason.trim(), blocked_refs: options.refs ?? null };
}
function closedChange(group: Group, options: StatusOptions): NonNullable<TaskStatusChange["completion"]> {
  if (!options.completion && !options.outcome?.trim())
    throw Error("Closing a task needs an outcome, reference or explicit completion.");
  if (options.result !== undefined && !jsonValue(options.result))
    throw Error("Task completion result needs a JSON value.");
  const last = listTaskCompletions(group)[0];
  return {
    id: (BigInt(last?.id ?? "0") + 1n).toString(),
    outcome: options.completion ?? "unspecified",
    result: options.result ?? null,
  };
}
function statusCompletion(group: Group, status: TaskStatus, options: StatusOptions) {
  if (status === "closed") return closedChange(group, options);
  if (options.completion !== undefined || options.result !== undefined)
    throw Error("completion and result are valid only when closing a task.");
  return undefined;
}
function clearTaskFocus(group: Group, task: number, recipients: Set<string>): void {
  const focus = focused(group);
  const remaining = focus.filter((entry) => entry.task !== task);
  for (const entry of focus) if (entry.task === task) recipients.add(entry.session_id);
  if (remaining.length !== focus.length) saveFocus(group, remaining);
}
function clearDefaultAssignments(group: Group, task: number, recipients: Set<string>): void {
  for (const member of group.members.values()) {
    if (member.defaultTask !== task) continue;
    member.defaultTask = null;
    if (member.stopped || member.stopping) continue;
    const id = taskSessionId(group, member);
    if (id) recipients.add(id);
  }
}
/** End assignment without changing active runs, claims, children, or other task focuses. */
function endParticipation(task: TaskRecord, timestamp: string): Set<string> {
  const recipients = new Set<string>();
  for (const participant of task.participants) {
    if (participant.left_at) continue;
    participant.left_at = timestamp;
    recipients.add(participant.session_id);
  }
  return recipients;
}
function releaseTaskAssignment(group: Group, task: TaskRecord, recipients: Set<string>): void {
  clearTaskFocus(group, task.id, recipients);
  clearDefaultAssignments(group, task.id, recipients);
}
function noticeReleased(group: Group, task: TaskRecord, actor: string, recipients: Set<string>): void {
  for (const sessionId of recipients)
    group.notice?.(
      sessionId,
      `Task ${task.id} “${task.title}” closed by ${actor}. Your assignment ended; reopen and join again to work on it.`,
    );
}
function reconcileClosedTask(group: Group, task: TaskRecord): void {
  const last = task.status_history.findLast((change) => change.status === "closed");
  const recipients = endParticipation(task, last?.changed_at ?? task.updated_at);
  if (recipients.size) save(group, task);
  releaseTaskAssignment(group, task, recipients);
  noticeReleased(group, task, last?.changed_by ?? "unknown", recipients);
}
/** Upgrade legacy closed records in place without creating another completion. */
export function reconcileClosedAssignments(group: Group): void {
  for (const task of listTasks(group)) if (task.status === "closed") reconcileClosedTask(group, task);
}
function requireChangedStatus(task: TaskRecord, status: TaskStatus, block: ReturnType<typeof statusBlock>): void {
  if (
    task.status === status &&
    (status !== "blocked" ||
      (task.blocked_reason === block.blocked_reason &&
        JSON.stringify(task.blocked_refs) === JSON.stringify(block.blocked_refs)))
  )
    throw Error(`Task ${task.id} is already ${status}.`);
}
function setStatus(group: Group, actor: Actor, id: number, status: TaskStatus, options: StatusOptions): TaskDetails {
  const task = record(group, id);
  const block = statusBlock(status, options);
  requireChangedStatus(task, status, block);
  const completion = statusCompletion(group, status, options);
  if (task.status === "closed") reconcileClosedTask(group, task);
  Object.assign(task, block);
  task.status = status;
  task.outcome = status === "closed" ? options.outcome?.trim() || null : null;
  const timestamp = now();
  task.status_history.push({
    status,
    outcome: task.outcome,
    ...block,
    changed_by: actor.name,
    changed_session_id: actor.sessionId,
    changed_at: timestamp,
    ...(completion ? { completion } : {}),
  });
  const released = status === "closed" ? endParticipation(task, timestamp) : new Set<string>();
  // Commit closure and participation together before clearing the separate focus file.
  // Reconciliation can repair stale focus after a process interruption, not undo a premature removal.
  save(group, task);
  if (status === "closed") releaseTaskAssignment(group, task, released);
  noticeReleased(group, task, actor.name, released);
  group.changed?.();
  return readTask(group, id);
}

function currentParticipants(group: Group, task: TaskRecord): TaskParticipation[] {
  const live = currentSessionIds(group);
  return task.participants.filter((p) => !p.left_at && live.has(p.session_id));
}

function completionSummary(task: TaskDetails) {
  if (task.status !== "closed") return "";
  const completion = task.status_history.at(-1)?.completion;
  return `Completion: ${completion?.outcome ?? "unspecified"}${completion ? ` (id ${completion.id})` : ""}`;
}
function blockedSummary(task: TaskRecord) {
  return task.blocked_reason
    ? `Blocked: ${task.blocked_reason}${task.blocked_refs?.length ? `\nReferences: ${task.blocked_refs.join(", ")}` : ""}`
    : "";
}
function summary(group: Group, task: TaskDetails): string {
  const active = currentParticipants(group, task).map(
    (p) => `${p.name}${task.focused.some((n) => sameName(n, p.name)) ? " (focused)" : ""}`,
  );
  return [
    `Task ${task.id} “${task.title}” · ${task.status} · ${task.dir}`,
    `${task.file}: ${task.description === null ? "no file" : task.description ? `${lineCount(task.description)} line${lineCount(task.description) === 1 ? "" : "s"}` : "empty"}`,
    `On it: ${active.join(", ") || "nobody"}`,
    `Execution workspace (opt-in): ${task.workspace}`,
    task.parent_id !== null && `Part of task ${task.parent_id}`,
    task.outcome && `Outcome: ${task.outcome}`,
    blockedSummary(task),
    completionSummary(task),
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
      return `${task.id}\t${task.status}\t${task.title}\t${task.dir}\tparticipants ${people.join(",") || "none"}\tfocus ${focusedBy.join(",") || "none"}${task.blocked_reason ? `\tblocked: ${task.blocked_reason}` : ""}`;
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

function humanStatusOptions(rest: string | undefined): StatusOptions {
  const explicit = /^--(success|failure|cancelled)(?:\s+([\s\S]+))?$/.exec(rest?.trim() ?? "");
  return explicit ? { completion: explicit[1] as ExplicitTaskOutcome, outcome: explicit[2] } : { outcome: rest };
}
async function confirmClose(group: Group, id: number, options: StatusOptions, ctx: ExtensionCommandContext) {
  const task = readTask(group, id);
  if (!options.completion && !options.outcome?.trim()) throw Error("Closing a task needs an outcome or reference.");
  const detail = options.outcome?.trim() ?? "(no summary)";
  if (
    await ctx.ui.confirm(
      "Close Apple Pi task?",
      `Task ${id} “${task.title}”\nCompletion: ${options.completion ?? "unspecified"}\nOutcome: ${detail}`,
    )
  )
    return true;
  ctx.ui.notify(`Task ${id} was not closed; nothing changed.`, "info");
  return false;
}

function commandError(ctx: ExtensionCommandContext, error: unknown): void {
  ctx.ui.notify(error instanceof Error ? error.message : String(error), "warning");
}

/** Direct task management and quiet closure notices: no scheduling, delegation, host or SQLite. */
export function installTasks(pi: ExtensionAPI, current: TaskCurrent): void {
  pi.registerTool({
    name: "task_create",
    label: "Create task",
    description:
      "Create a shared task with a one-line title and a directory. task.md is its full Markdown description; body writes it, while an existing task.md at path is kept. It starts as draft with no participants. parent makes it part of another task. workspace sets the cwd for opt-in namespaced peer launches (default task dir/workspace); it is not a sandbox. Creation starts no agent.",
    parameters: Type.Object(
      {
        title: Type.String(),
        body: Type.Optional(Type.String()),
        path: Type.Optional(Type.String()),
        workspace: Type.Optional(Type.String()),
        parent: Type.Optional(ID),
      },
      OBJECT,
    ),
    async execute(_id, { title, body, path, workspace, parent }, _signal, _update, ctx) {
      const { group, actor } = need(pi, current, ctx);
      const task = createTask(group, actor, title, {
        body,
        path,
        workspace,
        cwd: ctx.cwd,
        parent,
        sourceEntryId: ctx.sessionManager.getLeafId(),
      });
      const lines = task.description ? lineCount(task.description) : 0;
      return text(
        `Created task ${task.id}. Its directory is ${task.dir}; its description is ${task.file} (${task.description ? `${lines} line${lines === 1 ? "" : "s"}` : "empty"}). Execution workspace (opt-in): ${task.workspace}.`,
        { task },
      );
    },
  });
  pi.registerTool({
    name: "task_rename",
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
    name: "task_join",
    label: "Work on task",
    description:
      "Join a shared task and make it your focus; your identity is your native session ID, not a reusable display name. Other participants are unaffected. Closed tasks must be reopened before joining. With pickup, join only if it is ready and unoccupied. The result states the task's facts. No agent is started or woken.",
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
    name: "task_leave",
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
    name: "task_status",
    label: "Set task status",
    description:
      "Set a shared task to draft, ready, blocked or closed. Blocking requires a nonblank reason and accepts optional refs (array of strings); it does not change execution. Closing needs legacy outcome summary/reference or an explicit completion (success, failure, cancelled), with optional JSON result. Legacy closes are unspecified, not success. Closing ends participation and clears focus/default assignment for this task, with quiet notices; active runs and claims are unchanged. Draft/ready/blocked reopens without restoring assignments or erasing completion history. Setting blocked again with changed reason or refs records an update. The result names non-closed child tasks; no agent is started.",
    parameters: Type.Object(
      {
        task: ID,
        status: STATUS,
        reason: Type.Optional(Type.String()),
        refs: Type.Optional(Type.Array(Type.String())),
        outcome: Type.Optional(Type.String()),
        completion: Type.Optional(explicitTaskOutcome),
        result: Type.Optional(Type.Unknown()),
      },
      OBJECT,
    ),
    async execute(_id, { task: id, status, ...options }, _signal, _update, ctx) {
      const { group, actor } = need(pi, current, ctx);
      const task = setStatus(group, actor, id, status, options);
      const children = listTasks(group)
        .filter((child) => child.parent_id === id && child.status !== "closed")
        .map((child) => `${child.id} (${child.status})`);
      const suffix = status === "closed" ? ` Tasks in it not closed: ${children.join(", ") || "none"}.` : "";
      const completion = status === "closed" ? readTaskCompletions(group, id).completions[0] : undefined;
      return text(
        `Task ${id} is ${status}.${task.blocked_reason ? ` ${blockedSummary(task)}` : ""}${suffix}${completion ? ` Completion: ${completion.outcome} (id ${completion.id}).` : ""}`,
        { task, openChildren: children, ...(completion ? { completion } : {}) },
      );
    },
  });
  pi.registerTool({
    name: "task_results",
    label: "Read task completions",
    description:
      "Passively read immutable completion history for a task, newest first, with a decimal-string cursor. Use this cursor as after in task_result select to exclude prior closures, even after reopening.",
    parameters: Type.Object({ task: ID }, OBJECT),
    async execute(_id, { task }, _signal, _update, ctx) {
      const { group } = need(pi, current, ctx);
      const result = readTaskCompletions(group, task);
      return text(JSON.stringify(result), result);
    },
  });
  pi.registerTool({
    name: "state",
    label: "Task state",
    description:
      "Read or write task-local JSON state. Omit key to list; prefix matches the key and slash-delimited descendants. snapshot:true returns a cursor with the records; at reads a historical snapshot. Write value or remove:true with optional expected revision (null means absent). transaction atomically compares all entries first and then applies all writes, or none; expected-only entries act as guards. State has no built-in workflow meaning.",
    parameters: Type.Object(
      {
        task: ID,
        key: Type.Optional(Type.String()),
        value: Type.Optional(Type.Unknown()),
        remove: Type.Optional(Type.Boolean()),
        expected: Type.Optional(Type.Union([ID, Type.Null()])),
        prefix: Type.Optional(Type.String()),
        snapshot: Type.Optional(Type.Boolean()),
        at: Type.Optional(Type.Integer({ minimum: 0 })),
        transaction: Type.Optional(
          Type.Array(
            Type.Object(
              {
                key: Type.String(),
                value: Type.Optional(Type.Unknown()),
                remove: Type.Optional(Type.Boolean()),
                expected: Type.Optional(Type.Union([ID, Type.Null()])),
              },
              OBJECT,
            ),
            { minItems: 1, maxItems: 128 },
          ),
        ),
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
    name: "lock",
    label: "Claim resource",
    description:
      "Atomically acquire exact group-wide resource names in exclusive (default) or shared mode, with optional task and lease_ms. Use resource or resources. Existing matching holdings are idempotent. release:true releases your own matching holdings; transfer_to names the recipient of a single holding. Advisory only; no OS enforcement.",
    parameters: Type.Object(
      {
        ...CLAIM_REQUEST_FIELDS,
        lease_ms: Type.Optional(Type.Integer({ minimum: 1, maximum: 2147483647 })),
        release: Type.Optional(Type.Boolean()),
        transfer_to: Type.Optional(Type.String()),
      },
      OBJECT,
    ),
    async execute(_id, options, _signal, _update, ctx) {
      const { group, actor } = need(pi, current, ctx);
      const result = claimResource(group, actor, options);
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
        const held = listClaims(group).filter((claim) => claim.resource === resource);
        if (!held.length) throw Error(`No active claim for ${resource}.`);
        const confirmed = await ctx.ui.confirm("Release Apple Pi claims?", JSON.stringify(held));
        if (!confirmed) return;
        const current = listClaims(group).filter((claim) => claim.resource === resource);
        if (current.length !== held.length || current.some((claim, index) => claim.id !== held[index]?.id))
          throw Error("Claim changed; nothing was released.");
        ctx.ui.notify(JSON.stringify(claimResource(group, HUMAN, { resource, release: true })), "info");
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
    description: "Set task status: /ap-task-status <id> <draft|ready|blocked|closed> [reason or close summary]",
    handler: async (args, ctx) => {
      const group = commandGroup(pi, current, ctx);
      if (!group) return;
      try {
        const match = /^([1-9][0-9]*)\s+(draft|ready|blocked|closed)(?:\s+([\s\S]+))?$/.exec(args.trim());
        if (!match)
          throw Error(
            "Usage: /ap-task-status <id> <draft|ready|blocked|closed> [reason or close summary]. Blocking needs a reason; closing needs an outcome or --success|--failure|--cancelled.",
          );
        const id = Number(match[1]);
        const status = match[2] as TaskStatus;
        const options = status === "blocked" ? { reason: match[3] } : humanStatusOptions(match[3]);
        if (status === "closed" && !(await confirmClose(group, id, options, ctx))) return;
        const task = setStatus(group, HUMAN, id, status, options);
        ctx.ui.notify(
          `Task ${id} is ${task.status}.${task.outcome ? ` Outcome: ${task.outcome}` : ""} ${completionSummary(task)} ${blockedSummary(task)}`.trim(),
          "info",
        );
      } catch (error) {
        commandError(ctx, error);
      }
    },
  });
}
