import type { TaskInfo } from "./api.ts";

export const GROUPS = ["in work", "ready", "blocked", "draft"] as const;

// Membership outlives execution. Only a live run displaces a ready task or draft.
export function taskLane(task: TaskInfo, running: boolean) {
  return running && (task.status === "ready" || task.status === "draft") ? "in work" : task.status;
}
