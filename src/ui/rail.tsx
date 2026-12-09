// The left rail: the workspace's places, what waits for the human, the agents as a tree by origin, and the machine's
// live commands and terminals. Order is creation order, each agent under the one that forked or started it; nothing
// re-sorts on activity. A subtree whose agents are all quiet folds to one line that counts them; done agents leave
// the tree for the list at the foot.
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import * as api from "./api.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import {
  markDone,
  markSeen,
  notDone,
  togglePin,
  useNotifyPermission,
  usePins,
  useTiers,
  type Need,
  type Tiers,
} from "./attention.ts";
import { booleanMap, decodePreference } from "./preferences.ts";
import { activity, dollars, elapsed, indexOf, Live, needOf, originOf, topOf, useNow } from "./facts.ts";
import { startAgent } from "./composer.tsx";
import { Path, viewName } from "./instruments.tsx";
import { Kbd, KEYS, KeyHint, typing } from "./keys.tsx";
import { HumanMark, Mark, PinGlyph } from "./marks.tsx";
import { PlacesNav } from "./places.tsx";
import { When } from "./shell.tsx";
import { go, paths, type Place } from "./route.ts";
import { openTerminal, terminalFacts } from "./terminal.tsx";
import { useGrowing } from "./windowing.ts";
import "./rail.css";

// Each agent followed by the agents it forked or started, in creation order.
export const roster = (state: HostState) => indexOf(state).roster;

const teamPath = (name: string) => `/?team=${encodeURIComponent(name)}`;

export function Pin({ name, pinned }: { name: string; pinned: boolean }) {
  return (
    <button
      className="pin"
      aria-pressed={pinned}
      aria-label={`${pinned ? "Unpin" : "Pin"} ${name}`}
      aria-keyshortcuts="p"
      title={`${pinned ? "Unpin" : "Pin"} · p`}
      onClick={() => togglePin(name)}
    >
      <PinGlyph on={pinned} />
    </button>
  );
}

// An unread count: quiet text, never a block.
export const Unread = ({ count }: { count: number }) =>
  count > 0 ? <span className="unread">{count} new</span> : null;

function NeedsYou({ state, needs }: { state: HostState; needs: Need[] }) {
  if (!needs.length) return null;
  const twice = new Set(needs.map((need) => need.who).filter((who, i, all) => who && all.indexOf(who) !== i));
  return (
    <section className="needs" aria-label="Needs you">
      <h2 className="label sec-h">
        Needs you <span className="count">{needs.length}</span>
      </h2>
      <div className="need-list">
        {needs.map((need, i) => (
          <button key={need.key} className="need" data-kind={need.kind} onClick={need.act} title={need.what}>
            {need.who ? <Mark state={state} name={need.who} size="xs" needs /> : <i className="need-dot" />}
            <span className="who">{need.who ?? ("choice" in need ? viewName(need.choice.path) : "")}</span>
            <span className="kind">{twice.has(need.who) ? need.what : need.kind.toLowerCase()}</span>
            <When at={need.at} />
            {i === 0 && <Kbd of={KEYS.anywhere.needs} />}
          </button>
        ))}
      </div>
    </section>
  );
}

const FOLDS = "apple-pi-folds";

// The subtrees the human opened or closed, by agent id; the rest follow their default.
function useFolds() {
  const [folds, setFolds] = useState<Record<string, boolean>>(() =>
    decodePreference(localStorage.getItem(FOLDS), booleanMap, {}),
  );
  function setOpen(id: string, open: boolean) {
    const next = { ...decodePreference(localStorage.getItem(FOLDS), booleanMap, {}), [id]: open };
    localStorage.setItem(FOLDS, JSON.stringify(next));
    setFolds(next);
  }
  return [folds, setOpen] as const;
}

function AgentIdentity({ t, pinned, under }: { t: TrajectoryInfo; pinned: boolean; under?: string | undefined }) {
  return (
    <span className="nm">
      <span className="who-name">{t.name}</span>
      {pinned && <PinGlyph on />}
      {t.parent && (
        <span className="from">
          ⑂ {under ? `${t.parent} ` : ""}#{t.parent_seq}
        </span>
      )}
      {under && !t.parent && <span className="from">under {under}</span>}
      {t.purpose && <span className="purpose">{t.purpose}</span>}
    </span>
  );
}

