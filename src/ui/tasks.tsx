import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as KeyEvent, type ReactNode } from "react";
import { clock, instruments, operation, taskMessages, taskSummary, type HostState, type Instrument, type TaskInfo, type TaskMessage, type TaskSummary } from "./api.ts";
import type { Need } from "./attention.ts";
import { InstrumentView, Linked, openView, Path, taskHome, Workspace } from "./instruments.tsx";
import { Live } from "./facts.ts";
import { Kbd, KEYS, typing } from "./keys.tsx";
import { agentStyle, Mark, viewTitle } from "./marks.tsx";
import { go, paths, setParam } from "./route.ts";
import { When } from "./shell.tsx";
import "./tasks.css";

function audience(message: TaskMessage) {
  if (!message.audience.length) return "no one (task record)";
  const groups = Object.groupBy(message.audience, (a) => a.reason);
  return Object.entries(groups)
    .map(([reason, list]) => `${reason} ${list!.map((a) => `${a.name}${a.delivered ? "" : " (pending)"}`).join(", ")}`)
    .join(" · ");
}

function Messages({ messages, state }: { messages: TaskMessage[]; state?: HostState }) {
  return (
    <div className="task-messages">
      {messages.length === 0 && <p className="empty">No messages yet</p>}
      {messages.map((message) => {
        const printed = message.kind !== "message";
        return (
          <article key={message.id} id={`m${message.id}`} className="task-message" style={message.sender ? agentStyle(state, message.sender) : undefined}>
            <div className="mg">
              <b>m{message.id}</b>
              {clock(message.created_at)}
              {message.kind !== "message" && <span className="kind">{message.kind}</span>}
            </div>
            <div className="bd">
              <p className="author">
                {message.sender ? <Mark state={state} name={message.sender} size="xs" /> : message.kind === "message" && <span className="you-mark" aria-hidden="true" />}
                <b>{message.sender ?? (message.kind === "message" ? "you" : "host")}</b>
                <span>→ {audience(message)}</span>
                {message.responder && (
                  <span className={message.answered_by === null ? "request open" : "request"}>
                    request to {message.responder} · {message.answered_by === null ? "open" : `answered by m${message.answered_by}`}
                  </span>
                )}
                {message.answers !== null && <span>answers request m{message.answers}</span>}
              </p>
              {printed ? (
                <p className="host-note">{message.body}</p>
              ) : (
                <div className="said">
                  <Linked text={message.body} />
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function statusFact(summary: TaskSummary | undefined) {
  const s = summary?.status;
  if (!s) return null;
  return `${s.status === "closed" ? "closed" : `set ${s.status}`} by ${s.changed_by ?? "you"} at ${clock(s.created_at)}${s.outcome ? `: ${s.outcome}` : ""}`;
}

const STATUSES = ["draft", "ready", "closed"];

// One control sets the task's state. Closing asks for the outcome, filled with the obvious one.
function StatusControl({ task }: { task: TaskInfo }) {
  const live = useContext(Live);
  const [closing, setClosing] = useState(false);
  const [outcome, setOutcome] = useState("Closed by the human");
  const set = (status: string, outcome?: string) => operation("set_task_status", { task: task.id, status, outcome });
  if (closing)
    return (
      <form
        className="actions status-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await set("closed", outcome.trim())) setClosing(false);
        }}
      >
        <input name="outcome" aria-label="Outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} autoFocus />
        <button className="btn primary" disabled={!live || !outcome.trim()}>
          Close
        </button>
        <button type="button" className="link" onClick={() => setClosing(false)}>
          Keep {task.status}
        </button>
      </form>
    );
  return (
    <form className="actions status-form" onSubmit={(event) => event.preventDefault()}>
      <select name="status" aria-label="State" value={task.status} disabled={!live} onChange={(e) => (e.target.value === "closed" ? setClosing(true) : set(e.target.value))}>
        {STATUSES.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
    </form>
  );
}

// A task's id, directory and counts, one step away.
function TaskDetail({ task, messages, files }: { task: TaskInfo; messages: number; files?: number }) {
  const id = `task-${useId()}`;
  return (
    <>
      <button className="btn small view-info" popoverTarget={id} aria-label={`About task ${task.id}`} title="About this task">
        i
      </button>
      <div popover="auto" id={id} className="view-info-layer">
        <dl className="view-facts-host">
          <div>
            <dt className="label">task</dt> <dd>{task.id}</dd>
          </div>
          <div>
            <dt className="label">dir</dt>{" "}
            <dd>
              <Path value={task.dir} />
            </dd>
          </div>
          <div>
            <dt className="label">record</dt>{" "}
            <dd>
              {messages} messages · {files ?? "…"} files
            </dd>
          </div>
        </dl>
      </div>
    </>
  );
}

export function TaskView({ task, version: state, parentGoal, instrument }: { task: TaskInfo; version?: HostState; parentGoal?: string; instrument: string | null }) {
  const workspace = useContext(Workspace);
  const [list, setList] = useState<Instrument[] | null>(null);
  const [messages, setMessages] = useState<TaskMessage[]>([]);
  const [summary, setSummary] = useState<TaskSummary>();
  useEffect(() => {
    instruments(task.id).then(setList, () => {});
    taskMessages(task.id).then(setMessages, () => {});
    taskSummary(task.id).then(setSummary, () => {});
  }, [task.id, state]);
  const open = list?.find((i) => i.path === instrument);
  const here = { ...workspace, open: (ref: string) => (/^(file|entry|message):/.test(ref) ? setParam("panel", ref) : workspace.open(ref)) };

  const [name, ...rest] = task.goal.split("\n");
  const tabs = <Tabs list={list ?? []} current={open ? open.path : null} messages={messages.length} onOpen={(path) => setParam("instrument", path)} />;

  // Escape on the task's own page returns to the list of tasks, at this task; a view's page has its own way back.
  useEffect(() => {
    if (open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || typing(event.target) || document.querySelector("dialog[open], [popover]:popover-open")) return;
      go(listAt ?? `${paths.tasks}?at=${task.id}`);
      listAt = null;
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open, task.id]);

  // A view is a page of its own under the task's tabs.
  if (instrument !== null && !list) return null;
  if (open)
    return (
      <Workspace.Provider value={here}>
        <InstrumentView key={open.path} path={open.path} revision={open.revision} home={taskHome(task)} state={state} finished={task.status === "closed"} tabs={tabs} />
      </Workspace.Provider>
    );
  return (
    <Workspace.Provider value={here}>
      <section className="task-view">
        <header className="viewhead task-bar">
          <div className="titles">
            {(statusFact(summary) || parentGoal) && (
              <p className="fact-line">
                {statusFact(summary) && <span className="status-fact">{statusFact(summary)}</span>}
                {parentGoal && <span>part of {parentGoal.split("\n")[0]}</span>}
              </p>
            )}
            <h1>{name}</h1>
            {rest.join("\n").trim() && <p className="task-goal">{rest.join("\n").trim()}</p>}
            <dl className="task-facts">
              <div className="participants">
                <dt className="label">on it</dt>{" "}
                <dd>
                  {task.participants.length === 0 && <span className="nobody">nobody</span>}
                  {task.participants.map((p) => (
                    <span key={p.id} className="participant" style={agentStyle(state, p.name)}>
                      <Mark state={state} name={p.name} size="xs" />
                      <b>{p.name}</b>
                      {p.focused ? <span className="focus">focus</span> : null}
                    </span>
                  ))}
                </dd>
              </div>
            </dl>
          </div>
          <span className="task-controls">
            <StatusControl key={`${task.id}:${task.status}`} task={task} />
            <TaskDetail task={task} messages={messages.length} files={summary?.files} />
          </span>
        </header>
        {tabs}
        <Messages messages={messages} state={state} />
      </section>
    </Workspace.Provider>
  );
}

export { Messages };

// A line of items that shows those that fit its width and counts the rest; it is measured, as the bench is.
function useFit(count: number, dep: unknown = null) {
  const line = useRef<HTMLSpanElement & HTMLDivElement>(null);
  const [over, setOver] = useState(0);
  useLayoutEffect(() => {
    const element = line.current!;
    const measure = () => setOver([...element.querySelectorAll<HTMLElement>(":scope > [data-fit]")].filter((item) => item.offsetTop >= element.clientHeight).length);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [count, dep]);
  return [line, over] as const;
}

function Fits({ className, children }: { className: string; children: ReactNode[] }) {
  const [line, over] = useFit(children.length);
  return (
    <span className={`fits ${className}`}>
      <span className="fits-line" ref={line}>
        {children}
      </span>
      {over > 0 && <span className="count">+{over}</span>}
    </span>
  );
}

// The task's places on one line: its messages, then each view by name. What does not fit is behind one control, and the
// open view is always on the line, in the last place that fits.
function Tabs({ list, current, messages, onOpen }: { list: Instrument[]; current: string | null; messages: number; onOpen: (path: string | null) => void }) {
  const [line, over] = useFit(list.length, current);
  const id = `tabs-${useId()}`;
  const at = list.findIndex((view) => view.path === current);
  const fit = Math.max(1, list.length - over);
  const order = at >= fit ? [...list.slice(0, fit - 1), list[at], ...list.slice(fit - 1).filter((view) => view !== list[at])] : list;
  const tab = (view: Instrument) => (
    <button key={view.path} data-fit className="btn" role="tab" aria-current={view.path === current} onClick={() => onOpen(view.path)}>
      {viewTitle(view.path)}
    </button>
  );
  return (
    <div className="tabs instruments">
      <div className="tabs-line" role="tablist" ref={line}>
        <button className="btn" role="tab" aria-current={!current} onClick={() => onOpen(null)}>
          Messages <span className="count">{messages}</span>
        </button>
        {order.map(tab)}
      </div>
      {over > 0 && (
        <>
          <button className="btn tabs-more" popoverTarget={id} aria-label={`${over} more views`}>
            +{over}
          </button>
          <div popover="auto" id={id} className="tabs-rest" role="menu">
            {order.slice(list.length - over).map((view) => (
              <button key={view.path} role="menuitem" onClick={() => (document.getElementById(id)?.hidePopover(), onOpen(view.path))}>
                {viewTitle(view.path)}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// The list the human opened a task from, so Escape on the task returns to it.
let listAt: string | null = null;

function taskTree(tasks: TaskInfo[], parent: number | null = null, depth = 0): { task: TaskInfo; depth: number }[] {
  return tasks.filter((t) => t.parent_id === parent).flatMap((task) => [{ task, depth }, ...taskTree(tasks, task.id, depth + 1)]);
}

const GROUPS = [
  ["in work", (task: TaskInfo) => task.status !== "closed" && task.participants.length > 0],
  ["ready", (task: TaskInfo) => task.status === "ready" && !task.participants.length],
  ["draft", (task: TaskInfo) => task.status === "draft" && !task.participants.length],
] as const;

// When a task last moved: its creation, or the latest entry of an agent whose focus it is.
function movedAt(state: HostState, task: TaskInfo) {
  const entries = task.participants.filter((p) => p.focused).map((p) => state.trajectories.find((t) => t.name === p.name)?.last_entry_at ?? "");
  return [task.created_at, ...entries].sort().at(-1)!;
}

// Each task's views, read again when the task moves.
function useTaskViews(state: HostState, tasks: TaskInfo[]) {
  const [views, setViews] = useState(new Map<number, Instrument[]>());
  const read = useRef(new Map<number, string>());
  useEffect(() => {
    for (const task of tasks) {
      const moved = movedAt(state, task);
      if (read.current.get(task.id) === moved) continue;
      read.current.set(task.id, moved);
      instruments(task.id).then((list) => setViews((all) => new Map(all).set(task.id, list)), () => {});
    }
  });
  return views;
}

// Each word matches the start of a word of the task's name, of an agent on it, of one of its views, or of its state.
function matches(task: TaskInfo, group: string, views: Instrument[], words: string[]) {
  const parts = [task.goal.split("\n")[0], ...task.participants.map((p) => p.name), ...views.map((v) => viewTitle(v.path)), group, task.status].flatMap((part) => part.toLowerCase().split(/\W+/));
  return words.every((word) => parts.some((part) => part.startsWith(word)));
}

function TaskLine({ state, task, depth, views, waits, selected, onSelect }: { state: HostState; task: TaskInfo; depth: number; views: Instrument[]; waits: boolean; selected: boolean; onSelect: () => void }) {
  return (
    <div className="task-line" data-id={task.id} data-status={task.status} aria-current={selected} style={{ paddingLeft: `calc(6px + ${depth} * var(--s4))` }}>
      <button
        className="t"
        onFocus={onSelect}
        onClick={() => {
          onSelect();
          listAt = location.pathname + location.search;
          go(paths.task(task.id));
        }}
      >
        {task.goal.split("\n")[0]}
      </button>
      <Fits className="task-views">
        {views.map((view) => (
          <button key={view.path} data-fit className="view-link" onClick={() => (onSelect(), openView(task.id, view.path))}>
            {viewTitle(view.path)}
          </button>
        ))}
      </Fits>
      {waits ? <i className="need-dot" /> : <span />}
      <Fits className="on">
        {task.participants.map((p) => (
          <span key={p.name} data-fit data-agent={p.name}>
            <Mark state={state} name={p.name} size="xs" />
          </span>
        ))}
      </Fits>
      <When at={movedAt(state, task)} />
    </div>
  );
}

// Every task on one page: in work, ready and draft, each nested by parent, then the closed ones as one count that opens in
// place. One field filters them all. The selected task and the filter are in the address, so the list returns as it was.
export function TasksPage({ state, needs }: { state: HostState; needs: Need[] }) {
  const params = new URLSearchParams(location.search);
  const [filter, setFilter] = useState(params.get("q") ?? "");
  const [at, setAt] = useState(Number(params.get("at")) || null);
  const [closedOpen, setClosedOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const open = state.tasks.filter((task) => task.status !== "closed");
  const views = useTaskViews(state, closedOpen ? state.tasks : open);
  const viewsOf = (task: TaskInfo) => views.get(task.id) ?? [];
  const tree = taskTree(state.tasks);

  function remember(next: { q?: string; at?: number | null }) {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(next)) value ? url.searchParams.set(key, String(value)) : url.searchParams.delete(key);
    history.replaceState(null, "", url.pathname + url.search);
  }
  const select = (id: number) => (setAt(id), remember({ at: id }));
  const rows = () => [...list.current!.querySelectorAll<HTMLButtonElement>(".task-line > .t")];

  useEffect(() => {
    if (at) list.current?.querySelector<HTMLElement>(`.task-line[data-id="${at}"] > .t`)?.focus();
    list.current?.querySelector(`.task-line[data-id="${at}"]`)?.scrollIntoView({ block: "center" });
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "f" || event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || event.defaultPrevented) return;
      event.preventDefault();
      field.current?.focus();
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  function onKeyDown(event: KeyEvent) {
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key];
    if (!step || event.metaKey || event.ctrlKey || event.altKey || (typing(event.target) && event.key.length === 1)) return;
    event.preventDefault();
    const all = rows();
    const now = all.indexOf(document.activeElement as HTMLButtonElement);
    all[now < 0 ? (step > 0 ? 0 : all.length - 1) : Math.max(0, Math.min(all.length - 1, now + step))]?.focus();
  }

  const line = ({ task }: { task: TaskInfo }, group: { task: TaskInfo }[]) => {
    const depthOf = (t: TaskInfo): number => {
      const parent = group.find(({ task: p }) => p.id === t.parent_id)?.task;
      return parent ? depthOf(parent) + 1 : 0;
    };
    return <TaskLine key={task.id} state={state} task={task} depth={depthOf(task)} views={viewsOf(task)} waits={needs.some((need) => need.task === task.id)} selected={at === task.id} onSelect={() => select(task.id)} />;
  };
  const closed = tree.filter(({ task }) => task.status === "closed" && matches(task, "closed", viewsOf(task), words));
  const groups = GROUPS.map(([name, holds]) => [name, tree.filter(({ task }) => holds(task) && matches(task, name, viewsOf(task), words))] as const);
  const shown = groups.some(([, group]) => group.length) || closed.length;

  return (
    <section className="tasks-page" onKeyDown={onKeyDown}>
      <header className="viewhead">
        <div className="titles">
          <h1>Tasks</h1>
        </div>
        <label className="filter">
          <input
            ref={field}
            type="search"
            placeholder="Filter"
            aria-label="Filter tasks"
            value={filter}
            onChange={(event) => (setFilter(event.target.value), remember({ q: event.target.value }))}
            onKeyDown={(event) => {
              if (event.key === "Escape") (setFilter(""), remember({ q: "" }), event.currentTarget.blur());
              if (event.key === "Enter") rows()[0]?.click();
            }}
            autoComplete="off"
            spellCheck={false}
          />
          {!filter && <Kbd of={KEYS.tasks.filter} />}
        </label>
      </header>
      <div className="task-list" ref={list}>
        {!state.tasks.length && <p className="empty">No tasks yet</p>}
        {state.tasks.length > 0 && !shown && <p className="empty">No match</p>}
        {groups.map(
          ([name, group]) =>
            group.length > 0 && (
              <div key={name} className="task-group" data-group={name}>
                <h2 className="group-h">
                  {name} <span className="count">{group.length}</span>
                </h2>
                {group.map((row) => line(row, group))}
              </div>
            ),
        )}
        {closed.length > 0 && (
          <div className="ended">
            <button className="fold" aria-expanded={closedOpen} onClick={() => setClosedOpen(!closedOpen)}>
              <span className="chev" aria-hidden="true">
                {closedOpen ? "▾" : "▸"}
              </span>
              <span>{closed.length} closed</span>
            </button>
            {closedOpen && closed.map((row) => line(row, closed))}
          </div>
        )}
      </div>
    </section>
  );
}
