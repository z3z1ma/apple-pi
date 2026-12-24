// These tools have no HTTP handler. A same-named custom executable would be misleading.
export const shellToolNames = ["bash", "pipe", "terminal"];

// Transcript readers also recognize the former name of pipe, never a live tool alias.
export const recordedCommandNames: readonly string[] = ["bash", "pipe", "monitor"];

// Discovery and the generated host inventory describe the same coarse authority.
// This is documentation, never a substitute for checking the caller at dispatch.
export function callerScope(name: string) {
  if ([...shellToolNames, "checkpoint", "yield", "exit"].includes(name)) return "Model only";
  if (["attentiveness", "stats", "task_usage", "runs", "transcript"].includes(name))
    return "HTTP (human or scoped trajectory)";
  if (name === "code_room") return "Trajectory HTTP only";
  if (["task_join", "task_leave", "elicit", "decision_update", "select"].includes(name))
    return "Model or trajectory script";
  if (
    [
      "budget",
      "retry_directory",
      "elicitation_answer",
      "consultation_decide",
      "consultation_cancel",
      "decision_invite",
      "decision_contribute",
      "publish_operation",
    ].includes(name)
  )
    return "Human HTTP only";
  if (["deadline", "stop", "retire", "network", "delivery"].includes(name)) return "HTTP (human or scoped trajectory)";
  return "Model or HTTP";
}

// The UI can also call controls and agent-defined operations by name. This
// stable script namespace is independent of the compact model vocabulary.
const httpTools = new Set([
  "attentiveness",
  "decision_update",
  "elicit",
  "elicitation_cancel",
  "elicitation_get",
  "fork",
  "introspect",
  "link",
  "lock",
  "observe",
  "peers",
  "runs",
  "select",
  "send",
  "spawn",
  "state",
  "stats",
  "task_control",
  "task_create",
  "task_join",
  "task_leave",
  "task_rename",
  "task_results",
  "task_status",
  "task_usage",
  "transcript",
]);
export function httpTool(name: string) {
  return httpTools.has(name);
}

export function operationPath(name: string) {
  return `/api/${httpTool(name) ? "tools" : "ops"}/${encodeURIComponent(name)}`;
}
