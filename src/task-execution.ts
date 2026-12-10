import type { DatabaseSync } from "node:sqlite";
import { Type } from "typebox";
import { defineOperation, type Caller } from "./operations.ts";
import type { Store } from "./store.ts";

export const taskExecutionSchema = `
CREATE TABLE IF NOT EXISTS task_execution_events (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  mode TEXT NOT NULL CHECK (mode IN ('enabled', 'paused', 'cancelled')),
  actor_id TEXT REFERENCES trajectories(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS task_execution_by_task ON task_execution_events(task_id, id);
-- Pending wake deliveries remain the queue. This marker tells recovery which trajectories were deferred
-- by task admission rather than interrupted mid-run.
CREATE TABLE IF NOT EXISTS task_execution_deferred (
  trajectory_id TEXT PRIMARY KEY REFERENCES trajectories(id)
);
`;

export type ExecutionMode = "enabled" | "paused" | "cancelled";
export type ExecutionState = "idle" | "running" | "paused" | "cancelled";
type OwnedRun = { runId: string; trajectoryId: string };
type OwnedCommand = { id: number; trajectoryId: string };

export function taskExecutionStore(db: DatabaseSync) {
  const mode = (task: number): ExecutionMode =>
    (db.prepare("SELECT mode FROM task_execution_events WHERE task_id=? ORDER BY id DESC LIMIT 1").get(task)?.mode as
      | ExecutionMode
      | undefined) ?? "enabled";
  const activeRuns = (task: number): OwnedRun[] =>
    db
      .prepare(`SELECT cast(r.id AS TEXT) AS runId, r.trajectory_id AS trajectoryId
      FROM coordination_runs r JOIN run_task_owners o ON o.run_id=r.id
      WHERE o.task_id=? AND r.ended_at IS NULL ORDER BY r.id`)
      .all(task) as unknown as OwnedRun[];
  const activeCommands = (task: number): OwnedCommand[] =>
    db
      .prepare(`SELECT c.id, c.trajectory_id AS trajectoryId FROM commands c
      JOIN command_run_owners co ON co.command_id=c.id JOIN run_task_owners ro ON ro.run_id=co.run_id
      WHERE ro.task_id=? AND c.state IN ('queued','running') ORDER BY c.id`)
      .all(task) as unknown as OwnedCommand[];
  return {
    defer: (id: string) => db.prepare("INSERT OR IGNORE INTO task_execution_deferred VALUES (?)").run(id),
    clearDeferred: (id: string) => db.prepare("DELETE FROM task_execution_deferred WHERE trajectory_id=?").run(id),
    deferred: () =>
      db
        .prepare("SELECT trajectory_id FROM task_execution_deferred ORDER BY rowid")
        .all()
        .map((r) => String(r.trajectory_id)),
    mode,
    activeRuns,
    activeCommands,
    status(task: number) {
      const runs = activeRuns(task);
      const commands = activeCommands(task);
      const consultationBusy = db
        .prepare("SELECT 1 FROM consultation_attempts WHERE task_id=? AND ended_at IS NULL LIMIT 1")
        .get(task);
      return {
        task,
        mode: mode(task),
        idle: runs.length === 0 && commands.length === 0 && !consultationBusy,
        runs,
        commands,
      };
    },
    setMode(task: number, next: ExecutionMode, actor: string | null) {
      if (mode(task) !== next)
        db.prepare("INSERT INTO task_execution_events(task_id,mode,actor_id,created_at) VALUES (?,?,?,?)").run(
          task,
          next,
          actor,
          new Date().toISOString(),
        );
    },
  };
}

export function matchesTaskExecution(store: Store, task: number, state: ExecutionState) {
  const status = store.taskExecution.status(task);
  return state === "idle" ? status.idle : state === "running" ? !status.idle : status.mode === state;
}

interface Controls {
  cancel: (task: number) => Promise<void>;
  resume: (task: number) => void;
  changed: () => void;
}

// Serialize mutations while cancellation awaits real command/run termination. A read still reports the live state.
export function taskExecutionOperation(store: Store, controls: Controls) {
  const cancelling = new Set<number>();
  function authorize(caller: Caller, task: number) {
    const row = store.task(task);
    if (caller.trajectory && row.created_by !== caller.trajectory.id)
      throw new Error("Only the human or the task's creator may control its execution.");
  }
  function rejectSelfCancel(caller: Caller, task: number) {
    const id = caller.trajectory?.id;
    const { runs, commands } = store.taskExecution.status(task);
    if (!id) return;
    const ownRun = runs.some((r) => r.trajectoryId === id);
    // A script may itself be running in an old owned monitor. Reject that ambiguous self-cancellation;
    // a model running on another task may cancel its own earlier, task-owned command safely.
    const ownScriptCommand = caller.position().callId !== null && commands.some((c) => c.trajectoryId === id);
    if (ownRun || ownScriptCommand)
      throw new Error("Cannot cancel a task from its own active execution; finish/yield or ask the human instead.");
  }
  async function change(caller: Caller, task: number, action: "pause" | "resume" | "cancel") {
    authorize(caller, task);
    if (cancelling.has(task)) throw new Error(`Task ${task} cancellation is still in progress.`);
    if (action === "cancel") rejectSelfCancel(caller, task);
    const mode = action === "pause" ? "paused" : action === "cancel" ? "cancelled" : "enabled";
    store.taskExecution.setMode(task, mode, caller.trajectory?.id ?? null);
    controls.changed();
    if (action === "cancel") {
      cancelling.add(task);
      try {
        await controls.cancel(task);
      } finally {
        cancelling.delete(task);
        controls.changed();
      }
    } else if (action === "resume") controls.resume(task);
  }
  return defineOperation({
    name: "task_control",
    description:
      "Read task execution status, pause admission (existing work drains), cancel active owned runs and commands and block admissions, or resume pending work. Only the human or task creator may mutate. Controls apply to exact run ownership, never membership, lineage or child tasks. Task status and pending messages are unchanged. A caller cannot cancel its own active execution. Wait with select task_control (idle, running, paused, cancelled).",
    parameters: Type.Object({
      task: Type.Integer(),
      action: Type.Optional(
        Type.Union([Type.Literal("status"), Type.Literal("pause"), Type.Literal("resume"), Type.Literal("cancel")]),
      ),
    }),
    run: async (caller, { task, action = "status" }) => {
      store.task(task);
      if (action !== "status") await change(caller, task, action);
      const status = store.taskExecution.status(task);
      return { text: JSON.stringify(status), ...status };
    },
  });
}
