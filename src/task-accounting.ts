import type { DatabaseSync } from "node:sqlite";
import { validateBudget, type BudgetTarget } from "./budgets.ts";

// These are record facts, not a projection of current task participation. Missing rows in old records
// mean the owner was not captured; they are never backfilled from a trajectory's current focus.
export const taskAccountingSchema = `
CREATE TABLE IF NOT EXISTS spawn_task_owners (
  trajectory_id TEXT PRIMARY KEY REFERENCES trajectories(id),
  task_id INTEGER NOT NULL REFERENCES tasks(id)
);
CREATE TABLE IF NOT EXISTS released_spawn_task_owners (
  trajectory_id TEXT PRIMARY KEY REFERENCES spawn_task_owners(trajectory_id),
  released_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS run_task_owners (
  run_id INTEGER PRIMARY KEY REFERENCES coordination_runs(id),
  task_id INTEGER REFERENCES tasks(id)
);
CREATE INDEX IF NOT EXISTS run_task_owner_task ON run_task_owners(task_id, run_id);
CREATE TABLE IF NOT EXISTS inference_run_owners (
  inference_id INTEGER PRIMARY KEY REFERENCES inferences(id),
  run_id INTEGER NOT NULL REFERENCES coordination_runs(id)
);
CREATE TABLE IF NOT EXISTS assistant_entry_run_owners (
  trajectory_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  run_id INTEGER NOT NULL REFERENCES coordination_runs(id),
  PRIMARY KEY (trajectory_id, seq),
  FOREIGN KEY (trajectory_id, seq) REFERENCES entries(trajectory_id, seq)
);
CREATE TABLE IF NOT EXISTS command_run_owners (
  command_id INTEGER PRIMARY KEY REFERENCES commands(id),
  run_id INTEGER NOT NULL REFERENCES coordination_runs(id)
);
CREATE TABLE IF NOT EXISTS terminal_run_owners (
  terminal_id TEXT PRIMARY KEY REFERENCES terminals(id),
  run_id INTEGER NOT NULL REFERENCES coordination_runs(id)
);
CREATE INDEX IF NOT EXISTS inference_run_owner_run ON inference_run_owners(run_id);
CREATE INDEX IF NOT EXISTS assistant_entry_run_owner_run ON assistant_entry_run_owners(run_id);
CREATE INDEX IF NOT EXISTS command_run_owner_run ON command_run_owners(run_id);
CREATE INDEX IF NOT EXISTS terminal_run_owner_run ON terminal_run_owners(run_id);
CREATE TABLE IF NOT EXISTS task_budgets (
  task_id INTEGER PRIMARY KEY REFERENCES tasks(id),
  usd REAL CHECK (usd >= 0),
  responses INTEGER CHECK (responses >= 0),
  max_concurrent_runs INTEGER CHECK (max_concurrent_runs >= 0),
  max_active_commands INTEGER CHECK (max_active_commands >= 0),
  updated_at TEXT NOT NULL
);
`;

export type TaskResourceUsage = {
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
export type TaskBudgetTarget = BudgetTarget & { max_concurrent_runs?: number; max_active_commands?: number };
export function validateTaskBudget(budget: TaskBudgetTarget) {
  validateBudget(budget);
  for (const key of ["max_concurrent_runs", "max_active_commands"] as const) {
    const n = budget[key];
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 0))
      throw new Error(`${key} must be a nonnegative safe integer.`);
  }
}
export type TaskBudgetReading = {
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
};

export function prospectiveTaskOwner(db: DatabaseSync, trajectoryId: string): number | null {
  // Explicit focus (including leaving or closing it) supersedes the spawn default permanently.
  const row = db.prepare(`SELECT task_id FROM focus WHERE trajectory_id=? ORDER BY id DESC LIMIT 1`).get(trajectoryId);
  if (row) {
    const current = db
      .prepare(`SELECT f.task_id FROM focus f JOIN tasks t ON t.id=f.task_id
      WHERE f.trajectory_id=? AND f.ended_at IS NULL AND t.status!='closed'`)
      .get(trajectoryId);
    return current ? Number(current.task_id) : null;
  }
  const inherited = db
    .prepare(`SELECT s.task_id FROM spawn_task_owners s JOIN tasks t ON t.id=s.task_id
    WHERE s.trajectory_id=? AND t.status!='closed'
      AND NOT EXISTS (SELECT 1 FROM released_spawn_task_owners x WHERE x.trajectory_id=s.trajectory_id)`)
    .get(trajectoryId);
  return inherited ? Number(inherited.task_id) : null;
}

// Extension scripts run with their registered owner's identity, not necessarily the invoking run.
// Do not infer ownership from an owner's unrelated concurrent run, or charge reusable view rows.
function isRunCommand(callId: string) {
  return !callId.startsWith("view:") && !callId.startsWith("file:");
}

