// The left rail: what waits for the human, the agents as a tree by origin, tasks with their views, and the machine's
// commands and terminals. Order is creation order, each agent under the one that forked or started it; nothing
// re-sorts on activity. A subtree whose agents are all quiet folds to one line that counts them; done agents leave
// the tree for the list at the foot.
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import * as api from "./api.ts";
import type { HostState, Instrument, TaskInfo, TrajectoryInfo } from "./api.ts";
import { markDone, markSeen, notDone, togglePin, useNotifyPermission, usePins, useRecords, useTiers, type Need, type Tiers } from "./attention.ts";
import { activity, dollars, elapsed, Live, needOf, originOf, topOf, useNow } from "./facts.ts";
import { startAgent } from "./composer.tsx";
import { openView, viewName, ViewName } from "./instruments.tsx";
import { Kbd, KEYS, KeyHint, typing } from "./keys.tsx";
import { HumanMark, Mark, PinGlyph } from "./marks.tsx";
import { When } from "./shell.tsx";
import { go, paths, useRoute, type Place } from "./route.ts";
import { openTerminal, terminalFacts } from "./terminal.tsx";
import "./rail.css";

// Each agent followed by the agents it forked or started, in creation order.
export function roster(all: TrajectoryInfo[], parent: string | null = null, depth = 0): { t: TrajectoryInfo; depth: number }[] {
  return all.filter((t) => originOf(t) === parent).flatMap((t) => [{ t, depth }, ...roster(all, t.name, depth + 1)]);
}

export const teamPath = (name: string) => `/?team=${encodeURIComponent(name)}`;

function taskTree(tasks: TaskInfo[], parent: number | null = null, depth = 0): { task: TaskInfo; depth: number }[] {
  return tasks.filter((t) => t.parent_id === parent).flatMap((task) => [{ task, depth }, ...taskTree(tasks, task.id, depth + 1)]);
}


export function Pin({ name, pinned }: { name: string; pinned: boolean }) {
  return (
    <button className="pin" aria-pressed={pinned} aria-label={`${pinned ? "Unpin" : "Pin"} ${name}`} aria-keyshortcuts="p" title={`${pinned ? "Unpin" : "Pin"} · p`} onClick={() => togglePin(name)}>
      <PinGlyph on={pinned} />
    </button>
  );
}

// An unread count: quiet text, never a block.
export const Unread = ({ count }: { count: number }) => (count > 0 ? <span className="unread">{count} new</span> : null);

export function NeedsYou({ state, needs }: { state: HostState; needs: Need[] }) {
  if (!needs.length) return null;
  return (
    <section className="needs" aria-label="Needs you">
      <h2 className="label sec-h">
        Needs you <span className="count">{needs.length}</span>
      </h2>
      {needs.map((need, i) => (
        <button key={need.key} className="need" data-kind={need.kind} onClick={need.act}>
          {need.who ? <Mark state={state} name={need.who} size="xs" needs /> : <i className="need-dot" />}
          <span className="who">{need.who ?? ("choice" in need ? viewName(need.choice.path) : "")}</span>
          <span className="kind">{need.kind.toLowerCase()}</span>
          <When at={need.at} />
          {i === 0 && <Kbd of={KEYS.anywhere.needs} />}
        </button>
      ))}
    </section>
  );
}

const FOLDS = "apple-pi-folds";

// The subtrees the human opened or closed, by agent id; the rest follow their default.
function useFolds() {
  const [folds, setFolds] = useState<Record<string, boolean>>(() => JSON.parse(localStorage.getItem(FOLDS) ?? "{}"));
  function setOpen(id: string, open: boolean) {
    const next = { ...JSON.parse(localStorage.getItem(FOLDS) ?? "{}"), [id]: open };
    localStorage.setItem(FOLDS, JSON.stringify(next));
    setFolds(next);
  }
  return [folds, setOpen] as const;
}

