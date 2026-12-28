import type { TaskInfo } from "./api.ts";
import { GROUPS } from "./task-lane.ts";
import { isQuiet } from "./task-register-facts.tsx";

const scopes = ["all", "closed", "needs", "running", ...GROUPS, "paused", "quiet", "failed"] as const;
export type TaskScope = (typeof scopes)[number];

export function taskScope(value: string | null) {
  return scopes.find((scope) => scope === value) ?? "all";
}

export const scopeLabels: Record<TaskScope, string> = {
  all: "All",
  needs: "Needs you",
  running: "Running",
  "in work": "In work",
  ready: "Ready",
  blocked: "Blocked",
  draft: "Draft",
  closed: "Closed",
  paused: "Paused",
  quiet: "Quiet",
  failed: "Failed",
};

export function taskRegisterLabel(params: URLSearchParams) {
  const scope = taskScope(params.get("scope"));
  const query = params.get("q")?.trim();
  return ["Tasks", scope !== "all" && scopeLabels[scope], query && `“${query}”`].filter(Boolean).join(" · ");
}

type Group = readonly [(typeof GROUPS)[number] | "closed", TaskInfo[]];

// Count within the search, not the scope: the other buttons are exits from a narrow result set.
export function scopeResults(
  groups: Group[],
  waiting: ReadonlyMap<number | null, unknown>,
  scope: TaskScope,
  running: (task: TaskInfo) => boolean,
  searching: boolean,
) {
  const counts = new Map<TaskScope, number>();
  const visible: Group[] = [];
  const checks = {
    // Search includes closed tasks; the unfiltered register starts with open work.
    all: (t: TaskInfo) => searching || t.status !== "closed",
    needs: (t: TaskInfo) => waiting.has(t.id),
    running,
    paused: (t: TaskInfo) => t.execution_mode === "paused",
    quiet: (t: TaskInfo) => isQuiet(t) && !running(t),
    failed: (t: TaskInfo) => t.outcome === "failure",
  };
  for (const [name, tasks] of groups) {
    counts.set(name, tasks.length);
    if (name === scope) visible.push([name, tasks]);
    for (const key of Object.keys(checks) as (keyof typeof checks)[]) {
      const subset = tasks.filter(checks[key]);
      counts.set(key, (counts.get(key) ?? 0) + subset.length);
      if (scope === key) visible.push([name, subset]);
    }
  }
  return { visible, counts, count: counts.get(scope) ?? 0 };
}

const hints: Partial<Record<TaskScope, string>> = {
  paused: "Admission paused; current runs can finish",
  quiet: "Ready tasks the host reports as quiescent",
  failed: "Tasks closed with a failure outcome",
  running: "Tasks that directly own active runs, including blocked and closed tasks",
  "in work": "Ready tasks and drafts with active runs",
  ready: "Ready tasks without active runs",
  draft: "Drafts without active runs",
};

export function TaskScopes({
  scope,
  counts,
  choose,
  legacy,
  searching,
}: {
  scope: TaskScope;
  counts: Map<TaskScope, number>;
  legacy: boolean;
  searching: boolean;
  choose: (next: TaskScope) => void;
}) {
  const shown = scopes.filter(
    (key) => key === scope || !["paused", "quiet", "failed"].includes(key) || counts.get(key),
  );
  const label = (key: TaskScope) =>
    key === "all" && !searching ? "Open" : key === "running" && legacy ? "Focused & running" : scopeLabels[key];
  return (
    <>
      <div className="task-scopes" role="group" aria-label="Show tasks">
        {shown.map((key) => (
          <button
            key={key}
            type="button"
            data-scope={key}
            data-empty={!counts.get(key)}
            title={
              key === "running" && legacy ? "Older host: at least one running participant is focused here" : hints[key]
            }
            aria-pressed={key === scope}
            onClick={() => choose(key)}
          >
            {label(key)} <span className="count">{counts.get(key)}</span>
          </button>
        ))}
      </div>
      <select
        className="task-scope-select"
        aria-label="Show tasks"
        value={scope}
        onChange={(e) => choose(taskScope(e.target.value))}
      >
        {shown.map((key) => (
          <option key={key} value={key}>
            {label(key)} ({counts.get(key)})
          </option>
        ))}
      </select>
    </>
  );
}
