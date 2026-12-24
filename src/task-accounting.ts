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

// Explicit focus (even after leaving or closing it) permanently supersedes the
// spawn default. Prepare once for repeated admission checks, never cache the owner.
function ownerLookup(db: DatabaseSync) {
  const lookup = db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM focus WHERE trajectory_id=:id)
    THEN (SELECT f.task_id FROM focus f JOIN tasks t ON t.id=f.task_id
      WHERE f.trajectory_id=:id AND f.ended_at IS NULL AND t.status!='closed')
    ELSE (SELECT s.task_id FROM spawn_task_owners s JOIN tasks t ON t.id=s.task_id
      WHERE s.trajectory_id=:id AND t.status!='closed'
        AND NOT EXISTS (SELECT 1 FROM released_spawn_task_owners x WHERE x.trajectory_id=s.trajectory_id))
    END AS task_id`);
  return (id: string) => lookup.get({ id })!.task_id as number | null;
}

export function prospectiveTaskOwner(db: DatabaseSync, trajectoryId: string) {
  return ownerLookup(db)(trajectoryId);
}

// Extension scripts run with their registered owner's identity, not necessarily the invoking run.
// Do not infer ownership from an owner's unrelated concurrent run, or charge reusable view rows.
function isRunCommand(callId: string) {
  return !callId.startsWith("view:") && !callId.startsWith("file:");
}

function taskTree(root: string, recursive: string) {
  return `WITH RECURSIVE tree(id) AS (
    SELECT ${root} UNION ALL SELECT t.id FROM tasks t JOIN tree ON t.parent_id=tree.id WHERE ${recursive}
  )`;
}

// Drive each join from the requested subtree. IN (correlated subquery) can rebuild
// an owner list for every row of the entire history when used inside a view.
function modelRows(tree: string) {
  return `${tree}, owned(id) AS MATERIALIZED (
    SELECT o.run_id FROM tree CROSS JOIN run_task_owners o ON o.task_id=tree.id
  ), branches AS (SELECT a.* FROM tree CROSS JOIN consultation_attempts a ON a.task_id=tree.id),
  model AS (SELECT input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost FROM owned
    CROSS JOIN assistant_entry_run_owners e ON e.run_id=owned.id
    CROSS JOIN entry_usage u ON e.trajectory_id=u.trajectory_id AND e.seq=u.seq
    UNION ALL SELECT input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost FROM branches WHERE ended_at IS NOT NULL AND cost IS NOT NULL)`;
}

const tree = taskTree("?", "?");
const modelUsage = modelRows(tree);
const metrics = {
  runs: `(SELECT count(*) FROM owned)+(SELECT count(*) FROM branches)`,
  active_runs: `(SELECT count(*) FROM owned CROSS JOIN coordination_runs r ON r.id=owned.id WHERE r.ended_at IS NULL)
    +(SELECT count(*) FROM branches WHERE ended_at IS NULL)`,
  inferences: `(SELECT count(*) FROM owned CROSS JOIN inference_run_owners i ON i.run_id=owned.id)+(SELECT count(*) FROM branches)`,
  responses: "count(*)",
  unknown_cost: "count(*)-count(cost)",
  usd: "coalesce(sum(cost),0)",
  input_tokens: "coalesce(sum(input_tokens),0)",
  output_tokens: "coalesce(sum(output_tokens),0)",
  cache_read_tokens: "coalesce(sum(cache_read_tokens),0)",
  cache_write_tokens: "coalesce(sum(cache_write_tokens),0)",
  commands: `(SELECT count(*) FROM cmds)`,
  active_commands: `(SELECT count(*) FROM cmds WHERE state IN ('queued','running'))`,
  bash_load_seconds: `(SELECT coalesce(sum(load * max(0,(julianday(coalesce(ended_at,'now'))-julianday(started_at))*86400)),0)
    FROM cmds WHERE started_at IS NOT NULL)`,
  terminals: `(SELECT count(*) FROM terms)`,
  active_terminals: `(SELECT count(*) FROM terms WHERE state!='ended')`,
} satisfies Record<keyof TaskResourceUsage, string>;

function usageQuery(model: string, projection: string) {
  return `${model},
    cmds AS (SELECT c.state,c.load,c.started_at,c.ended_at FROM owned
      CROSS JOIN command_run_owners o ON o.run_id=owned.id CROSS JOIN commands c ON c.id=o.command_id),
    terms AS (SELECT t.state FROM owned
      CROSS JOIN terminal_run_owners o ON o.run_id=owned.id CROSS JOIN terminals t ON t.id=o.terminal_id)
    SELECT ${projection} FROM model`;
}
const columns = Object.entries(metrics);
const usageSql = usageQuery(modelUsage, columns.map(([name, sql]) => `${sql} AS ${name}`).join(", "));

// SQLite has no LATERAL subquery. Expand a single aggregate row per selected
// task/scope with json_each, so all columns share one traversal of the responses.
const usageRow = usageQuery(
  modelRows(taskTree("root.id", "s.scope='subtree'")),
  `json_array(json_object(${columns.map(([name, sql]) => `'${name}', ${sql}`).join(", ")}))`,
);
const configured =
  "b.usd IS NOT NULL OR b.responses IS NOT NULL OR b.max_concurrent_runs IS NOT NULL OR b.max_active_commands IS NOT NULL";
function ancestors(root: string) {
  return `WITH RECURSIVE ancestors(id) AS (SELECT ${root} UNION ALL SELECT t.parent_id FROM ancestors a CROSS JOIN tasks t ON t.id=a.id WHERE t.parent_id IS NOT NULL)`;
}
export const taskReadingViews = `
CREATE VIEW IF NOT EXISTS task_usage AS
WITH scopes(scope) AS (VALUES ('direct'), ('subtree'))
SELECT root.id AS task_id, s.scope, ${columns.map(([name]) => `json_extract(totals.value,'$.${name}') AS ${name}`).join(", ")}
FROM tasks root CROSS JOIN scopes s CROSS JOIN json_each((${usageRow})) totals;

