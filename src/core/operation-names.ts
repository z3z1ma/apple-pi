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
  "lock",
  "task_create",
  "task",
  "task_control",
  "agent_control",
  "elicit",
  "record",
] satisfies (keyof ToolResults)[];
const modelOnlyNames: readonly string[] = ["bash", "pipe", "terminal", "checkpoint", "yield", "exit"];
// Transcript readers recognize the former name of pipe, never a live tool alias.
export const recordedCommandNames: readonly string[] = ["bash", "pipe", "monitor"];

const humanControls: readonly string[] = [
  "attentiveness",
  "side_thread",
  "budget",
  "retry_directory",
  "elicitation_answer",
  "consultation_decide",
  "consultation_cancel",
  "decision_invite",
  "decision_contribute",
  "publish_operation",
] satisfies (keyof ControlResults)[];
export const agentControlNames: readonly string[] = [
  "canvas",
  "code_room",
  "deadline",
  "network",
  "delivery",
] satisfies (keyof ControlResults)[];

const controlNames: readonly string[] = [...humanControls, ...agentControlNames];

// Never reinterpret an old built-in URL or saved proposal as an installed executable.
const retiredControlNames = ["stop", "retire"];

export const reservedOperationNames = [...sharedToolNames, ...modelOnlyNames, ...controlNames, ...retiredControlNames];

// Coarse documentation only. Dispatch checks identity and action-specific permissions.
export function callerScope(name: string) {
  if (name === "canvas" || name === "code_room") return "Trajectory HTTP only";
  if (humanControls.includes(name)) return "Human HTTP only";
  if (controlNames.includes(name)) return "HTTP (human or scoped trajectory)";
  if (name === "select") return "Model or trajectory script";
  return "Model or HTTP";
}

export function operationPath(name: string) {
  return `/api/${sharedToolNames.includes(name) ? "tools" : controlNames.includes(name) ? "controls" : "operations"}/${encodeURIComponent(name)}`;
}
