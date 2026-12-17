import { Type } from "typebox";
import { defineOperation, type Caller } from "./operations.ts";
import type { Store } from "./store.ts";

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