CREATE VIEW IF NOT EXISTS task_budget_members AS
SELECT member.id AS task_id,b.task_id AS budget_task_id
FROM tasks member CROSS JOIN json_each((${ancestors("member.id")} SELECT json_group_array(id) FROM ancestors)) a
CROSS JOIN task_budgets b ON b.task_id=a.value WHERE ${configured};

CREATE VIEW IF NOT EXISTS task_budget_readings AS
SELECT b.task_id,t.title,b.usd,b.responses,b.max_concurrent_runs,b.max_active_commands,
  u.usd AS spent,u.responses AS completed,u.unknown_cost AS unknown,u.active_runs,u.active_commands
FROM task_budgets b JOIN tasks t ON t.id=b.task_id JOIN task_usage u ON u.task_id=b.task_id
WHERE u.scope='subtree' AND (${configured});
`;

export function createTaskAccounting(db: DatabaseSync) {
  const currentRun = db.prepare(
    "SELECT id FROM coordination_runs WHERE trajectory_id=? AND ended_at IS NULL ORDER BY id DESC LIMIT 1",
  );
  const activeRun = (trajectoryId: string): string | null => {
    const row = currentRun.get(trajectoryId);
    return row ? String(row.id) : null;
  };
  const prospectiveOwner = ownerLookup(db);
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
  // Admission depends only on outstanding work. Drive these joins from the state
  // indexes, including background commands whose owning run has already ended.
  const activeRuns = `(SELECT count(*) FROM coordination_runs r CROSS JOIN run_task_owners o ON o.run_id=r.id
    WHERE r.ended_at IS NULL AND o.task_id IN tree) + (SELECT count(*) FROM consultation_attempts WHERE task_id IN tree AND ended_at IS NULL)`;
  const activeCommands = `(SELECT count(*) FROM commands c CROSS JOIN command_run_owners a ON a.command_id=c.id
    CROSS JOIN run_task_owners o ON o.run_id=a.run_id WHERE c.state IN ('queued','running') AND o.task_id IN tree)`;
  function usage(taskId: number, recursive: boolean): TaskResourceUsage {
    return db.prepare(usageSql).get(taskId, Number(recursive)) as TaskResourceUsage;
  }
  // Mirror modelUsage for this task alone. Drive the joins from owned runs and
  // materialize only timestamp/cost pairs, not the entries or their contents.
  function taskActivity(taskId: number) {
    const rows = db
      .prepare(`WITH points(ms,cost) AS MATERIALIZED (
      SELECT round(unixepoch(t.at,'subsec')*1000),u.cost FROM run_task_owners o
        CROSS JOIN assistant_entry_run_owners e ON e.run_id=o.run_id
        CROSS JOIN entry_usage u ON u.trajectory_id=e.trajectory_id AND u.seq=e.seq
        CROSS JOIN entry_times t ON t.trajectory_id=e.trajectory_id AND t.seq=e.seq
        WHERE o.task_id=?
      UNION ALL SELECT round(unixepoch(ended_at,'subsec')*1000),cost FROM consultation_attempts
        WHERE task_id=? AND ended_at IS NOT NULL AND cost IS NOT NULL
    ), bounds AS (SELECT min(ms) AS first,max(ms) AS last FROM points HAVING count(ms)=count(*))
    SELECT first,last,min(47,cast((ms-first)*48/max(1,last-first) AS INTEGER)) AS bin,
      count(*) AS responses,coalesce(sum(cost),0) AS usd
      FROM bounds CROSS JOIN points GROUP BY bin`)
      .all(taskId, taskId) as {
      first: number;
      last: number;
      bin: number;
      responses: number;
      usd: number;
    }[];
    if (!rows[0]) return null;
    const { first, last } = rows[0];
    // Equal intervals, with the final interval closed on the right.
    const bins = Array.from({ length: first === last ? 1 : 48 }, () => ({ responses: 0, usd: 0 }));
    for (const { bin, responses, usd } of rows) bins[bin] = { responses, usd };
    return { first: new Date(first).toISOString(), last: new Date(last).toISOString(), bins };
  }
  function taskUsage(taskId: number) {
    const task = db
      .prepare("SELECT EXISTS(SELECT 1 FROM tasks WHERE parent_id=t.id) AS children FROM tasks t WHERE t.id=?")
      .get(taskId);
    if (!task) throw new Error(`No task ${taskId}.`);
    const direct = usage(taskId, false);
    const subtree = task.children ? usage(taskId, true) : direct;
    return { task_id: taskId, direct: { ...direct }, subtree: { ...subtree } };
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
  const anyBudget = db.prepare("SELECT 1 FROM task_budgets LIMIT 1");
  function envelopes(taskId: number) {
    if (!anyBudget.get()) return [];
    return db
      .prepare(`${ancestors("?")}
      SELECT b.task_id, t.title, b.usd, b.responses, b.max_concurrent_runs, b.max_active_commands FROM task_budgets b JOIN tasks t ON t.id=b.task_id
      WHERE b.task_id IN ancestors AND (${configured}) ORDER BY b.task_id`)
      .all(taskId) as Omit<TaskBudgetReading, "spent" | "completed" | "unknown" | "active_runs" | "active_commands">[];
  }
  function taskBudgetReadings(taskId: number): TaskBudgetReading[] {
    const rows = envelopes(taskId);
    if (!rows.length) return [];
    const totals = db.prepare(`${modelUsage} SELECT coalesce(sum(cost),0) AS spent, count(*) AS completed,
      count(*)-count(cost) AS unknown, ${activeRuns} AS active_runs, ${activeCommands} AS active_commands FROM model`);
    return rows.map((row) => {
      return { ...row, ...totals.get(row.task_id, 1) } as TaskBudgetReading;
    });
  }
  function limit(taskId: number | null, dimension: "runs" | "commands") {
    if (taskId === null) return null;
    for (const b of envelopes(taskId)) {
      const cap = dimension === "runs" ? b.max_concurrent_runs : b.max_active_commands;
      if (cap === null) continue;
      const count = dimension === "runs" ? activeRuns : activeCommands;
      const active = Number(db.prepare(`${tree} SELECT ${count} AS active`).get(b.task_id, 1)!.active);
      if (active >= cap) return `Task ${b.task_id} subtree ${dimension} limit reached (${active}/${cap}).`;
    }
    return null;
  }
  function budgetReached(taskId: number, dimension: "usd" | "responses", threshold = 1) {
    const target = db.prepare("SELECT usd,responses FROM task_budgets WHERE task_id=?").get(taskId)?.[dimension];
    if (target == null) return false;
    const aggregate = dimension === "usd" ? "coalesce(sum(cost),0)" : "count(*)";
    const total = db.prepare(`${modelUsage} SELECT ${aggregate} AS total FROM model`).get(taskId, 1)!.total;
    return Number(total) >= Number(target) * threshold;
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
    taskActivity,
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