function AgentRow({
  state,
  t,
  depth,
  fresh,
  current,
  pinned,
  under,
}: {
  state: HostState;
  t: TrajectoryInfo;
  depth: number;
  fresh: number;
  current: boolean;
  pinned: boolean;
  under?: string | undefined;
}) {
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
          <AgentIdentity t={t} pinned={pinned} under={under} />
          <span
            className={`doing${doing.needs && t.state !== "running" ? " attn-fact" : doing.failed ? " fail-fact" : ""}`}
          >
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
function RollUp({
  state,
  t,
  below,
  tiers,
  open,
  depth,
  onToggle,
}: {
  state: HostState;
  t: TrajectoryInfo;
  below: TrajectoryInfo[];
  tiers: Tiers;
  open: boolean;
  depth: number;
  onToggle: () => void;
}) {
  const working = below.filter((x) => x.state === "running").length;
  const quiet = below.filter((x) => tiers.quiet.has(x.name)).length;
  const asks = below.filter((x) => activity(state, x, 0).needs).length;
  const spend = [t, ...below].reduce((sum, x) => sum + x.cost, 0);
  return (
    <div className="rollup" style={{ marginLeft: depth * 16 }} data-name={t.name}>
      <button
        className="fold"
        aria-expanded={open}
        aria-label={`${open ? "Fold" : "Open"} the agents under ${t.name}: ${working} working, ${quiet} quiet${asks ? `, ${asks} ${asks === 1 ? "asks" : "ask"} you` : ""}`}
        onClick={onToggle}
      >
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
        <button
          key={t.name}
          className="chip"
          data-walk={t.name}
          data-name={t.name}
          data-agent={t.name}
          onClick={() => go(paths.trajectory(t.name))}
        >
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
    const states = Object.entries(STATES).filter(([name]) => name.startsWith(word));
    const named = [t.name, ...(t.purpose ?? "").split(/\W+/)].some((part) => part.toLowerCase().startsWith(word));
    const [match] = states;
    return named || (states.length === 1 && match !== undefined && match[1](state, tiers, t));
  });
}

// The agents that have something new, in the floor's order of need.
function unreadOf(state: HostState, tiers: Tiers) {
  const { order } = indexOf(state);
  return roster(state)
    .map(({ t }) => t)
    .filter((t) => (tiers.unseen.get(t.name) ?? 0) > 0 && !tiers.done.has(t.name))
    .sort((a, b) => needOf(state, a) - needOf(state, b) || order.get(a.name)! - order.get(b.name)!);
}

function agentTree(
  state: HostState,
  place: Place,
  tiers: Tiers,
  pins: ReturnType<typeof usePins>,
  folds: Record<string, boolean>,
  setOpen: (id: string, open: boolean) => void,
) {
  const { byName, kids: tree } = indexOf(state);
  const shown = state.trajectories.filter((t) => !tiers.done.has(t.name));
  const current = place.view === "trajectory" ? byName.get(place.name) : undefined;
  const kids = (name: string) => (tree.get(name) ?? []).filter((t) => !tiers.done.has(t.name));
  const subtrees = new Map<string, TrajectoryInfo[]>();
  const below = (name: string): TrajectoryInfo[] =>
    subtrees.get(name) ??
    (subtrees.set(
      name,
      kids(name).flatMap((k) => [k, ...below(k.name)]),
    ),
    subtrees.get(name)!);
  const active = (t: TrajectoryInfo) => !tiers.quiet.has(t.name) || pins.has(t.name);
  const above = new Set<string>();
  for (let up = current && byName.get(originOf(current) ?? ""); up; up = byName.get(originOf(up) ?? ""))
    above.add(up.name);
  const isOpen = (t: TrajectoryInfo) => above.has(t.name) || (folds[t.id] ?? below(t.name).some(active));
  const asRow = (t: TrajectoryInfo) => active(t) || t === current || above.has(t.name) || below(t.name).some(active);
  const fresh = (t: TrajectoryInfo) => tiers.unseen.get(t.name) ?? 0;

  function node(t: TrajectoryInfo, depth: number): ReactNode[] {
    const sub = below(t.name);
    const out: ReactNode[] = [
      <AgentRow
        key={t.name}
        state={state}
        t={t}
        depth={depth}
        fresh={fresh(t)}
        current={t === current}
        pinned={pins.has(t.name)}
      />,
    ];
    if (!sub.length) return out;
    const open = isOpen(t);
    out.push(
      <RollUp
        key={`${t.name} rollup`}
        state={state}
        t={t}
        below={sub}
        tiers={tiers}
        open={open}
        depth={depth}
        onToggle={() => setOpen(t.id, !open)}
      />,
    );
    if (!open) return out;
    const direct = kids(t.name);
    out.push(...direct.filter(asRow).flatMap((k) => node(k, depth + 1)));
    const chips = direct.filter((k) => !asRow(k)).flatMap((k) => [k, ...below(k.name)]);
    if (chips.length) out.push(<QuietLine key={`${t.name} quiet`} state={state} agents={chips} depth={depth + 1} />);
    return out;
  }

  const treeRows = () =>
    shown.filter((t) => !byName.has(originOf(t) ?? "") || tiers.done.has(originOf(t)!)).flatMap((t) => node(t, 0));
  return { current, below, isOpen, fresh, treeRows };
}

