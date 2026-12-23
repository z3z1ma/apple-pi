import type { HostState, TaskInfo } from "./api.ts";
import { useMemo } from "react";
import { Mark } from "./marks.tsx";
import type { TaskScope } from "./task-register-scopes.tsx";

export function TaskLayout({ board, change }: { board: boolean; change: (board: boolean) => void }) {
  return (
    <div className="task-layout" role="group" aria-label="Task layout">
      {([true, false] as const).map((cards) => {
        const name = cards ? "Board" : "List";
        return (
          <button
            key={name}
            aria-label={name}
            title={name}
            aria-pressed={board === cards}
            onClick={() => change(cards)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d={cards ? "M2 2.5h4.5v11H2zM9.5 2.5H14V10H9.5z" : "M2 3h12M2 8h12M2 13h12"} />
            </svg>
            <span>{name}</span>
          </button>
        );
      })}
    </div>
  );
}

const stages = {
  "in work": "M8 1.5a6.5 6.5 0 1 0 6.5 6.5M8 5v3l2 1M11.5 2.5l.1.1M13.5 4.5l.1.1",
  ready: "M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 1 1 0-13ZM5 8h6M8.5 5.5 11 8l-2.5 2.5",
  draft: "M2 14l.8-3.7L11 2a1.5 1.5 0 0 1 2 0l1 1a1.5 1.5 0 0 1 0 2L5.7 13.2ZM9.5 3.5l3 3",
  blocked: "M5 1.5h6L14.5 5v6L11 14.5H5L1.5 11V5ZM5.5 8h5",
};
type Stage = keyof typeof stages;
export function stageOf(name: TaskScope, board: boolean) {
  return board && name in stages ? (name as Stage) : undefined;
}
export function StageIcon({ stage }: { stage: Stage }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={stages[stage]} />
    </svg>
  );
}

// Focus is a current observation, not run ownership or evidence of time spent on the task.
export type CardFacts = {
  running: number;
  legacy: boolean;
  children: number;
  closed: number;
  parent: string | undefined;
};

function boardIndex(tasks: TaskInfo[], owned: HostState["taskRuns"], focused: Set<string>) {
  const counts = new Map(owned?.map((row) => [row.id, row.count]));
  const children = Map.groupBy(tasks, (task) => task.parent_id);
  const titles = new Map(tasks.map((task) => [task.id, task.title]));
  const cards = new Map<number, CardFacts>();
  for (const task of tasks) {
    if (task.status === "closed" && !counts.has(task.id)) continue;
    const family = children.get(task.id) ?? [];
    cards.set(task.id, {
      running: owned
        ? (counts.get(task.id) ?? 0)
        : task.participants.filter((p) => p.focused && focused.has(p.id)).length,
      legacy: !owned,
      children: family.length,
      closed: family.filter((t) => t.status === "closed").length,
      parent: task.parent_id === null ? undefined : titles.get(task.parent_id),
    });
  }
  return cards;
}

// An agent writing another entry should not rebuild every card or its menus.
export function useCardFacts(state: HostState, tasks: TaskInfo[]) {
  const running = useMemo(
    () =>
      state.taskRuns
        ? ""
        : state.trajectories
            .filter((t) => t.state === "running")
            .map((t) => t.id)
            .join(","),
    [state.trajectories, state.taskRuns],
  );
  return useMemo(
    () => boardIndex(tasks, state.taskRuns, new Set(running.split(","))),
    [tasks, state.taskRuns, running],
  );
}

const due = new Intl.DateTimeFormat([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export function CardHeading({ task, facts }: { task: TaskInfo; facts: CardFacts }) {
  return (
    <>
      <span className="card-key">
        <b>#{task.id}</b>
        {task.status === "draft" && (task.participants.length > 0 || facts.running > 0) && <b>Draft</b>}
        {facts.parent && (
          <span title={facts.parent}>
            in #{task.parent_id} {facts.parent}
          </span>
        )}
      </span>
      <span className="task-name">{task.title}</span>
      {task.blocked_reason && (
        <span className="card-reason" title={task.blocked_reason}>
          {task.blocked_reason}
        </span>
      )}
      {facts.children > 0 && (
        <span className="card-children">
          <span aria-hidden="true">
            <i style={{ width: `${(100 * facts.closed) / facts.children}%` }} />
          </span>
          {facts.closed}/{facts.children} subtasks closed
        </span>
      )}
      {task.deadline && (
        <time className="card-due" dateTime={task.deadline} title={task.deadline}>
          Due {due.format(new Date(task.deadline))}
        </time>
      )}
    </>
  );
}

function activityLabel(task: TaskInfo, facts: CardFacts) {
  if (facts.running)
    return facts.legacy
      ? `${facts.running} focused & running`
      : `${facts.running} active ${facts.running === 1 ? "run" : "runs"}`;
  return task.quiescent_since ? "Quiescent" : "Joined";
}
export function CardPeople({ task, state, facts }: { task: TaskInfo; state: HostState; facts: CardFacts }) {
  const people = task.participants;
  if (!people.length && !task.quiescent_since && !facts.running)
    return task.creator ? <span className="card-source">Created by {task.creator}</span> : null;
  const names = people.map((p) => `${p.name}${p.focused ? " · focused here" : ""}`).join("\n");
  return (
    <div className="card-people" title={names} data-running={facts.running > 0} data-legacy={facts.legacy}>
      {people.slice(0, 3).map((p) => (
        <span key={p.id} data-agent={p.name}>
          <Mark name={p.name} id={p.id} state={state} size="sm" />
        </span>
      ))}
      {people.length > 3 && <span>+{people.length - 3}</span>}
      {people.length > 0 && (
        <span className="card-names" aria-label={names}>
          {people.map((p) => p.name).join(", ")}
        </span>
      )}
      <span className="card-activity">{activityLabel(task, facts)}</span>
    </div>
  );
}

function adjacentLane(lane: Element, step: number) {
  const direction = step < 0 ? "previousElementSibling" : "nextElementSibling";
  let neighbor = lane[direction];
  while (neighbor?.matches(".task-lane") && !neighbor.querySelector(".task-line")) neighbor = neighbor[direction];
  return neighbor;
}

// Navigate across columns without changing the user's current scope or any task state.
export function crossLane(event: React.KeyboardEvent) {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!step) return;
  const target = event.target as HTMLElement;
  const lane = target.closest(".task-lane");
  if (!lane || !target.matches(".t")) return;
  const neighbor = adjacentLane(lane, step);
  const next = neighbor?.querySelectorAll<HTMLButtonElement>(".task-line > .t");
  if (!next?.length) return;
  event.preventDefault();
  const at = Array.from(lane.querySelectorAll(".task-line > .t")).indexOf(target);
  next[Math.min(at, next.length - 1)]?.focus();
}