function AgentRow({ state, t, depth, fresh, current, pinned, under }: { state: HostState; t: TrajectoryInfo; depth: number; fresh: number; current: boolean; pinned: boolean; under?: string }) {
  const now = useNow();
  const doing = activity(state, t, now);
  const menu = `more-${t.id}`;
  return (
    <div className="agent-row" style={{ marginLeft: depth * 16 }} data-depth={depth} data-pinned={pinned}>
      <button
        className="row trajectory"
        data-walk={t.name}
        data-name={t.name}
        data-agent={t.name}
        data-state={t.state}
        data-depth={depth}
        data-fresh={fresh > 0}
        data-waiting={doing.ring === "waiting" && t.state === "running"}
        data-interrupted={t.interrupted}
        data-pending={t.pending}
        data-fork={Boolean(t.parent)}
        aria-current={current}
        onClick={() => go(paths.trajectory(t.name))}
      >
        <Mark state={state} name={t.name} size={depth ? "sm" : "md"} ring={doing.ring} needs={doing.needs} />
        <span className="who">
          <span className="nm">
            {t.name}
            {pinned && <PinGlyph on />}
            {t.parent && (
              <span className="from">
                ⑂ {under ? `${t.parent} ` : ""}#{t.parent_seq}
              </span>
            )}
            {under && !t.parent && <span className="from">under {under}</span>}
            {t.purpose && <span className="purpose">{t.purpose}</span>}
          </span>
          <span className={`doing${doing.needs && t.state !== "running" ? " attn-fact" : doing.failed ? " fail-fact" : ""}`}>
            {doing.words}
            {t.pending > 0 && ` · ${t.pending} queued`}
          </span>
        </span>
        <span className="side">
          <span className="cost">{dollars(t.cost)}</span>
          <Unread count={fresh} />
        </span>
      </button>
      <button className="row-more" popoverTarget={menu} aria-label={`More for ${t.name}`}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
        </svg>
      </button>
      <div popover="auto" id={menu} className="row-menu" role="menu">
        <button role="menuitem" onClick={() => (togglePin(t.name), document.getElementById(menu)?.hidePopover())}>
          {pinned ? "Unpin" : "Pin"} <Kbd of={KEYS.floor.pin} />
        </button>
        <button role="menuitem" onClick={() => markDone(state, t.name)}>
          Done <Kbd of={KEYS.floor.done} />
        </button>
      </div>
    </div>
  );
}

// What a subtree holds, counted: how many work, how many are quiet, a saffron mark when any asks, and its spend.
function RollUp({ state, t, below, tiers, open, depth, onToggle }: { state: HostState; t: TrajectoryInfo; below: TrajectoryInfo[]; tiers: Tiers; open: boolean; depth: number; onToggle: () => void }) {
  const working = below.filter((x) => x.state === "running").length;
  const quiet = below.filter((x) => tiers.quiet.has(x.name)).length;
  const asks = below.filter((x) => activity(state, x, 0).needs).length;
  const spend = [t, ...below].reduce((sum, x) => sum + x.cost, 0);
  return (
    <div className="rollup" style={{ marginLeft: depth * 16 }} data-name={t.name}>
      <button className="fold" aria-expanded={open} aria-label={`${open ? "Fold" : "Open"} the agents under ${t.name}: ${working} working, ${quiet} quiet${asks ? `, ${asks} ${asks === 1 ? "asks" : "ask"} you` : ""}`} onClick={onToggle}>
        <span className="chev" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <span>{working} working</span>
        <span>{quiet} quiet</span>
        {asks > 0 && (
          <span className="rollup-asks attn-fact">
            <i className="need-dot" />
            {asks}
          </span>
        )}
        <span className="spend">{dollars(spend)}</span>
      </button>
      {depth === 0 && (
        <button className="link team" onClick={() => go(teamPath(t.name))}>
          team
        </button>
      )}
    </div>
  );
}

// The quiet agents of an open subtree, on one wrapping line of marks and names.
function QuietLine({ state, agents, depth }: { state: HostState; agents: TrajectoryInfo[]; depth: number }) {
  return (
    <p className="quiet-line" style={{ marginLeft: depth * 16 }}>
      {agents.map((t) => (
        <button key={t.name} className="chip" data-walk={t.name} data-name={t.name} data-agent={t.name} onClick={() => go(paths.trajectory(t.name))}>
          <Mark state={state} name={t.name} size="xs" />
          {t.parent && <span className="from">⑂</span>}
          {t.name}
        </button>
      ))}
    </p>
  );
}