// The switching keys walk the agents as they are shown; the fold keys fold or open the current agent's subtree.
function walkAgent(event: KeyboardEvent, current: TrajectoryInfo | undefined) {
  event.preventDefault();
  const names = [...document.querySelectorAll<HTMLElement>(".rail [data-walk]")].map((e) => e.dataset.walk!);
  const at = names.indexOf(current?.name ?? "");
  const next = names[(at + (event.code === "ArrowUp" ? -1 : 1) + names.length) % names.length];
  if (next) go(paths.trajectory(next));
}

function foldAgent(
  event: KeyboardEvent,
  current: TrajectoryInfo,
  hasKids: boolean,
  isOpen: (t: TrajectoryInfo) => boolean,
  setOpen: (id: string, open: boolean) => void,
) {
  event.preventDefault();
  const parent = originOf(current);
  if (event.code === "ArrowRight" && hasKids) setOpen(current.id, true);
  else if (event.code === "ArrowLeft" && hasKids && isOpen(current)) setOpen(current.id, false);
  else if (event.code === "ArrowLeft" && parent) go(paths.trajectory(parent));
}

function nextUnread(event: KeyboardEvent, state: HostState, tiers: Tiers, current: TrajectoryInfo | undefined) {
  const next = unreadOf(state, tiers).find((t) => t !== current);
  if (!next) return;
  event.preventDefault();
  if (next.last_seq !== null) markSeen(next, next.last_seq, next.written);
  go(paths.trajectory(next.name));
}

// Pin and done act on the agent in focus, else the one whose record is open.
function focusedAgent(event: KeyboardEvent, current: TrajectoryInfo | undefined) {
  return (event.target as HTMLElement).closest?.<HTMLElement>("[data-agent]")?.dataset.agent ?? current?.name;
}

