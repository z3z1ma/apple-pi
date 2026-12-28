import type { TaskInfo } from "./api.ts";

export const GROUPS = ["draft", "ready", "in work", "blocked"] as const;
// Status controls follow the board, skipping the observed lane and including the archive.
export const TASK_STATUSES = [...GROUPS.filter((group) => group !== "in work"), "closed"] as const;

// Membership outlives execution. Only a live run displaces a ready task or draft.
export function taskLane(task: TaskInfo, running: boolean) {
  return running && (task.status === "ready" || task.status === "draft") ? "in work" : task.status;
}
