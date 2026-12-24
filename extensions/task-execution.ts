import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Group } from "./peers.ts";
import { activeRun, runsByTask, type RunUsage } from "./completions.ts";
import { focusedTask, listTasks, readTask, type TaskCurrent } from "./tasks.ts";
import { profileProblem } from "./profile.ts";

type Mode = "enabled" | "paused" | "cancelled";
type Action = "status" | "pause" | "resume" | "cancel";
interface Budget {
  usd?: number | null | undefined;
  responses?: number | null | undefined;
}
interface Execution {
  mode: Mode;
  budget: Budget;
}
const file = (group: Group, task: number) => join(group.dir, "tasks", String(task), "execution.json");
function readExecution(group: Group, task: number): Execution {
  readTask(group, task);
  try {
    const value = JSON.parse(readFileSync(file(group, task), "utf8")) as Execution;
    if (!value.budget || !["enabled", "paused", "cancelled"].includes(value.mode))
      throw Error("Invalid task execution record.");
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { mode: "enabled", budget: {} };
    throw error;
  }
}
function save(group: Group, task: number, execution: Execution) {
  const path = file(group, task);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(execution) + "\n", { mode: 0o600, flag: "wx" });
  renameSync(temporary, path);
  group.changed();
}
function subtreeTasks(tasks: ReturnType<typeof listTasks>, task: number) {
  const ids = new Set([task]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const candidate of tasks) {
      if (candidate.parent_id !== null && ids.has(candidate.parent_id) && !ids.has(candidate.id)) {
        ids.add(candidate.id);
        changed = true;
      }
    }
  }
  return ids;
}
function totalUsage(runs: { usage?: RunUsage }[]): RunUsage {
  return runs.reduce(
    (sum, { usage }) => ({
      usd: sum.usd + (usage?.usd ?? 0),
      responses: sum.responses + (usage?.responses ?? 0),
      missingCost: sum.missingCost + (usage?.missingCost ?? 0),
    }),
    { usd: 0, responses: 0, missingCost: 0 },
  );
}
// One passive query may ask for every task. Share the filesystem and journal scans
// for its duration, preserving task order (including floating-point summation).
export function taskExecution(
  group: Group,
  task: number,
  snapshot?: { tasks: ReturnType<typeof listTasks>; journal: ReturnType<typeof runsByTask> },
) {
  const execution = readExecution(group, task);
  const tasks = snapshot?.tasks ?? listTasks(group);
  const journal = snapshot?.journal ?? runsByTask(group);
  const runs = journal.get(task) ?? [];
  const active = runs.filter((run) => !run.completion).map(({ run }) => run);
  const directUsage = totalUsage(runs);
  const usage = totalUsage([...subtreeTasks(tasks, task)].flatMap((id) => journal.get(id) ?? []));
  return {
    task,
    ...execution,
    state: execution.mode === "enabled" ? (active.length ? "running" : "idle") : execution.mode,
    active,
    idle: active.length === 0,
    runs: runs.length,
    usage,
    directUsage,
    remaining: {
      usd: execution.budget.usd == null ? null : execution.budget.usd - usage.usd,
      responses: execution.budget.responses == null ? null : execution.budget.responses - usage.responses,
    },
    scope: "native run journal; subtree observed usage only, excludes inherited entries and detached processes",
  };
}
export function matchesTaskExecution(group: Group, task: number, state: "idle" | "running" | "paused" | "cancelled") {
  const reading = taskExecution(group, task);
  return state === "idle" ? reading.idle : state === "running" ? !reading.idle : reading.mode === state;
}
export function budgetReached(group: Group, task: number, dimension: "usd" | "responses", threshold = 1): boolean {
  if (!Number.isFinite(threshold) || threshold < 0) throw Error("Invalid budget threshold.");
  const reading = taskExecution(group, task);
  const target = reading.budget[dimension];
  return target != null && reading.usage[dimension] >= target * threshold;
}
export function admissionAllowed(group: Group, task: number | null): boolean {
  return task === null || readExecution(group, task).mode === "enabled";
}
export function prospectiveTask(group: Group, sessionId: string, defaultTask?: number | null): number | null {
  const focus = focusedTask(group, sessionId);
  if (focus !== null) return focus;
  if (defaultTask == null) return null;
  // Once this native session explicitly participates, a subsequent leave clears its owner.
  return listTasks(group).some((task) => task.participants.some((p) => p.session_id === sessionId))
    ? null
    : defaultTask;
}
function entryUsage(entry: SessionEntry) {
  switch (entry.type) {
    case "message":
      return entry.message.role === "assistant" || entry.message.role === "toolResult"
        ? entry.message.usage
        : undefined;
    case "usage":
    case "compaction":
    case "branch_summary":
      return entry.usage;
    default:
      return undefined;
  }
}
export function observedRunUsage(entries: SessionEntry[], inherited: Set<string>): RunUsage {
  const totals: RunUsage = { responses: 0, usd: 0, missingCost: 0 };
  for (const entry of entries.filter((candidate) => !inherited.has(candidate.id))) {
    const assistant = entry.type === "message" && entry.message.role === "assistant";
    if (assistant) totals.responses++;
    const usage = entryUsage(entry);
    const cost = usage?.cost?.total;
    if (cost !== undefined && Number.isFinite(cost)) totals.usd += cost;
    else if (assistant || usage) totals.missingCost++;
  }
  return totals;
}
function cancelOwnedRuns(group: Group, task: number) {
  for (const member of group.members.values()) {
    if (member.stopped || member.stopping) continue;
    const id = member.session?.sessionManager.getSessionId() ?? group.sessionId;
    const run = activeRun(group, id);
    if (run?.taskId === task) member.cancelRun?.(run.runId);
  }
}
function changeTaskExecution(group: Group, task: number, action: Action) {
  const before = readExecution(group, task);
  if (action === "status") return taskExecution(group, task);
  const mode = action === "pause" ? "paused" : action === "cancel" ? "cancelled" : "enabled";
  if (mode !== before.mode) save(group, task, { ...before, mode });
  if (action === "cancel") cancelOwnedRuns(group, task);
  if (action === "resume") for (const member of group.members.values()) member.pump();
  return taskExecution(group, task);
}
function setTaskBudget(group: Group, task: number, budget: Budget) {
  if (budget.usd != null && (!Number.isFinite(budget.usd) || budget.usd < 0)) throw Error("Invalid USD target.");
  if (budget.responses != null && (!Number.isSafeInteger(budget.responses) || budget.responses < 0))
    throw Error("Invalid response target.");
  const before = readExecution(group, task);
  save(group, task, { ...before, budget: { ...before.budget, ...budget } });
  return taskExecution(group, task);
}
export function installTaskExecution(pi: ExtensionAPI, current: TaskCurrent) {
  function need(ctx: ExtensionContext) {
    const problem = profileProblem(pi, ctx);
    if (problem) throw Error(problem);
    const me = current();
    if (!me || me.group.closed) throw Error("No live Apple Pi peer group.");
    return me.group;
  }
  function authorize(group: Group, task: number, ctx: ExtensionContext, action?: Action) {
    const sessionId = ctx.sessionManager.getSessionId();
    if (readTask(group, task).created_session_id !== sessionId)
      throw Error("Only the task creator or human operator may change task execution or budget.");
    if (action === "cancel" && activeRun(group, sessionId)?.taskId === task)
      throw Error("A caller cannot cancel its own active task execution.");
  }
  const id = Type.Integer({ minimum: 1 });
  const object = { additionalProperties: false };
  const action = Type.Union([
    Type.Literal("status"),
    Type.Literal("pause"),
    Type.Literal("resume"),
    Type.Literal("cancel"),
  ]);
  const result = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
    details: value,
  });
  pi.registerTool({
    name: "task_control",
    label: "Task execution",
    description:
      "Inspect, pause new mailbox admissions, resume or cancel active native task-owned runs. Direct human foreground prompts are not gated by mailbox admission. Only the task creator or human may mutate; self-cancel is refused. Cancellation is cooperative, not OS process supervision.",
    parameters: Type.Object({ task: id, action: Type.Optional(action) }, object),
    async execute(_id, { task, action = "status" }, _signal, _update, ctx) {
      const group = need(ctx);
      if (action !== "status") authorize(group, task, ctx, action);
      return result(changeTaskExecution(group, task, action));
    },
  });
  pi.registerTool({
    name: "task_budget",
    label: "Task model usage target",
    description:
      "Read observed task-owned subtree run usage and current advisory USD and response targets. Only the human may mutate targets using /ap-task-budget. Never blocks or truncates work.",
    parameters: Type.Object({ task: id }, object),
    async execute(_id, { task }, _signal, _update, ctx) {
      return result(taskExecution(need(ctx), task));
    },
  });
  pi.registerCommand("ap-task-budget", {
    description: "Read or set advisory task budget: /ap-task-budget <id> [JSON {usd,responses}]",
    handler: async (args, ctx) => {
      try {
        const match = /^([1-9][0-9]*)(?:\s+([\s\S]+))?$/.exec(args.trim());
        if (!match) throw Error("Usage: /ap-task-budget <id> [JSON {usd,responses}]");
        const task = Number(match[1]);
        const group = need(ctx);
        const budget = match[2] === undefined ? undefined : (JSON.parse(match[2]) as Budget);
        if (
          budget !== undefined &&
          (!budget ||
            typeof budget !== "object" ||
            Array.isArray(budget) ||
            Object.keys(budget).some((key) => key !== "usd" && key !== "responses"))
        )
          throw Error("Expected JSON object with usd and/or responses.");
        ctx.ui.notify(
          JSON.stringify(
            budget === undefined ? taskExecution(group, task) : setTaskBudget(group, task, budget),
            null,
            2,
          ),
          "info",
        );
      } catch (error) {
        ctx.ui.notify(String(error), "warning");
      }
    },
  });
  pi.registerCommand("ap-task-execution", {
    description: "Inspect or control task mailbox admissions: /ap-task-execution <id> [pause|resume|cancel]",
    handler: async (args, ctx) => {
      try {
        const match = /^([1-9][0-9]*)(?:\s+(pause|resume|cancel|status))?$/.exec(args.trim());
        if (!match) throw Error("Usage: /ap-task-execution <id> [pause|resume|cancel]");
        const task = Number(match[1]);
        const requested = (match[2] ?? "status") as Action;
        if (requested === "cancel" && !(await ctx.ui.confirm("Cancel task runs?", `Task ${task}`))) return;
        ctx.ui.notify(JSON.stringify(changeTaskExecution(need(ctx), task, requested), null, 2), "info");
      } catch (error) {
        ctx.ui.notify(String(error), "warning");
      }
    },
  });
}
