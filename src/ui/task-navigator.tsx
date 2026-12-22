import { createPortal } from "react-dom";
import { useCompactRail } from "./layout.tsx";
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { HostState, Instrument, TaskInfo } from "./api.ts";
import { viewTitle } from "./marks.tsx";
import { RegisterFilter } from "./register-filter.tsx";
import { go, paths } from "./route.ts";
import { TaskEditor } from "./task-editor.tsx";

export function taskTree(tasks: TaskInfo[]): TaskInfo[] {
  const children = new Map<number | null, TaskInfo[]>();
  for (const task of tasks) {
    const siblings = children.get(task.parent_id);
    if (siblings) siblings.push(task);
    else children.set(task.parent_id, [task]);
  }
  const ordered: TaskInfo[] = [];
  const walk = (parent: number | null) => {
    for (const task of children.get(parent) ?? []) {
      ordered.push(task);
      walk(task.id);
    }
  };
  walk(null);
  return ordered;
}

export const GROUPS = [
  ["in work", (task: TaskInfo) => (task.status === "draft" || task.status === "ready") && task.participants.length > 0],
  ["ready", (task: TaskInfo) => task.status === "ready" && !task.participants.length],
  ["blocked", (task: TaskInfo) => task.status === "blocked"],
  ["draft", (task: TaskInfo) => task.status === "draft" && !task.participants.length],
] as const;

// Keep task references intact while accepting pasted punctuation in ordinary titles.
export function taskWords(filter: string) {
  const terms = filter
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .flatMap((word) => (word.startsWith("#") || word.startsWith("task:") ? [word] : word.split(/[^\p{L}\p{N}_]+/u)))
    .filter(Boolean);
  return terms.length || !filter.trim() ? terms : [filter.trim()];
}

export function moveTask(event: KeyboardEvent, rows: () => HTMLButtonElement[]) {
  const step = { ArrowUp: -1, ArrowDown: 1, j: 1, k: -1, Home: -Infinity, End: Infinity }[event.key];
  if (!step) return;
  event.preventDefault();
  const all = rows();
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  const offset =
    at < 0 && Number.isFinite(step) ? (step > 0 ? 0 : -1) : Math.max(0, Math.min(all.length - 1, at + step));
  all.at(offset)?.focus();
}

// Each word matches the start of a word of the task's name, of an agent on it, of one of its views, or of its state.
export function matches(task: TaskInfo, group: string, views: Instrument[], words: string[]) {
  if (!words.length) return true;
  const parts = [
    task.title,
    ...task.participants.map((p) => p.name),
    ...views.map((v) => viewTitle(v.path)),
    group,
    task.status,
    task.blocked_reason ?? "",
    ...(task.quiescent_since ? ["quiescent"] : []),
  ].flatMap((part) => part.toLowerCase().split(/[^\p{L}\p{N}_]+/u));
  return words.every((word) => {
    if (word.startsWith("#") || word.startsWith("task:")) return word === `#${task.id}` || word === `task:${task.id}`;
    return word === String(task.id) || parts.some((part) => part.startsWith(word));
  });
}

function useTaskSlot() {
  const compact = useCompactRail();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setTarget(compact ? null : document.getElementById("task-navigation"));
  }, [compact]);
  return target;
}

// A switcher over the current snapshot only. Opening a task must not read the view directories of every other task.
export function TaskNavigator({
  tasks,
  runs,
  current,
  back,
}: {
  tasks: TaskInfo[];
  runs: HostState["taskRuns"];
  current: TaskInfo;
  back: () => void;
}) {
  const target = useTaskSlot();
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const words = taskWords(filter);
  const tree = useMemo(() => taskTree(tasks), [tasks]);
  const active = new Set(runs?.map((row) => row.id));
  const groups = GROUPS.map(
    ([name, holds]) =>
      [
        name,
        tree.filter((task) => {
          const working = active.has(task.id) && (task.status === "ready" || task.status === "draft");
          return (working ? name === "in work" : holds(task)) && matches(task, name, [], words);
        }),
      ] as const,
  );
  const closed = tree.filter((task) => task.status === "closed" && matches(task, "closed", [], words));
  const includeClosed = current.status === "closed" || !!words.length;
  const showClosed = expanded || includeClosed;
  useLayoutEffect(() => {
    if (!filter) list.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [current.id, current.status, filter, target]);
  const rows = () => [...list.current!.querySelectorAll<HTMLButtonElement>(".task-switch")];
  const firstMatch = [...groups.map(([, group]) => group[0]), closed[0]].find(Boolean);
  const row = (task: TaskInfo) => (
    <button
      className="task-switch"
      key={task.id}
      aria-current={current.id === task.id ? "page" : undefined}
      tabIndex={(words.length ? firstMatch?.id : current.id) === task.id ? 0 : -1}
      title={`${task.title} · #${task.id}`}
      onClick={() => go(paths.task(task.id))}
    >
      <span>{task.title}</span>
      <span className="count">#{task.id}</span>
    </button>
  );
  if (!target) return null;
  return createPortal(
    <nav className="task-navigator" aria-label="Browse tasks">
      <div className="task-nav-head">
        <button onClick={back}>Tasks</button>
        <TaskEditor compact />
      </div>
      <RegisterFilter
        place="tasks"
        placeholder="Name, agent or ID…"
        value={filter}
        update={(value) => {
          setFilter(value);
          list.current?.scrollTo(0, 0);
        }}
        openFirst={() => rows()[0]?.click()}
        focusResult={(index) => rows().at(index)?.focus()}
      />
      <div
        className="task-nav-list"
        ref={list}
        onKeyDown={(event) => {
          if (event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
          if ((event.target as HTMLElement).closest(".task-switch")) moveTask(event, rows);
        }}
      >
        {groups.map(
          ([name, group]) =>
            group.length > 0 && (
              <section key={name}>
                <h2>
                  {name} <span className="count">{group.length}</span>
                </h2>
                {group.map(row)}
              </section>
            ),
        )}
        {closed.length > 0 && (
          <section>
            {includeClosed ? (
              <h2>
                Closed <span className="count">{closed.length}</span>
              </h2>
            ) : (
              <button className="task-nav-closed" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                Closed <span className="count">{closed.length}</span>
                <span aria-hidden="true" className="disclosure-chevron" />
              </button>
            )}
            {showClosed && closed.map(row)}
          </section>
        )}
        {!closed.length && groups.every(([, group]) => !group.length) && (
          <p className="empty" role="status">
            No matching tasks
          </p>
        )}
      </div>
    </nav>,
    target,
  );
}
