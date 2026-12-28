import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { HostState, Instrument, TaskInfo } from "./api.ts";
import { viewTitle } from "./marks.tsx";
import { typing } from "./keys.tsx";
import { GROUPS, taskLane } from "./task-lane.ts";
import { StageIcon, useCardFacts } from "./task-board.tsx";
import { go, paths } from "./route.ts";
import { admissionLabel, isQuiet, outcomeLabel } from "./task-register-facts.tsx";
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

// Retain the parent-first preorder within each archive family. A recently
// finished subtask should bring that family forward, not orphan the child.
export function recentFamilies(tree: TaskInfo[]) {
  const byTask = new Map<number, { latest: string; items: TaskInfo[] }>();
  const roots = [];
  for (const task of tree) {
    if (task.status !== "closed") continue;
    const at = task.status_changed_at ?? task.created_at;
    const parent = task.parent_id === null ? undefined : byTask.get(task.parent_id);
    const family = parent ?? { latest: at, items: [] as TaskInfo[] };
    if (!parent) roots.push(family);
    if (at > family.latest) family.latest = at;
    family.items.push(task);
    byTask.set(task.id, family);
  }
  return roots.sort((a, b) => b.latest.localeCompare(a.latest)).flatMap((f) => f.items);
}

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
  const target = document.activeElement;
  const at = all.indexOf((target?.closest(".task-line")?.querySelector(":scope > .t") ?? target) as HTMLButtonElement);
  const offset =
    at < 0 && Number.isFinite(step) ? (step > 0 ? 0 : -1) : Math.max(0, Math.min(all.length - 1, at + step));
  all.at(offset)?.focus();
}

// Each word matches the start of a word of the task's name, of an agent on it, of one of its views, or of its state.
export function matches(
  task: TaskInfo,
  group: string,
  views: Instrument[],
  words: string[],
  owners?: { name: string }[],
) {
  if (!words.length) return true;
  const parts = [
    task.title,
    ...(owners ?? []).map((owner) => owner.name),
    ...task.participants.map((p) => p.name),
    ...views.map((v) => viewTitle(v.path)),
    group,
    task.status,
    task.blocked_reason ?? "",
    admissionLabel(task),
    outcomeLabel(task),
    task.outcome ?? "",
    ...(isQuiet(task) && group !== "in work" ? ["quiescent quiet"] : []),
  ].flatMap((part) => part.toLowerCase().split(/[^\p{L}\p{N}_]+/u));
  return words.every((word) => {
    if (word.startsWith("#") || word.startsWith("task:")) return word === `#${task.id}` || word === `task:${task.id}`;
    return word === String(task.id) || parts.some((part) => part.startsWith(word));
  });
}