function useAgentKeys(
  state: HostState,
  place: Place,
  tiers: Tiers,
  current: TrajectoryInfo | undefined,
  below: (name: string) => TrajectoryInfo[],
  isOpen: (t: TrajectoryInfo) => boolean,
  setOpen: (id: string, open: boolean) => void,
  askFilter: () => void,
) {
  useEffect(() => {
    function modifiedKey(event: KeyboardEvent) {
      if (event.altKey && (event.code === "ArrowUp" || event.code === "ArrowDown")) walkAgent(event, current);
      else if (event.altKey && (event.code === "ArrowLeft" || event.code === "ArrowRight") && current) {
        foldAgent(event, current, below(current.name).length > 0, isOpen, setOpen);
      }
    }
    function plainKey(event: KeyboardEvent) {
      switch (event.key) {
        case "f":
          if (place.view !== "tasks") {
            event.preventDefault();
            askFilter();
          }
          break;
        case "p":
        case "d": {
          const name = focusedAgent(event, current);
          if (!name) break;
          event.preventDefault();
          if (event.key === "p") togglePin(name);
          else markDone(state, name);
          break;
        }
        case "u":
          nextUnread(event, state, tiers, current);
          break;
      }
    }
    function onKey(event: KeyboardEvent) {
      if (typing(event.target) || event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) modifiedKey(event);
      else plainKey(event);
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
}

function Agents({
  state,
  place,
  tiers,
  filter,
  setFilter,
}: {
  state: HostState;
  place: Place;
  tiers: Tiers;
  filter: string;
  setFilter: (filter: string) => void;
}) {
  const [folds, setOpen] = useFolds();
  const pins = usePins();
  const [asked, setAsked] = useState(false);
  const [long, setLong] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { current, below, isOpen, fresh, treeRows } = agentTree(state, place, tiers, pins, folds, setOpen);

  useAgentKeys(state, place, tiers, current, below, isOpen, setOpen, () => {
    setAsked(true);
    requestAnimationFrame(() => field.current?.focus());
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
  const found = words.length ? roster(state).filter(({ t }) => matches(state, tiers, t, words)) : [];
  const rows =
    words.length > 0
      ? found.map(({ t }) => (
          <AgentRow
            key={t.name}
            state={state}
            t={t}
            depth={0}
            fresh={fresh(t)}
            current={t === current}
            pinned={pins.has(t.name)}
            under={topOf(state, t)?.name}
          />
        ))
      : treeRows();
  const { marker, drawn } = useGrowing<HTMLParagraphElement>(rows.length);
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
            if (event.key === "Escape") {
              setFilter("");
              setAsked(false);
              event.currentTarget.blur();
            }
            if (event.key === "Enter" && found[0]) go(paths.trajectory(found[0].t.name));
          }}
          autoComplete="off"
          spellCheck={false}
        />
        {!filter && <Kbd of={KEYS.rail.filter} />}
      </label>
      <div className="agents" ref={list}>
        {rows.slice(0, drawn)}
        {drawn < rows.length && <p ref={marker} />}
        {words.length > 0 && found.length === 0 && <p className="empty">No match</p>}
      </div>
    </>
  );
}

// The agents the human is done with, counted at the foot of the rail; the count opens them.
function DoneList({ state, tiers }: { state: HostState; tiers: Tiers }) {
  const [open, setOpen] = useState(false);
  const done = roster(state).filter(({ t }) => tiers.done.has(t.name));
  if (!done.length) return null;
  return (
    <>
      <button className="done-open" popoverTarget="done-list">
        done <span className="count">{done.length}</span>
      </button>
      <div popover="auto" id="done-list" className="done-list" onToggle={(event) => setOpen(event.newState === "open")}>
        {open &&
          done.map(({ t }) => (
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

function NotifyControl() {
  const { supported, permission, ask } = useNotifyPermission();
  if (!supported || permission !== "default") return null;
  return (
    <button className="notify-ask" onClick={ask}>
      Notify me
    </button>
  );
}

function CommandRow({ c, now, lost }: { c: HostState["commands"][number]; now: number; lost: boolean }) {
  return (
    <div className="proc command" data-state={c.state}>
      <span className={`g ${c.state === "queued" ? "queue" : c.steer_lines ? "watch" : "run"}`} />
      <code className="c">{c.command}</code>
      <span className="x">load {c.load}</span>
      <span className="m">
        {c.state === "queued" ? (
          <>
            queued <When at={c.queued_at} />
          </>
        ) : (
          `${c.background ? "monitor" : c.steer_lines ? "watcher" : "running"} · ${elapsed(c.started_at ?? c.queued_at, now)}`
        )}
      </span>
      <button
        className="btn small cancel"
        disabled={lost}
        aria-label={`Cancel command ${c.id}`}
        onClick={() => api.cancelCommand(c.id)}
      >
        Cancel
      </button>
    </div>
  );
}

function machineCounts(commands: number, terminals: number) {
  return [
    commands && `${commands} command${commands > 1 ? "s" : ""}`,
    terminals && `${terminals} terminal${terminals > 1 ? "s" : ""}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function OwnerMark({ state, owner }: { state: HostState; owner: string }) {
  if (state.trajectories.some((t) => t.name === owner)) return <Mark state={state} name={owner} size="xs" />;
  return owner === "human" ? <HumanMark size="xs" /> : null;
}

// The machine: running and queued commands and live terminals under the agent they belong to, each named by what runs
// in it. An agent's group folds to its counts.
function Machine({ state, place }: { state: HostState; place: Place }) {
  const now = useNow();
  const lost = !useContext(Live);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // A command that ends within two seconds never shows: it would only flash and move the rows below it.
  const lasting = state.commands.filter((c) => now - Date.parse(c.queued_at) >= 2000);
  const owners = [...new Set([...lasting.map((c) => c.trajectory), ...state.terminals.map((t) => t.opened_by)])];
  async function newTerminal() {
    const id = await openTerminal();
    if (id) go(paths.terminal(id));
  }
  return (
    <section className="machine" aria-label="Machine">
      <h2 className="label sec-h">
        Machine
        <span className="count cwd">
          <Path value={state.cwd} />
        </span>
        <button className="add" aria-label="Open terminal" title="Open terminal" onClick={newTerminal}>
          +
        </button>
      </h2>
      {owners.map((owner) => {
        const commands = lasting.filter((c) => c.trajectory === owner);
        const terminals = state.terminals.filter((t) => t.opened_by === owner);
        const here =
          (place.view === "trajectory" && place.name === owner) ||
          terminals.some((t) => place.view === "terminal" && place.id === t.id);
        const shown = open[owner] ?? (owners.length === 1 || here);
        const counts = machineCounts(commands.length, terminals.length);
        return (
          <div key={owner} className="owner">
            <button className="owner-h" aria-expanded={shown} onClick={() => setOpen({ ...open, [owner]: !shown })}>
              <span className="chev" aria-hidden="true">
                {shown ? "▾" : "▸"}
              </span>
              <OwnerMark state={state} owner={owner} />
              <span className="nm">{owner === "human" ? "you" : owner}</span>
              <span className="n">{counts}</span>
            </button>
            {shown && commands.map((c) => <CommandRow key={c.id} c={c} now={now} lost={lost} />)}
            {shown &&
              terminals.map((t) => (
                <button
                  key={t.id}
                  className="proc terminal"
                  aria-current={place.view === "terminal" && place.id === t.id}
                  onClick={() => go(paths.terminal(t.id))}
                >
                  <span className={`g pty${t.private ? " private" : ""}`} />
                  <code className="c">{t.foreground}</code>
                  <span className="x">
                    {t.cols}×{t.rows}
                  </span>
                  <span className="m">{terminalFacts(t)}</span>
                </button>
              ))}
          </div>
        );
      })}
    </section>
  );
}

// The workspace's places: the floor, time and the tasks, then the views agents made for the whole workspace.
function Navigation({ state, place, needs }: { state?: HostState | undefined; place: Place; needs: Need[] }) {
  const open = state?.tasks.filter((task) => task.status !== "closed") ?? [];
  const asks = needs.some((need) => need.task !== null && open.some((task) => task.id === need.task));
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.key !== "t" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typing(event.target) ||
        event.defaultPrevented
      )
        return;
      event.preventDefault();
      go(paths.tasks);
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <section className="go-to" aria-label="Go to">
      <button className="row go" aria-current={place.view === "floor"} onClick={() => go(paths.floor)}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 2.5h4.5v4.5h-4.5zM9 2.5h4.5v4.5h-4.5zM2.5 9h4.5v4.5h-4.5zM9 9h4.5v4.5h-4.5z" />
        </svg>
        Floor
      </button>
      <button className="row go" aria-current={place.view === "timeline"} onClick={() => go(paths.timeline())}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M13.5 2v12M2.5 4.5h11M7 8h6.5M4.5 11.5h9" />
        </svg>
        Time
      </button>
      <button
        className="row go"
        data-place="tasks"
        aria-current={place.view === "tasks" || place.view === "task"}
        onClick={() => go(paths.tasks)}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 3.5h3v3h-3zM8.5 5h5M8.5 11.5h5" />
          <path d="M2 9.5h4v4H2z" fill="currentColor" stroke="none" />
        </svg>
        Tasks
        {asks && <i className="need-dot" />}
        {open.length > 0 && <span className="count">{open.length}</span>}
      </button>
      <button className="row go" aria-current={place.view === "observations"} onClick={() => go(paths.observations())}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 2.5h10v11H3zM5.5 5.5h5M5.5 8h5M5.5 10.5h3" />
        </svg>
        Observations
      </button>
      <div className="agent-places">
        <PlacesNav />
      </div>
    </section>
  );
}

export function Rail({ state, place, needs }: { state?: HostState | undefined; place: Place; needs: Need[] }) {
  const tiers = useTiers(state);
  const [filter, setFilter] = useState("");
  return (
    <nav className="rail" aria-label="Places">
      <div className="rail-scroll">
        <Navigation state={state} place={place} needs={needs} />
        {state && <NeedsYou state={state} needs={needs} />}

        <section className="roster">
          <h2 className="label sec-h">
            Agents <span className="count">{state?.trajectories.length ?? ""}</span>
            <button className="add" onClick={startAgent} aria-label="Start an agent" title="Start an agent">
              +
            </button>
          </h2>
          {state && tiers && <Agents state={state} place={place} tiers={tiers} filter={filter} setFilter={setFilter} />}
        </section>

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
