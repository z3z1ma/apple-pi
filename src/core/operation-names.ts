// Legacy names are dispatch aliases, never separately advertised operations. Keep event and record names unchanged.
export const operationAliases = {
  start: "spawn",
  workspace_sql: "introspect",
  completions: "runs",
  create_task: "task_create",
  set_task_title: "task_rename",
  work_on: "task_join",
  leave_task: "task_leave",
  set_task_status: "task_status",
  task_completions: "task_results",
  task_execution: "task_control",
  task_state: "state",
  claim: "lock",
  context_checkpoint: "checkpoint",
  diagnostics: "stats",
  set_budget: "budget",
  set_deadline: "deadline",
  finish: "exit",
} as const;

export function canonicalOperationName(name: string): string {
  return Object.hasOwn(operationAliases, name) ? operationAliases[name as keyof typeof operationAliases] : name;
}