export function createTaskAccounting(db: DatabaseSync) {
  const activeRun = (trajectoryId: string): string | null => {
    const row = db
      .prepare(`SELECT id FROM coordination_runs WHERE trajectory_id=? AND ended_at IS NULL ORDER BY id DESC LIMIT 1`)
      .get(trajectoryId);
    return row ? String(row.id) : null;
  };
  const prospectiveOwner = (trajectoryId: string) => prospectiveTaskOwner(db, trajectoryId);
  const owner = (runId: string): number | null => {
    const row = db.prepare("SELECT task_id FROM run_task_owners WHERE run_id=?").get(runId);
    return row?.task_id == null ? null : Number(row.task_id);
  };
  function assignment(explicit: number | undefined, starter: string | null): number | null {
    if (explicit !== undefined) {
      if (!db.prepare("SELECT 1 FROM tasks WHERE id=? AND status!='closed'").get(explicit))
        throw new Error(`Task ${explicit} does not exist or is closed.`);
      return explicit;
    }
    return starter === null ? null : prospectiveOwner(starter);
  }
  function captureSpawn(trajectoryId: string, starter: string | null, explicit?: number) {
    const taskId = assignment(explicit, starter);
    if (taskId !== null) db.prepare("INSERT INTO spawn_task_owners VALUES (?, ?)").run(trajectoryId, taskId);
  }
  function captureEntry(trajectoryId: string, seq: number) {
    const run = activeRun(trajectoryId);
    if (run !== null) db.prepare("INSERT INTO assistant_entry_run_owners VALUES (?, ?, ?)").run(trajectoryId, seq, run);
  }
  function captureInference(trajectoryId: string, inferenceId: number) {
    const run = activeRun(trajectoryId);
    if (run !== null) db.prepare("INSERT INTO inference_run_owners VALUES (?, ?)").run(inferenceId, run);
  }
  function captureCommand(trajectoryId: string, commandId: number, callId: string) {
    if (!isRunCommand(callId)) return;
    const run = activeRun(trajectoryId);
    if (run !== null) db.prepare("INSERT INTO command_run_owners VALUES (?, ?)").run(commandId, run);
  }
  function captureTerminal(trajectoryId: string | null, terminalId: string) {
    if (trajectoryId === null) return;
    const run = activeRun(trajectoryId);
    if (run !== null) db.prepare("INSERT INTO terminal_run_owners VALUES (?, ?)").run(terminalId, run);
  }
  function usage(taskId: number, recursive: boolean): TaskResourceUsage {
    return db
      .prepare(`WITH RECURSIVE tree(id) AS (
        SELECT ? UNION ALL SELECT t.id FROM tasks t JOIN tree ON t.parent_id=tree.id WHERE ?
      ), owned(id) AS (SELECT run_id FROM run_task_owners WHERE task_id IN (SELECT id FROM tree)),
      branches AS (SELECT * FROM consultation_attempts WHERE task_id IN (SELECT id FROM tree)),
      model AS (SELECT input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost FROM entry_usage u JOIN assistant_entry_run_owners e ON e.trajectory_id=u.trajectory_id AND e.seq=u.seq WHERE e.run_id IN owned
        UNION ALL SELECT input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost FROM branches WHERE ended_at IS NOT NULL AND cost IS NOT NULL),
      cmds AS (SELECT c.* FROM commands c JOIN command_run_owners o ON o.command_id=c.id WHERE o.run_id IN owned),
      terms AS (SELECT t.* FROM terminals t JOIN terminal_run_owners o ON o.terminal_id=t.id WHERE o.run_id IN owned)
      SELECT (SELECT count(*) FROM owned)+(SELECT count(*) FROM branches) AS runs,
        (SELECT count(*) FROM coordination_runs WHERE id IN owned AND ended_at IS NULL)+(SELECT count(*) FROM branches WHERE ended_at IS NULL) AS active_runs,
        (SELECT count(*) FROM inference_run_owners WHERE run_id IN owned)+(SELECT count(*) FROM branches) AS inferences,
        count(*) AS responses, count(*)-count(cost) AS unknown_cost, coalesce(sum(cost),0) AS usd,
        coalesce(sum(input_tokens),0) AS input_tokens, coalesce(sum(output_tokens),0) AS output_tokens,
        coalesce(sum(cache_read_tokens),0) AS cache_read_tokens, coalesce(sum(cache_write_tokens),0) AS cache_write_tokens,
        (SELECT count(*) FROM cmds) AS commands,
        (SELECT count(*) FROM cmds WHERE state IN ('queued','running')) AS active_commands,
        (SELECT coalesce(sum(load * max(0,(julianday(coalesce(ended_at,'now'))-julianday(started_at))*86400)),0)
          FROM cmds WHERE started_at IS NOT NULL) AS bash_load_seconds,
        (SELECT count(*) FROM terms) AS terminals,
        (SELECT count(*) FROM terms WHERE state!='ended') AS active_terminals FROM model`)
      .get(taskId, Number(recursive)) as TaskResourceUsage;
  }
  function taskUsage(taskId: number) {
    if (!db.prepare("SELECT 1 FROM tasks WHERE id=?").get(taskId)) throw new Error(`No task ${taskId}.`);
    return { task_id: taskId, direct: usage(taskId, false), subtree: usage(taskId, true) };
  }
  function setTaskBudget(taskId: number, budget: TaskBudgetTarget) {
    validateTaskBudget(budget);
    if (!db.prepare("SELECT 1 FROM tasks WHERE id=?").get(taskId)) throw new Error(`No task ${taskId}.`);
    db.prepare(`INSERT INTO task_budgets (task_id,usd,responses,max_concurrent_runs,max_active_commands,updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET
      usd=excluded.usd, responses=excluded.responses, max_concurrent_runs=excluded.max_concurrent_runs, max_active_commands=excluded.max_active_commands, updated_at=excluded.updated_at`).run(
      taskId,
      budget.usd ?? null,
      budget.responses ?? null,
      budget.max_concurrent_runs ?? null,
      budget.max_active_commands ?? null,
      new Date().toISOString(),
    );
  }
  function taskBudgetReadings(taskId: number): TaskBudgetReading[] {
    const rows = db
      .prepare(`WITH RECURSIVE ancestors(id) AS (SELECT ? UNION ALL SELECT t.parent_id FROM tasks t JOIN ancestors a ON t.id=a.id WHERE t.parent_id IS NOT NULL)
      SELECT b.task_id, t.title, b.usd, b.responses, b.max_concurrent_runs, b.max_active_commands FROM task_budgets b JOIN tasks t ON t.id=b.task_id
      WHERE b.task_id IN ancestors AND (b.usd IS NOT NULL OR b.responses IS NOT NULL OR b.max_concurrent_runs IS NOT NULL OR b.max_active_commands IS NOT NULL) ORDER BY b.task_id`)
      .all(taskId) as Omit<TaskBudgetReading, "spent" | "completed" | "unknown" | "active_runs" | "active_commands">[];
    return rows.map((row) => {
      const u = usage(row.task_id, true);
      return {
        ...row,
        spent: u.usd,
        completed: u.responses,
        unknown: u.unknown_cost,
        active_runs: u.active_runs,
        active_commands: u.active_commands,
      };
    });
  }
  function limit(taskId: number | null, dimension: "runs" | "commands") {
    if (taskId === null) return null;
    for (const b of taskBudgetReadings(taskId)) {
      const cap = dimension === "runs" ? b.max_concurrent_runs : b.max_active_commands;
      const active = dimension === "runs" ? b.active_runs : b.active_commands;
      if (cap !== null && active >= cap)
        return `Task ${b.task_id} subtree ${dimension} limit reached (${active}/${cap}).`;
    }
    return null;
  }
  function budgetReached(taskId: number, dimension: "usd" | "responses", threshold = 1) {
    const row = taskBudgetReadings(taskId).find((b) => b.task_id === taskId);
    if (!row) return false;
    const target = row[dimension];
    return target !== null && (dimension === "usd" ? row.spent : row.completed) >= target * threshold;
  }
  const runLimit = (taskId: number | null) => limit(taskId, "runs");
  function commandLimit(trajectoryId: string, callId: string) {
    if (!isRunCommand(callId)) return null;
    const run = activeRun(trajectoryId);
    return limit(run === null ? null : owner(run), "commands");
  }
  return {
    budgetReached,
    runLimit,
    commandLimit,
    activeRun,
    prospectiveOwner,
    owner,
    assignment,
    captureSpawn,
    captureEntry,
    captureInference,
    captureCommand,
    captureTerminal,
    taskUsage,
    setTaskBudget,
    taskBudgetReadings,
  };
}

export function taskBudgetText(b: TaskBudgetReading) {
  const dimensions = [
    b.usd !== null && `$${b.spent.toFixed(4)}/$${b.usd.toFixed(4)} used`,
    b.responses !== null && `${b.completed}/${b.responses} responses`,
    b.max_concurrent_runs !== null && `${b.active_runs}/${b.max_concurrent_runs} concurrent runs`,
    b.max_active_commands !== null && `${b.active_commands}/${b.max_active_commands} outstanding commands`,
  ].filter(Boolean);
  return `task ${b.task_id} subtree: ${dimensions.join(", ")}; ${b.active_runs} active run(s)${b.unknown ? `; ${b.unknown} responses without recorded cost` : ""}`;
}