const STATES: Record<string, (state: HostState, tiers: Tiers, t: TrajectoryInfo) => boolean> = {
  working: (_, __, t) => t.state === "running",
  active: (_, tiers, t) => !tiers.quiet.has(t.name),
  asks: (state, _, t) => activity(state, t, 0).needs,
  failed: (state, _, t) => activity(state, t, 0).failed,
  interrupted: (_, __, t) => t.interrupted,
  settled: (state, _, t) => activity(state, t, 0).word === "settled",
  quiet: (_, tiers, t) => tiers.quiet.has(t.name),
  done: (_, tiers, t) => tiers.done.has(t.name),
};

// Each word matches the start of a name or of a word of the purpose, or a state once only one state word starts with it.
function matches(state: HostState, tiers: Tiers, t: TrajectoryInfo, words: string[]) {
  return words.every((word) => {
    const states = Object.keys(STATES).filter((s) => s.startsWith(word));
    const named = [t.name, ...(t.purpose ?? "").split(/\W+/)].some((part) => part.toLowerCase().startsWith(word));
    return named || (states.length === 1 && STATES[states[0]](state, tiers, t));
  });
}

// The agents that have something new, in the floor's order of need.
export function unreadOf(state: HostState, tiers: Tiers) {
  const order = roster(state.trajectories).map(({ t }) => t);
  return order.filter((t) => (tiers.unseen.get(t.name) ?? 0) > 0 && !tiers.done.has(t.name)).sort((a, b) => needOf(state, a) - needOf(state, b) || order.indexOf(a) - order.indexOf(b));
}

