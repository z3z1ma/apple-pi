import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync } from "node:fs";
import { dirname, join } from "node:path";
import { Type, type Static } from "typebox";
import type { Group } from "./peers.ts";

export const FINISH_OUTCOME = Type.Union([Type.Literal("success"), Type.Literal("failure"), Type.Literal("cancelled")]);
export const RUN_OUTCOME = Type.Enum([...FINISH_OUTCOME.anyOf.map((item) => item.const), "suspended", "interrupted"], {
  type: "string",
});
type Outcome = Static<typeof RUN_OUTCOME>;
export interface CompletionDetails {
  outcome: Outcome;
  status?: string | undefined;
  result?: unknown;
  message?: string | undefined;
  refs?: string[] | undefined;
}
export interface Run {
  runId: string;
  agent: string;
  sessionId: string;
  startedAt: string;
  taskId?: number | null;
}
export interface Completion extends Run, CompletionDetails {
  completedAt: string;
}
export interface RunUsage {
  responses: number;
  usd: number;
  missingCost: number;
}
interface JournalEntry {
  run: Run;
  completion?: Completion;
  usage?: RunUsage;
}
interface Journal {
  cursor: string;
  entries: Map<string, JournalEntry>;
}
const pathFor = (group: Group) => join(group.dir, "records", "runs.jsonl");
const key = (name: string) => name.replace(/^@/, "").toLowerCase();
const journalCache = new WeakMap<Group, Journal>();
function append(group: Group, entry: JournalEntry) {
  const file = pathFor(group);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  appendFileSync(file, JSON.stringify(entry) + "\n", { mode: 0o600 });
}
function readJournal(group: Group): Journal {
  const cached = journalCache.get(group);
  if (cached) return cached;
  const file = pathFor(group);
  const journal: Journal = { cursor: "0", entries: new Map() };
  if (existsSync(file)) {
    const bytes = readFileSync(file);
    const boundary = bytes.lastIndexOf(10) + 1;
    // Discard only an incomplete final append; never silently ignore a full malformed record.
    if (boundary !== bytes.length) truncateSync(file, boundary);
    for (const line of bytes.subarray(0, boundary).toString("utf8").split("\n").filter(Boolean)) {
      const entry = JSON.parse(line) as JournalEntry;
      journal.entries.set(entry.run.runId, entry);
      if (BigInt(entry.run.runId) > BigInt(journal.cursor)) journal.cursor = entry.run.runId;
    }
  }
  journalCache.set(group, journal);
  return journal;
}
function finishRun(group: Group, run: Run, details: CompletionDetails) {
  const journal = readJournal(group);
  if (journal.entries.get(run.runId)?.completion) return;
  const entry = {
    ...journal.entries.get(run.runId),
    run,
    completion: { ...run, ...details, completedAt: new Date().toISOString() },
  };
  append(group, entry);
  journal.entries.set(run.runId, entry);
  group.changed();
}
/** Previous session generations have no live execution to resume. */
export function recoverRuns(group: Group) {
  for (const entry of readJournal(group).entries.values()) {
    if (!entry.completion) finishRun(group, entry.run, { outcome: "interrupted" });
  }
}
export function beginRun(group: Group, agent: string, sessionId: string, taskId: number | null = null) {
  const journal = readJournal(group);
  const run = {
    runId: (BigInt(journal.cursor) + 1n).toString(),
    agent,
    sessionId,
    taskId,
    startedAt: new Date().toISOString(),
  };
  const entry = { run };
  append(group, entry);
  journal.cursor = run.runId;
  journal.entries.set(run.runId, entry);
  group.changed();
  return run;
}
export function settleRun(group: Group, run: Run, details: CompletionDetails) {
  finishRun(group, run, details);
}
/** Stop fallback covers a disposed session that did not emit SDK settlement. */
export function interruptRuns(group: Group, sessionId: string) {
  for (const entry of readJournal(group).entries.values()) {
    if (entry.run.sessionId === sessionId && !entry.completion) finishRun(group, entry.run, { outcome: "interrupted" });
  }
}
export function runCursor(group: Group) {
  return readJournal(group).cursor;
}

// Same visibility for introspection and waits: the current native session, not an earlier namesake.
export function completionHistory(group: Group, agent?: string) {
  const members = agent === undefined ? [...group.members.values()] : [group.members.get(key(agent))];
  const sessions = new Set(
    members.map((member) => {
      if (!member) throw Error(`Unknown agent ${agent}.`);
      return member.session?.sessionManager.getSessionId() ?? group.sessionId;
    }),
  );
  return [...readJournal(group).entries.values()]
    .reverse()
    .flatMap(({ completion }) => (completion && sessions.has(completion.sessionId) ? [completion] : []));
}
export function matchCompletion(
  group: Group,
  criteria: { agent: string; outcome?: Outcome; runId?: string; after?: string },
) {
  if (criteria.runId !== undefined && criteria.after !== undefined) throw Error("Specify runId or after, not both.");
  return completionHistory(group, criteria.agent).find(
    (run) =>
      (!criteria.outcome || run.outcome === criteria.outcome) &&
      (!criteria.runId || run.runId === criteria.runId) &&
      (criteria.after === undefined || BigInt(run.runId) > BigInt(criteria.after)),
  );
}

/** Passive durable run ownership and cumulative observed usage snapshots. */
export function runsByTask(group: Group) {
  return Map.groupBy(readJournal(group).entries.values(), ({ run }) => run.taskId);
}
export function activeRun(group: Group, sessionId: string): Run | undefined {
  return [...readJournal(group).entries.values()].find(
    ({ run, completion }) => run.sessionId === sessionId && !completion,
  )?.run;
}
export function recordRunUsage(group: Group, run: Run, usage: RunUsage) {
  const journal = readJournal(group);
  const before = journal.entries.get(run.runId);
  if (!before || before.completion) return;
  if (JSON.stringify(before.usage) === JSON.stringify(usage)) return;
  const entry = { ...before, usage };
  append(group, entry);
  journal.entries.set(run.runId, entry);
  group.changed();
}
