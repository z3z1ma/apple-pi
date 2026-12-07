// The left rail: what waits for the human, the agents as a tree by origin, tasks, and the machine's commands and
// terminals. Order is creation order, each agent under the one that forked or started it; nothing re-sorts on
// activity. A subtree whose agents are all quiet folds to one line that counts them.
import { useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import * as api from "./api.ts";
import type { HostState, TaskInfo, TrajectoryInfo } from "./api.ts";
import { useNotifyPermission, useTiers, type Need, type Tiers } from "./attention.ts";
import { activity, busy, dollars, elapsed, Live, originOf, topOf, useNow } from "./facts.ts";
import { startAgent } from "./composer.tsx";
import { Kbd, KEYS, KeyHint, typing } from "./keys.tsx";
import { Mark } from "./marks.tsx";
import { When } from "./shell.tsx";
import { go, paths, type Place } from "./route.ts";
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

const field = (form: HTMLFormElement, name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;

function NotifyControl() {
  const { supported, permission, ask } = useNotifyPermission();
  if (!supported) return null;
  if (permission === "granted") return <span className="notify">notifies when hidden</span>;
  if (permission === "denied") return <span className="notify">notifications blocked</span>;
  return (
    <button className="notify-ask" onClick={ask} title="Show a notification for a new item while this page is not visible">
      Notify me
    </button>
  );
}

export function NeedsYou({ state, needs }: { state: HostState; needs: Need[] }) {
  const now = useNow();
  return (
    <section className="needs" aria-label="Needs you">
      <h2 className="label sec-h">
        Needs you{" "}
        <span className="count">
          {needs.length}
          {needs.length > 0 && (
            <>
              {" "}
              · oldest <When at={needs[0].at} />
            </>
          )}
        </span>
        <NotifyControl />
      </h2>
      {needs.length === 0 && <p className="empty">Nothing waits for you.</p>}
      {needs.length > 0 && (
        <p className="walk">
          <KeyHint of={KEYS.anywhere.needs} />
        </p>
      )}
      {needs.map((need) => (
        <button key={need.key} className="need" data-kind={need.kind} onClick={need.act}>
          <span className="kind label">{need.kind}</span>
          <When at={need.at} />
          <span className="what">{need.what}</span>
          <span className="who">
            {need.who && <Mark state={state} name={need.who} size="xs" />}
            {need.detail}
          </span>
        </button>
      ))}
    </section>
  );
}

// One state line for a task: its status, who has it in focus, and what it waits for from the human.
function taskLine(task: TaskInfo, needs: Need[]) {
  const focused = task.participants.filter((p) => p.focused).map((p) => p.name);
  const waits = needs.filter((need) => need.task === task.id);
  return [
    focused.length ? `focus ${focused.join(", ")}` : task.participants.length ? `${task.participants.length} joined, none in focus` : "nobody joined",
    waits.length ? `waits for you: ${waits.map((need) => need.kind.toLowerCase()).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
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

const PINS = "apple-pi-pins";
const readPins = (): string[] => JSON.parse(localStorage.getItem(PINS) ?? "[]");

// A pinned agent always has a desk and a row. Pins are the human's own view state, kept beside the folds.
export function togglePin(name: string) {
  const pins = readPins();
  localStorage.setItem(PINS, JSON.stringify(pins.includes(name) ? pins.filter((pin) => pin !== name) : [...pins, name]));
  dispatchEvent(new Event("pins"));
}

export function usePins() {
  const [pins, setPins] = useState(() => new Set(readPins()));
  useEffect(() => {
    const update = () => setPins(new Set(readPins()));
    addEventListener("pins", update);
    addEventListener("storage", update);
    return () => {
      removeEventListener("pins", update);
      removeEventListener("storage", update);
    };
  }, []);
  return pins;
}

export function Pin({ name, pinned }: { name: string; pinned: boolean }) {
  return (
    <button className="pin" aria-pressed={pinned} aria-label={`${pinned ? "Unpin" : "Pin"} ${name}`} aria-keyshortcuts="p" title={`${pinned ? "Unpin" : "Pin"} ${name} · p`} onClick={() => togglePin(name)}>
      <i />
    </button>
  );
}

function AgentRow({ state, t, depth, fresh, current, pinned, under }: { state: HostState; t: TrajectoryInfo; depth: number; fresh: number; current: boolean; pinned: boolean; under?: string }) {
  const now = useNow();
  const doing = activity(state, t, now);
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
          {t.parent && (
            <span className="from">
              ⑂ {under ? `${t.parent} ` : ""}#{t.parent_seq}
            </span>
          )}
          {under && !t.parent && <span className="from">under {under}</span>}
        </span>
        <span className={`doing${doing.needs && t.state !== "running" ? " attn-fact" : doing.failed ? " fail-fact" : ""}`}>
          {doing.words}
          {t.pending > 0 && ` · ${t.pending} queued`}
        </span>
      </span>
      <span className="side">
        <span className="cost">{dollars(t.cost)}</span>
        {fresh > 0 && <span className="fresh">{fresh} new</span>}
      </span>
    </button>
    <Pin name={t.name} pinned={pinned} />
    </div>
  );
}

// What a subtree holds, counted: how many work, how many are quiet, and a saffron mark when any asks.
function RollUp({ state, t, below, tiers, open, depth, onToggle }: { state: HostState; t: TrajectoryInfo; below: TrajectoryInfo[]; tiers: Tiers; open: boolean; depth: number; onToggle: () => void }) {
  const working = below.filter((x) => x.state === "running").length;
  const quiet = below.filter((x) => tiers.quiet.has(x.name)).length;
  const asks = below.filter((x) => activity(state, x, 0).needs).length;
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

// A filter word matches a state; any other word matches a name.
function matches(state: HostState, tiers: Tiers, t: TrajectoryInfo, words: string[]) {
  const doing = activity(state, t, 0);
  return words.every((word) =>
    word === "working" ? t.state === "running" : word === "quiet" ? tiers.quiet.has(t.name) : word === "active" ? !tiers.quiet.has(t.name) : word === "asks" ? doing.needs : word === "failed" ? doing.failed : t.name.toLowerCase().includes(word),
  );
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
  const current = place.view === "trajectory" ? all.find((t) => t.name === place.name) : undefined;
  const kids = (name: string) => all.filter((t) => originOf(t) === name);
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
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (typing(event.target) || event.defaultPrevented) return;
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
      } else if (event.key === "f" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setAsked(true);
        requestAnimationFrame(() => field.current?.focus());
      } else if (event.key === "p" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const named = (event.target as HTMLElement).closest?.<HTMLElement>("[data-agent]")?.dataset.agent ?? current?.name;
        if (named) (event.preventDefault(), togglePin(named));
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
          placeholder="Filter: name, working, quiet, asks"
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
          : all.filter((t) => !originOf(t)).flatMap((t) => node(t, 0))}
        {words.length > 0 && found.length === 0 && <p className="empty">No agent matches.</p>}
      </div>
    </>
  );
}

export function Rail({ state, place, needs }: { state?: HostState; place: Place; needs: Need[] }) {
  const now = useNow();
  const tiers = useTiers(state);
  const lost = !useContext(Live);
  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const parent = field(form, "parent");
    const result = await busy(form, api.operation("create_task", {
      goal: field(form, "goal"),
      path: field(form, "path") || undefined,
      parent: parent ? Number(parent) : undefined,
    }));
    if (!result) return;
    form.reset();
    (form.closest("[popover]") as HTMLElement).hidePopover();
    go(paths.task(result.id as number));
  }

  async function newTerminal() {
    const id = await openTerminal();
    if (id) go(paths.terminal(id));
  }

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

        <section className="tasks">
          <h2 className="label sec-h">
            Tasks <span className="count">{state?.tasks.length ?? ""}</span>
            <button className="add" popoverTarget="new-task" aria-label="Create a task" title="Create a task">
              +
            </button>
          </h2>
          <div popover="auto" id="new-task">
            <form className="form create-task" onSubmit={createTask}>
              <span className="label">Create a task</span>
              <input name="goal" className="words" placeholder="Goal" required />
              <input name="path" placeholder="Directory (optional)" />
              <input name="parent" placeholder="Part of task (id, optional)" />
              <div className="row">
                <button className="btn primary">Create task</button>
              </div>
            </form>
          </div>
          {state && state.tasks.length === 0 && <p className="empty">Goals that agents work on together.</p>}
          {state &&
            taskTree(state.tasks).map(({ task, depth }) => (
              <button
                key={task.id}
                className="row task"
                data-id={task.id}
                data-status={task.status}
                style={{ marginLeft: depth * 16 }}
                aria-current={place.view === "task" && place.id === task.id}
                onClick={() => go(paths.task(task.id))}
              >
                <span className="t">
                  <span className="id">{task.id}</span> {task.goal}
                </span>
                <span className={`status ${task.status}`}>{task.status}</span>
                <span className={`state-line${needs.some((need) => need.task === task.id) ? " attn-fact" : ""}`}>
                  <span className="on">
                    {task.participants.map((p) => (
                      <Mark key={p.name} state={state} name={p.name} size="xs" />
                    ))}
                  </span>
                  {taskLine(task, needs)}
                </span>
              </button>
            ))}
        </section>

        <section className="machine" aria-label="Machine">
          <h2 className="label sec-h">
            Machine <span className="count">{state?.host.hostname}</span>
            <button className="add" aria-label="Open terminal" title="Open terminal" onClick={newTerminal}>
              +
            </button>
          </h2>
          {state && state.commands.length === 0 && state.terminals.length === 0 && <p className="empty">{lost ? "None when the host was last seen." : "No commands or terminals."}</p>}
          {state?.commands.map((c) => (
            <div key={c.id} className="proc command" data-state={c.state}>
              <span className={`g ${c.state === "queued" ? "queue" : c.steer_lines ? "watch" : "run"}`} />
              <code className="c">{c.command}</code>
              <span className="x">load {c.load}</span>
              <span className="m">
                <Mark state={state} name={c.trajectory} size="xs" />
                <button className="link" onClick={() => go(paths.trajectory(c.trajectory))}>
                  {c.trajectory}
                </button>
                <span>
                  command {c.id} ·{" "}
                  {c.state === "queued"
                    ? <>queued since <When at={c.queued_at} /></>
                    : `${c.steer_lines ? "watcher, a stdout line wakes it" : c.background ? "background" : "running"} · ${elapsed(c.started_at ?? c.queued_at, now)}`}
                </span>
              </span>
              <button className="btn small cancel" disabled={!state} aria-label={`Cancel command ${c.id}`} onClick={() => api.cancelCommand(c.id)}>
                Cancel
              </button>
            </div>
          ))}
          {state?.terminals.map((t) => (
            <button key={t.id} className="proc terminal" aria-current={place.view === "terminal" && place.id === t.id} onClick={() => go(paths.terminal(t.id))}>
              <span className={`g pty${t.private ? " private" : ""}`} />
              <code className="c">terminal {t.id.slice(0, 8)}</code>
              <span className="x">
                {t.cols}×{t.rows}
              </span>
              <span className={`m${t.private_requested && !t.private ? " attn-fact" : ""}`}>
                {state?.trajectories.some((x) => x.name === t.opened_by) && <Mark state={state} name={t.opened_by} size="xs" />}
                <span>
                  opened by {t.opened_by} · {terminalFacts(t)}
                </span>
              </span>
            </button>
          ))}
        </section>
      </div>
      <p className="keys">
        <KeyHint of={KEYS.anywhere.switch} /> <KeyHint of={KEYS.anywhere.help} />
      </p>
    </nav>
  );
}