function Agents({ state, place, tiers }: { state: HostState; place: Place; tiers: Tiers }) {
  const [folds, setOpen] = useFolds();
  const pins = usePins();
  const [filter, setFilter] = useState("");
  const [asked, setAsked] = useState(false);
  const [long, setLong] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const all = state.trajectories;
  const shown = all.filter((t) => !tiers.done.has(t.name));
  const current = place.view === "trajectory" ? all.find((t) => t.name === place.name) : undefined;
  const kids = (name: string) => shown.filter((t) => originOf(t) === name);
  const below = (name: string): TrajectoryInfo[] => kids(name).flatMap((k) => [k, ...below(k.name)]);
  const active = (t: TrajectoryInfo) => !tiers.quiet.has(t.name) || pins.has(t.name);
  const above = new Set<string>();
  for (let up = current && originOf(current); up; up = originOf(all.find((t) => t.name === up)!)) above.add(up);
  const isOpen = (t: TrajectoryInfo) => above.has(t.name) || (folds[t.id] ?? below(t.name).some(active));
  const asRow = (t: TrajectoryInfo) => active(t) || t === current || above.has(t.name) || below(t.name).some(active);
  const fresh = (t: TrajectoryInfo) => tiers.unseen.get(t.name) ?? 0;

  function node(t: TrajectoryInfo, depth: number): ReactNode[] {
    const sub = below(t.name);
    const out: ReactNode[] = [<AgentRow key={t.name} state={state} t={t} depth={depth} fresh={fresh(t)} current={t === current} pinned={pins.has(t.name)} />];
    if (!sub.length) return out;
    const open = isOpen(t);
    out.push(<RollUp key={`${t.name} rollup`} state={state} t={t} below={sub} tiers={tiers} open={open} depth={depth} onToggle={() => setOpen(t.id, !open)} />);
    if (!open) return out;
    const direct = kids(t.name);
    out.push(...direct.filter(asRow).flatMap((k) => node(k, depth + 1)));
    const chips = direct.filter((k) => !asRow(k)).flatMap((k) => [k, ...below(k.name)]);
    if (chips.length) out.push(<QuietLine key={`${t.name} quiet`} state={state} agents={chips} depth={depth + 1} />);
    return out;
  }

  // The switching keys walk the agents as they are shown; the fold keys fold or open the current agent's subtree.
  // Pin and done act on the agent in focus, else the one whose record is open.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (typing(event.target) || event.defaultPrevented) return;
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
      const named = () => (event.target as HTMLElement).closest?.<HTMLElement>("[data-agent]")?.dataset.agent ?? current?.name;
      if (event.altKey && (event.code === "ArrowUp" || event.code === "ArrowDown")) {
        event.preventDefault();
        const names = [...document.querySelectorAll<HTMLElement>(".rail [data-walk]")].map((e) => e.dataset.walk!);
        const at = names.indexOf(current?.name ?? "");
        const next = names[(at + (event.code === "ArrowUp" ? -1 : 1) + names.length) % names.length];
        if (next) go(paths.trajectory(next));
      } else if (event.altKey && (event.code === "ArrowLeft" || event.code === "ArrowRight") && current) {
        event.preventDefault();
        const parent = originOf(current);
        const hasKids = below(current.name).length > 0;
        if (event.code === "ArrowRight" && hasKids) setOpen(current.id, true);
        else if (event.code === "ArrowLeft" && hasKids && isOpen(current)) setOpen(current.id, false);
        else if (event.code === "ArrowLeft" && parent) go(paths.trajectory(parent));
      } else if (event.key === "f" && plain) {
        event.preventDefault();
        setAsked(true);
        requestAnimationFrame(() => field.current?.focus());
      } else if (event.key === "p" && plain && named()) {
        event.preventDefault();
        togglePin(named()!);
      } else if (event.key === "d" && plain && named()) {
        event.preventDefault();
        markDone(state, named()!);
      } else if (event.key === "u" && plain) {
        const next = unreadOf(state, tiers).find((t) => t !== current);
        if (!next) return;
        event.preventDefault();
        if (next.last_seq !== null) markSeen(next.id, next.last_seq);
        go(paths.trajectory(next.name));
      }
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  // The filter is drawn only when the list is longer than the rail shows; f always brings it.
  useLayoutEffect(() => {
    const scroller = list.current?.closest(".rail-scroll");
    if (!scroller) return;
    const measure = () => setLong(list.current!.offsetHeight > scroller.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(list.current!);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? roster(all).filter(({ t }) => matches(state, tiers, t, words)) : [];
  return (
    <>
      <label className="filter" hidden={!long && !asked && !filter}>
        <input
          ref={field}
          type="search"
          placeholder="Filter"
          aria-label="Filter agents"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          onBlur={() => setAsked(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") (setFilter(""), setAsked(false), event.currentTarget.blur());
            if (event.key === "Enter" && found[0]) go(paths.trajectory(found[0].t.name));
          }}
          autoComplete="off"
          spellCheck={false}
        />
        {!filter && <Kbd of={KEYS.rail.filter} />}
      </label>
      <div className="agents" ref={list}>
        {words.length > 0
          ? found.map(({ t }) => <AgentRow key={t.name} state={state} t={t} depth={0} fresh={fresh(t)} current={t === current} pinned={pins.has(t.name)} under={topOf(all, t)?.name} />)
          : shown.filter((t) => !shown.some((up) => up.name === originOf(t))).flatMap((t) => node(t, 0))}
        {words.length > 0 && found.length === 0 && <p className="empty">No match</p>}
      </div>
    </>
  );
}

// The agents the human is done with, counted at the foot of the rail; the count opens them.
function DoneList({ state, tiers }: { state: HostState; tiers: Tiers }) {
  const done = roster(state.trajectories).filter(({ t }) => tiers.done.has(t.name));
  if (!done.length) return null;
  return (
    <>
      <button className="done-open" popoverTarget="done-list">
        done <span className="count">{done.length}</span>
      </button>
      <div popover="auto" id="done-list" className="done-list">
        {done.map(({ t }) => (
          <div key={t.name} className="done-item">
            <button className="chip" data-agent={t.name} onClick={() => go(paths.trajectory(t.name))}>
              <Mark state={state} name={t.name} size="xs" />
              {t.name}
            </button>
            {t.last_entry_at && <When at={t.last_entry_at} />}
            <button className="link" onClick={() => notDone(t.name)}>
              Not done
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

// A task's views, each a row by its name.
function TaskViews({ task, state, depth }: { task: TaskInfo; state: HostState; depth: number }) {
  const { place, instrument } = useRoute();
  const [list, setList] = useState<Instrument[]>([]);
  useEffect(() => {
    api.instruments(task.id).then(setList, () => {});
  }, [task.id, state]);
  return list.map((view) => (
    <button
      key={view.path}
      className="row view"
      data-path={view.path}
      style={{ marginLeft: (depth + 1) * 16 }}
      aria-current={place.view === "task" && place.id === task.id && instrument === view.path}
      onClick={() => openView(task.id, view.path)}
    >
      <ViewName path={view.path} task={task} />
    </button>
  ));
}

function NotifyControl() {
  const { supported, permission, ask } = useNotifyPermission();
  if (!supported || permission !== "default") return null;
  return (
    <button className="notify-ask" onClick={ask}>
      Notify me
    </button>
  );
}

// A task row: the first line of its goal, who is on it, a saffron mark while something on it waits for the human,
// and its views under it.
function TaskRow({ state, task, depth, place, waits }: { state: HostState; task: TaskInfo; depth: number; place: Place; waits: boolean }) {
  return (
    <>
      <button className="row task" data-id={task.id} data-status={task.status} style={{ marginLeft: depth * 16 }} aria-current={place.view === "task" && place.id === task.id} onClick={() => go(paths.task(task.id))}>
        <span className="t">{task.goal.split("\n")[0]}</span>
        {waits && <i className="need-dot" />}
        <span className="on">
          {task.participants.map((p) => (
            <Mark key={p.name} state={state} name={p.name} size="xs" />
          ))}
        </span>
      </button>
      <TaskViews task={task} state={state} depth={depth} />
    </>
  );
}

const TASK_GROUPS = [
  ["in work", (task: TaskInfo) => task.status !== "closed" && task.participants.length > 0],
  ["ready", (task: TaskInfo) => task.status === "ready" && !task.participants.length],
  ["draft", (task: TaskInfo) => task.status === "draft" && !task.participants.length],
  ["closed", (task: TaskInfo) => task.status === "closed"],
] as const;

// Tasks by state, each nested under its parent where the parent is in the same group; closed tasks are one count.
function Tasks({ state, place, needs }: { state: HostState; place: Place; needs: Need[] }) {
  const [closedOpen, setClosedOpen] = useState(false);
  const tree = taskTree(state.tasks);
  return (
    <section className="tasks">
      <h2 className="label sec-h">
        Tasks <span className="count">{state.tasks.filter((task) => task.status !== "closed").length}</span>
      </h2>
      {TASK_GROUPS.map(([name, holds]) => {
        const group = tree.filter(({ task }) => holds(task));
        if (!group.length) return null;
        const depthOf = (task: TaskInfo): number => {
          const parent = group.find(({ task: p }) => p.id === task.parent_id)?.task;
          return parent ? depthOf(parent) + 1 : 0;
        };
        const rows = group.map(({ task }) => <TaskRow key={task.id} state={state} task={task} depth={depthOf(task)} place={place} waits={needs.some((need) => need.task === task.id)} />);
        if (name === "closed")
          return (
            <div key={name} className="ended">
              <button className="fold" aria-expanded={closedOpen} onClick={() => setClosedOpen(!closedOpen)}>
                <span className="chev" aria-hidden="true">
                  {closedOpen ? "▾" : "▸"}
                </span>
                <span>{group.length} closed</span>
              </button>
              {closedOpen && rows}
            </div>
          );
        return (
          <div key={name} className="task-group">
            <p className="group-h">{name}</p>
            {rows}
          </div>
        );
      })}
    </section>
  );
}

// The machine: running commands and live terminals under the agent they belong to, each named by what runs in it.
// An agent's group folds to its counts; finished commands are one count that opens them.
function Machine({ state, place }: { state: HostState; place: Place }) {
  const now = useNow();
  const lost = !useContext(Live);
  const records = useRecords();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [endedOpen, setEndedOpen] = useState(false);
  const owners = [...new Set([...state.commands.map((c) => c.trajectory), ...state.terminals.map((t) => t.opened_by)])];
  const ended = records?.commands.filter((c) => c.state !== "queued" && c.state !== "running") ?? [];
  const nameOf = (id: string) => state.trajectories.find((t) => t.id === id)?.name ?? "";
  async function newTerminal() {
    const id = await openTerminal();
    if (id) go(paths.terminal(id));
  }
  return (
    <section className="machine" aria-label="Machine">
      <h2 className="label sec-h">
        Machine <span className="count">{state.host.hostname}</span>
        <button className="add" aria-label="Open terminal" title="Open terminal" onClick={newTerminal}>
          +
        </button>
      </h2>
      {owners.map((owner) => {
        const commands = state.commands.filter((c) => c.trajectory === owner);
        const terminals = state.terminals.filter((t) => t.opened_by === owner);
        const here = (place.view === "trajectory" && place.name === owner) || terminals.some((t) => place.view === "terminal" && place.id === t.id);
        const shown = open[owner] ?? (owners.length === 1 || here);
        const counts = [commands.length && `${commands.length} command${commands.length > 1 ? "s" : ""}`, terminals.length && `${terminals.length} terminal${terminals.length > 1 ? "s" : ""}`].filter(Boolean).join(" · ");
        const waits = terminals.some((t) => t.private_requested && !t.private);
        return (
          <div key={owner} className="owner">
            <button className="owner-h" aria-expanded={shown} onClick={() => setOpen({ ...open, [owner]: !shown })}>
              <span className="chev" aria-hidden="true">
                {shown ? "▾" : "▸"}
              </span>
              {state.trajectories.some((t) => t.name === owner) ? <Mark state={state} name={owner} size="xs" needs={waits} /> : <HumanMark size="xs" />}
              <span className="nm">{owner === "human" ? "you" : owner}</span>
              <span className="n">{counts}</span>
            </button>
            {shown &&
              commands.map((c) => (
                <div key={c.id} className="proc command" data-state={c.state}>
                  <span className={`g ${c.state === "queued" ? "queue" : c.steer_lines ? "watch" : "run"}`} />
                  <code className="c">{c.command}</code>
                  <span className="x">load {c.load}</span>
                  <span className="m">
                    {c.state === "queued" ? (
                      <>
                        queued <When at={c.queued_at} />
                      </>
                    ) : (
                      `${c.steer_lines ? "watcher" : c.background ? "background" : "running"} · ${elapsed(c.started_at ?? c.queued_at, now)}`
                    )}
                  </span>
                  <button className="btn small cancel" disabled={lost} aria-label={`Cancel command ${c.id}`} onClick={() => api.cancelCommand(c.id)}>
                    Cancel
                  </button>
                </div>
              ))}
            {shown &&
              terminals.map((t) => (
                <button key={t.id} className="proc terminal" aria-current={place.view === "terminal" && place.id === t.id} onClick={() => go(paths.terminal(t.id))}>
                  <span className={`g pty${t.private ? " private" : ""}`} />
                  <code className="c">{t.foreground}</code>
                  <span className="x">
                    {t.cols}×{t.rows}
                  </span>
                  <span className={`m${t.private_requested && !t.private ? " attn-fact" : ""}`}>{terminalFacts(t)}</span>
                </button>
              ))}
          </div>
        );
      })}
      {ended.length > 0 && (
        <div className="ended">
          <button className="fold" aria-expanded={endedOpen} onClick={() => setEndedOpen(!endedOpen)}>
            <span className="chev" aria-hidden="true">
              {endedOpen ? "▾" : "▸"}
            </span>
            <span>{ended.length} finished</span>
          </button>
          {endedOpen &&
            ended.map((c) => (
              <button key={c.id} className="proc finished" onClick={() => go(paths.trajectory(nameOf(c.trajectory_id)))}>
                <span className={`g ${c.exit_code === 0 ? "ok" : "bad"}`} />
                <code className="c">{c.command}</code>
                <span className="x">{c.exit_code !== null ? `exit ${c.exit_code}` : c.state}</span>
                <span className="m">{nameOf(c.trajectory_id)}</span>
              </button>
            ))}
        </div>
      )}
    </section>
  );
}

export function Rail({ state, place, needs }: { state?: HostState; place: Place; needs: Need[] }) {
  const tiers = useTiers(state);
  return (
    <nav className="rail" aria-label="Places">
      <div className="rail-scroll">
        {state && <NeedsYou state={state} needs={needs} />}

        <section className="roster">
          <h2 className="label sec-h">
            Agents <span className="count">{state?.trajectories.length ?? ""}</span>
            <button className="add" onClick={startAgent} aria-label="Start an agent" title="Start an agent">
              +
            </button>
          </h2>
          {state && tiers && <Agents state={state} place={place} tiers={tiers} />}
        </section>

        {state && state.tasks.length > 0 && <Tasks state={state} place={place} needs={needs} />}
        {state && <Machine state={state} place={place} />}
      </div>
      <p className="keys">
        {state && tiers && <DoneList state={state} tiers={tiers} />}
        <NotifyControl />
        <KeyHint of={KEYS.anywhere.help} />
      </p>
    </nav>
  );
}
