import type { ControlResults, ToolResults } from "./tool-results.d.ts";

// One vocabulary, in model order. The host binds definitions to this manifest at
// startup. HTTP discovery and dispatch use those very same bound definitions.
export const sharedToolNames: readonly string[] = [
  "peers",
  "spawn",
  "fork",
  "send",
  "introspect",
  "select",
  "state",
  "idea",
  "direction",
  "lock",
  "task_create",
  "task",
  "task_control",
  "agent_control",
  "elicit",
  "record",
] satisfies (keyof ToolResults)[];
// Transcript readers recognize the former name of pipe, never a live tool alias.
export const recordedCommandNames: readonly string[] = ["bash", "pipe", "monitor"];

const humanControls: readonly string[] = [
  "attentiveness",
  "side_thread",
  "budget",
  "retry_directory",
  "elicitation_answer",
  "direction_review",
  "direction_share",
  "consultation_decide",
  "consultation_cancel",
  "decision_invite",
  "decision_contribute",
] satisfies (keyof ControlResults)[];
export const agentControlNames: readonly string[] = [
  "canvas",
  "code_room",
  "deadline",
  "network",
  "delivery",
] satisfies (keyof ControlResults)[];

export const controlNames: readonly string[] = [...humanControls, ...agentControlNames];

// Coarse documentation only. Dispatch checks identity and action-specific permissions.
export function callerScope(name: string) {
  if (name === "canvas" || name === "code_room") return "Trajectory HTTP only";
  if (humanControls.includes(name)) return "Human HTTP only";
  if (controlNames.includes(name)) return "HTTP (human or scoped trajectory)";
  if (name === "select") return "Model or trajectory script";
  return "Model or HTTP";
}

export function operationPath(name: string) {
  if (sharedToolNames.includes(name)) return `/api/tools/${name}`;
  if (controlNames.includes(name)) return `/api/controls/${name}`;
  throw new Error(`Unknown tool or control: ${name}`);
}
