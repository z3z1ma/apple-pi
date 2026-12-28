import type { HostState, TaskInfo } from "./api.ts";
import { useContext, useMemo } from "react";
import { activity, indexOf, Live, useMarkRoster } from "./facts.ts";
import { ExecutionNote, outcomeLabel } from "./task-register-facts.tsx";
import { Mark } from "./marks.tsx";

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
  closed: "M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 1 1 0-13ZM5 8l2 2 4-4",
  blocked: "M5 1.5h6L14.5 5v6L11 14.5H5L1.5 11V5ZM5.5 8h5",
};
type Stage = keyof typeof stages;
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
  owners: Agent[];
  legacy: boolean;
  children: number;
  closed: number;
  parent: string | undefined;
};

function boardIndex(tasks: TaskInfo[], owned: HostState["taskRuns"], focused: Set<string>, roster: HostState) {
  const runs = new Map(owned?.map((row) => [row.id, row]));
  const children = Map.groupBy(tasks, (task) => task.parent_id);
  const titles = new Map(tasks.map((task) => [task.id, task.title]));
  const cards = new Map<number, CardFacts>();
  for (const task of tasks) {
    const work = runs.get(task.id);
    const family = children.get(task.id) ?? [];
    cards.set(task.id, {
      running: owned ? (work?.count ?? 0) : task.participants.filter((p) => p.focused && focused.has(p.id)).length,
      owners: work?.owners
        ? [...new Set(work.owners)].map((id) => ({ id, name: indexOf(roster).byId.get(id)?.name ?? id }))
        : [],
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
  const roster = useMarkRoster(state);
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
    () => boardIndex(tasks, state.taskRuns, new Set(running.split(",")), roster),
    [tasks, state.taskRuns, running, roster],
  );
}

const due = new Intl.DateTimeFormat([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export function CardHeading({ task, facts }: { task: TaskInfo; facts: CardFacts }) {
  return (
    <>
      <span className="card-key">
        <b>#{task.id}</b>
        {outcomeLabel(task) && <b data-outcome={task.outcome}>{outcomeLabel(task)}</b>}
        {task.status === "draft" && facts.running > 0 && <b>Draft</b>}
      </span>
      {facts.parent && (
        <span className="card-parent" title={facts.parent}>
          #{task.parent_id} · {facts.parent}
        </span>
      )}
      <span className="task-name">{task.title}</span>
      <span className="card-note">
        <ExecutionNote task={task} running={facts.running} />
      </span>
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
          {facts.closed}/{facts.children} {facts.children === 1 ? "subtask" : "subtasks"} closed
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

// Only a recorded run can attach live activity to this task. A participant
// working elsewhere gets their identity here but never that other run's ring.
type Agent = { id: string; name: string };
function CardAgent({ state, person, running }: { state: HostState; person: Agent; running: boolean }) {
  const live = useContext(Live);
  const active = running && live;
  const agent = active ? indexOf(state).byId.get(person.id) : null;
  const work = agent?.state === "running" ? activity(state, agent, Date.now()) : null;
  const label = !running ? "joined" : !live ? "last active" : (work?.word ?? "active run");
  return (
    <span className="card-agent" data-running={active}>
      <Mark state={state} id={person.id} name={person.name} ring={work ? work.ring : null} size="sm" />
      <bdi>{person.name}</bdi>
      <span>{label}</span>
    </span>
  );
}
function runCount(facts: CardFacts) {
  return `${facts.running} ${facts.legacy ? "focused & running" : facts.running === 1 ? "active run" : "active runs"}`;
}
export function CardPeople({ task, state, facts }: { task: TaskInfo; state: HostState; facts: CardFacts }) {
  const people = new Map([...facts.owners, ...task.participants].map((p) => [p.id, p]));
  if (!people.size && !facts.running)
    return task.creator && task.status !== "closed" ? (
      <span className="card-source">Created by {task.creator}</span>
    ) : null;
  const limit = 3;
  return (
    <div className="card-people">
      {Array.from(people.values())
        .slice(0, limit)
        .map((person, index) => (
          <CardAgent key={person.id} state={state} person={person} running={index < facts.owners.length} />
        ))}
      {people.size > limit && <span>+{people.size - limit} more</span>}
      {facts.running > 0 && facts.running !== Math.min(limit, facts.owners.length) && (
        <span className="ledger-runs">{runCount(facts)}</span>
      )}
    </div>
  );
}

// A filtered lane can span several columns. Follow the displayed rows, not
// a lane index that jumps sideways on Down or skips short cards on Right.
function arrowScore(key: string, from: DOMRect, to: DOMRect) {
  const x = to.left - from.left,
    y = to.top - from.top;
  if (key === "ArrowDown" || key === "ArrowUp") {
    const distance = key === "ArrowDown" ? y : -y;
    return Math.abs(x) < 1 && distance > 1 ? distance : Infinity;
  }
  const distance = key === "ArrowRight" ? x : -x;
  return distance > 1 && from.top < to.bottom && to.top < from.bottom ? distance + Math.abs(y) : Infinity;
}
export function crossLane(event: React.KeyboardEvent) {
  const target = event.target as HTMLElement;
  if (!event.key.startsWith("Arrow") || !target.matches(".task-card > .t")) return;
  const from = target.parentElement!.getBoundingClientRect();
  let nearest: Element | undefined;
  let score = Infinity;
  for (const card of target.closest(".task-list")!.querySelectorAll(".task-card")) {
    const d = arrowScore(event.key, from, card.getBoundingClientRect());
    if (d < score) {
      nearest = card;
      score = d;
    }
  }
  if (!nearest) return;
  event.preventDefault();
  nearest.querySelector<HTMLElement>(":scope > .t")?.focus();
}