type SwitchProps = { state: HostState; current: TaskInfo };
export function TaskNavigator({ state, current }: SwitchProps) {
  const [open, show] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    function jump(event: globalThis.KeyboardEvent) {
      if (
        event.key !== "f" ||
        event.defaultPrevented ||
        event.metaKey ||
        event.altKey ||
        event.ctrlKey ||
        typing(event.target)
      )
        return;
      if (document.querySelector("dialog[open], [popover]:popover-open")) return;
      event.preventDefault();
      trigger.current?.focus();
      show(true);
    }
    addEventListener("keydown", jump);
    return () => removeEventListener("keydown", jump);
  }, []);
  return (
    <>
      <button
        className="task-switcher"
        type="button"
        ref={trigger}
        aria-label={`Switch task, current #${current.id}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="f"
        title="Switch task (f)"
        onClick={() => show(true)}
      >
        #{current.id}
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && <Chooser state={state} current={current} close={() => show(false)} />}
    </>
  );
}
function taskGroups(tasks: TaskInfo[], facts: ReturnType<typeof useCardFacts>, filter: string) {
  const words = taskWords(filter);
  const tree = taskTree(tasks);
  const groups = GROUPS.map((name) => ({
    name,
    items: tree.filter(
      (task) =>
        taskLane(task, !!facts.get(task.id)?.running) === name &&
        matches(task, name, [], words, facts.get(task.id)?.owners),
    ),
  }));
  const closed = recentFamilies(tree).filter((t) => matches(t, "closed", [], words, facts.get(t.id)?.owners));
  return { groups, closed };
}
function Chooser({ state, current, close }: SwitchProps & { close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [filter, search] = useState("");
  const [expanded, expand] = useState(current.status === "closed");
  const facts = useCardFacts(state, state.tasks);
  const { groups, closed } = useMemo(() => taskGroups(state.tasks, facts, filter), [state.tasks, facts, filter]);
  const matched = groups.reduce((n, g) => n + g.items.length, closed.length);
  const visible = expanded || !!filter.trim();
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    dialog.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
    return () => dialog.close();
  }, []);
  const rows = () => [...modal.current!.querySelectorAll<HTMLButtonElement>(".task-switch")];
  const first = groups.find((g) => g.items.length)?.items[0] ?? closed[0];
  const focus = filter.trim() ? first?.id : current.id;
  function row(task: TaskInfo) {
    return (
      <button
        className="task-switch"
        key={task.id}
        aria-current={current.id === task.id ? "page" : undefined}
        tabIndex={task.id === focus ? 0 : -1}
        onClick={() => {
          close();
          if (task.id !== current.id) go(paths.task(task.id));
        }}
      >
        <span>#{task.id}</span>
        <bdi>{task.title}</bdi>
        {task.id === current.id && <span>Current</span>}
      </button>
    );
  }
  function keys(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    if ((event.target as HTMLElement).closest(".task-switch")) moveTask(event, rows);
    if (!(event.target instanceof HTMLInputElement)) return;
    if (event.key === "Enter") rows()[0]?.click();
    if (["ArrowDown", "ArrowUp"].includes(event.key)) moveTask(event, rows);
    if (event.key === "Escape" && filter) {
      event.preventDefault();
      search("");
    }
  }
  return (
    <dialog
      ref={modal}
      className="task-chooser"
      aria-label="Switch task"
      onKeyDown={keys}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="task-choice-inner">
        <div className="task-choice-find">
          <svg aria-hidden="true" viewBox="0 0 20 20">
            <circle cx="8.5" cy="8.5" r="5.7" />
            <path d="m13 13 4.5 4.5" />
          </svg>
          <input
            type="text"
            autoComplete="off"
            spellCheck={false}
            aria-label="Filter tasks"
            placeholder="Task, agent or ID"
            value={filter}
            onChange={(e) => {
              search(e.target.value);
              modal.current?.querySelector(".task-choices")?.scrollTo(0, 0);
            }}
          />
          <button aria-label="Close task switcher" onClick={close}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5 15 15M15 5 5 15" />
            </svg>
          </button>
        </div>
        <div className="task-choices">
          {groups.map(
            (g) =>
              g.items.length > 0 && (
                <section key={g.name} data-stage={g.name}>
                  <h2>
                    <StageIcon stage={g.name} />
                    {g.name}
                    <span>{g.items.length}</span>
                  </h2>
                  {g.items.map(row)}
                </section>
              ),
          )}
          {closed.length > 0 && (
            <section>
              {visible ? (
                <h2>
                  Closed<span>{closed.length}</span>
                </h2>
              ) : (
                <button className="task-closed-toggle" aria-expanded={false} onClick={() => expand(true)}>
                  Closed<span>{closed.length}</span>
                  <span aria-hidden="true" className="disclosure-chevron" />
                </button>
              )}
              {visible && closed.map(row)}
            </section>
          )}
          {!matched && (
            <p className="empty" role="status">
              No matching tasks
            </p>
          )}
        </div>
        <footer>
          <span>↑ ↓ Navigate</span>
          <span>Enter to open</span>
          <TaskEditor />
        </footer>
      </div>
    </dialog>
  );
}
