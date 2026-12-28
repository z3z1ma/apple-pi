import type { TaskInfo } from "./api.ts";
import { age } from "./facts.ts";
import { fullTime, useClock } from "./time.tsx";

// Admission, execution, status and completion are independent. In particular a
// pause can coexist with live runs, and cancelling execution doesn't close work.
export function admissionLabel(task: TaskInfo) {
  if (task.execution_mode === "paused") return "Admission paused";
  if (task.execution_mode === "cancelled") return "Execution cancelled";
  return "";
}
export function isQuiet(task: TaskInfo) {
  return task.status === "ready" && !!task.quiescent_since && !admissionLabel(task);
}
export function outcomeLabel(task: TaskInfo) {
  if (task.status !== "closed" || !task.outcome) return "";
  return { success: "Succeeded", failure: "Failed", cancelled: "Cancelled", unspecified: "Unspecified" }[task.outcome];
}
function Quiet({ since }: { since: string }) {
  const elapsed = useClock((now) => age(since, now));
  return <span title={`Quiet since ${fullTime(since)}`}>Quiet for {elapsed}</span>;
}
export function ExecutionNote({ task, running }: { task: TaskInfo; running: number }) {
  const admission = admissionLabel(task);
  if (admission)
    return (
      <span className="task-admission" data-mode={task.execution_mode}>
        {admission}
      </span>
    );
  return !running && isQuiet(task) ? <Quiet since={task.quiescent_since!} /> : null;
}
export function LedgerHeading({ task, runs }: { task: TaskInfo; runs: number }) {
  return (
    <>
      <span className="task-row-id" aria-hidden="true">
        #{task.id}
      </span>
      <span className="task-name">{task.title}</span>
      <span className="task-row-note">
        {runs > 0 && (
          <span className="ledger-runs">
            {runs} active {runs === 1 ? "run" : "runs"}
          </span>
        )}
        {task.participants.length > 0 && outcomeLabel(task) && <span>{outcomeLabel(task)}</span>}
        <ExecutionNote task={task} running={runs} />
        {task.blocked_reason && (
          <span className="blocker-tag" title={task.blocked_reason}>
            {task.blocked_reason}
          </span>
        )}
      </span>
    </>
  );
}
