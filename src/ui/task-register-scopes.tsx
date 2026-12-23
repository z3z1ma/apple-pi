import type { TaskInfo } from "./api.ts";
import { GROUPS } from "./task-navigator.tsx";

const scopes = ["all", "needs", "running", ...GROUPS.map(([name]) => name), "closed"] as const;
export type TaskScope = (typeof scopes)[number];

export function taskScope(value: string | null) {
  return scopes.find((scope) => scope === value) ?? "all";
}

const labels: Record<TaskScope, string> = {
  all: "All",
  needs: "Needs you",
  running: "Running",
  "in work": "In work",
  ready: "Ready",
  blocked: "Blocked",
  draft: "Draft",
  closed: "Closed",
};

export function taskRegisterLabel(params: URLSearchParams) {
  const scope = taskScope(params.get("scope"));
  const query = params.get("q")?.trim();
  return ["Tasks", scope !== "all" && labels[scope], query && `“${query}”`].filter(Boolean).join(" · ");
}

type Group = readonly [Exclude<TaskScope, "all" | "needs" | "running">, TaskInfo[]];

// Count within the search, not the scope: the other buttons are exits from a narrow result set.
export function scopeResults(
  groups: Group[],
  waiting: ReadonlyMap<number | null, unknown>,
  scope: TaskScope,
  running: (task: TaskInfo) => boolean,
) {
  const counts = new Map<TaskScope, number>();
  const visible: Group[] = [];
  let total = 0;
  let needs = 0;
  let live = 0;
  for (const [name, tasks] of groups) {
    const attention = tasks.filter((task) => waiting.has(task.id));
    const active = tasks.filter(running);
    live += active.length;
    counts.set(name, tasks.length);
    total += tasks.length;
    needs += attention.length;
    if (scope === "needs") visible.push([name, attention]);
    else if (scope === "running") visible.push([name, active]);
    else if (scope === "all" || name === scope) visible.push([name, tasks]);
  }
  counts.set("all", total);
  counts.set("needs", needs);
  counts.set("running", live);
  return { visible, counts, count: counts.get(scope) ?? 0 };
}

const hints: Partial<Record<TaskScope, string>> = {
  running: "Tasks that directly own active runs, including blocked and closed tasks",
  "in work": "Ready tasks and drafts with participants or active runs",
  ready: "Ready for pickup · no participants",
  draft: "Drafts without participants",
};

export function TaskScopes({
  scope,
  counts,
  choose,
  legacy,
}: {
  scope: TaskScope;
  counts: Map<TaskScope, number>;
  legacy: boolean;
  choose: (next: TaskScope) => void;
}) {
  const label = (key: TaskScope) => (key === "running" && legacy ? "Focused & running" : labels[key]);
  return (
    <>
      <div className="task-scopes" role="group" aria-label="Show tasks">
        {scopes.map((key) => (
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
        {scopes.map((key) => (
          <option key={key} value={key}>
            {label(key)} ({counts.get(key)})
          </option>
        ))}
      </select>
    </>
  );
}
