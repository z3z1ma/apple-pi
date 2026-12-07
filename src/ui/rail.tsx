// The left rail: the workspace's places, what waits for the human, the agents as a tree by origin, and the machine's
// live commands and terminals. Order is creation order, each agent under the one that forked or started it; nothing
// re-sorts on activity. A subtree whose agents are all quiet folds to one line that counts them; done agents leave
// the tree for the list at the foot.
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import * as api from "./api.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { markDone, markSeen, notDone, togglePin, useNotifyPermission, usePins, useTiers, type Need, type Tiers } from "./attention.ts";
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

export const teamPath = (name: string) => `/?team=${encodeURIComponent(name)}`;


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
  const { order } = indexOf(state);
  return roster(state)
    .map(({ t }) => t)
    .filter((t) => (tiers.unseen.get(t.name) ?? 0) > 0 && !tiers.done.has(t.name))
    .sort((a, b) => needOf(state, a) - needOf(state, b) || order.get(a.name)! - order.get(b.name)!);
}

function Agents({ state, place, tiers, filter, setFilter }: { state: HostState; place: Place; tiers: Tiers; filter: string; setFilter: (filter: string) => void }) {
  const [folds, setOpen] = useFolds();
  const pins = usePins();
  const [asked, setAsked] = useState(false);
  const [long, setLong] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { byName, kids: tree } = indexOf(state);
  const shown = state.trajectories.filter((t) => !tiers.done.has(t.name));
  const current = place.view === "trajectory" ? byName.get(place.name) : undefined;
  const kids = (name: string) => (tree.get(name) ?? []).filter((t) => !tiers.done.has(t.name));
  const subtrees = new Map<string, TrajectoryInfo[]>();
  const below = (name: string): TrajectoryInfo[] => subtrees.get(name) ?? (subtrees.set(name, kids(name).flatMap((k) => [k, ...below(k.name)])), subtrees.get(name)!);
  const active = (t: TrajectoryInfo) => !tiers.quiet.has(t.name) || pins.has(t.name);
  const above = new Set<string>();
  for (let up = current && byName.get(originOf(current) ?? ""); up; up = byName.get(originOf(up) ?? "")) above.add(up.name);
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
      } else if (event.key === "f" && plain && place.view !== "tasks") {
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
        if (next.last_seq !== null) markSeen(next, next.last_seq, next.written);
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
  const found = words.length ? roster(state).filter(({ t }) => matches(state, tiers, t, words)) : [];
  const rows =
    words.length > 0
      ? found.map(({ t }) => <AgentRow key={t.name} state={state} t={t} depth={0} fresh={fresh(t)} current={t === current} pinned={pins.has(t.name)} under={topOf(state, t)?.name} />)
      : shown.filter((t) => !byName.has(originOf(t) ?? "") || tiers.done.has(originOf(t)!)).flatMap((t) => node(t, 0));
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
            if (event.key === "Escape") (setFilter(""), setAsked(false), event.currentTarget.blur());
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

// The machine: running and queued commands and live terminals under the agent they belong to, each named by what runs
// in it. An agent's group folds to its counts; what ended is one count that opens it.
function Machine({ state, place, words }: { state: HostState; place: Place; words: string[] }) {
  const now = useNow();
  const lost = !useContext(Live);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const owners = [...new Set([...state.commands.map((c) => c.trajectory), ...state.terminals.map((t) => t.opened_by)])];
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
              {state.trajectories.some((t) => t.name === owner) ? <Mark state={state} name={owner} size="xs" needs={waits} /> : owner === "human" && <HumanMark size="xs" />}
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
      <Ended state={state} place={place} words={words} />
    </section>
  );
}

type EndedRow = { kind: "terminal" | "command"; id: string | number; who: string | null; what: string; code: number | null; state: string; at: string; total: number };

// Ended terminals and finished commands, newest first, whose agent starts with each word or whose command or directory
// holds it.
function endedSql(words: string[], limit: number) {
  const like = (text: string) => text.toLowerCase().replace(/[\\%_]/g, "\\$&");
  return {
    query: `SELECT kind, id, who, what, code, state, at, count(*) OVER () AS total FROM (
  SELECT 'terminal' AS kind, x.id, t.name AS who, x.cwd AS what, x.exit_code AS code, x.state, x.ended_at AS at FROM terminals x LEFT JOIN trajectories t ON t.id = x.opened_by WHERE x.ended_at IS NOT NULL
  UNION ALL
  SELECT 'command', c.id, t.name, c.command, c.exit_code, c.state, coalesce(c.ended_at, c.started_at, c.queued_at) FROM commands c JOIN trajectories t ON t.id = c.trajectory_id WHERE c.state NOT IN ('queued', 'running')
)${words.map((_, i) => `${i ? " AND" : " WHERE"} (lower(coalesce(who, 'you')) LIKE ? ESCAPE '\\' OR lower(what) LIKE ? ESCAPE '\\')`).join("")} ORDER BY at DESC LIMIT ${limit}`,
    params: words.flatMap((word) => [`${like(word)}%`, `%${like(word)}%`]),
  };
}

// What ended on the machine, as one count; opened, it reads a page at a time as the palette's search does.
function Ended({ state, place, words }: { state: HostState; place: Place; words: string[] }) {
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState(1);
  const [rows, setRows] = useState<EndedRow[]>([]);
  const count = state.ended.terminals + state.ended.commands;
  const filter = words.join(" ");
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    const { query, params } = endedSql(words, api.PAGE * pages);
    api.workspaceSql(query, abort.signal, params).then((result) => {
      if (!("error" in result)) setRows(result.rows.map(([kind, id, who, what, code, state, at, total]) => ({ kind, id, who, what, code, state, at, total }) as EndedRow));
    }, () => {});
    return () => abort.abort();
  }, [open, filter, pages, count]);
  useEffect(() => setPages(1), [filter]);
  if (!count) return null;
  const older = (rows[0]?.total ?? 0) - rows.length;
  return (
    <div className="ended">
      <button className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chev" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <span>{count} ended</span>
      </button>
      {open &&
        rows.map((row) => (
          <button
            key={`${row.kind}:${row.id}`}
            className="proc finished"
            data-kind={row.kind}
            aria-current={row.kind === "terminal" && place.view === "terminal" && place.id === row.id}
            onClick={() => go(row.kind === "terminal" ? paths.terminal(String(row.id)) : row.who ? paths.trajectory(row.who) : paths.floor)}
          >
            <span className={`g ${row.kind === "terminal" ? "pty" : row.code === 0 ? "ok" : "bad"}`} />
            <code className="c">{row.what}</code>
            <span className="x">{row.code !== null ? `exit ${row.code}` : row.state}</span>
            <span className="m">
              {row.kind === "terminal" ? "terminal · " : ""}
              {row.who ?? "you"} · <When at={row.at} />
            </span>
          </button>
        ))}
      {open && words.length > 0 && rows.length === 0 && <p className="empty">No match</p>}
      {open && older > 0 && (
        <button className="fold more" onClick={() => setPages(pages + 1)}>
          {older} older · show more
        </button>
      )}
    </div>
  );
}

// The workspace's places: the floor, time and the tasks, then the views agents made for the whole workspace.
function Navigation({ state, place, needs }: { state?: HostState; place: Place; needs: Need[] }) {
  const open = state?.tasks.filter((task) => task.status !== "closed") ?? [];
  const asks = needs.some((need) => need.task !== null && open.some((task) => task.id === need.task));
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "t" || event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || event.defaultPrevented) return;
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
      <button className="row go" data-place="tasks" aria-current={place.view === "tasks" || place.view === "task"} onClick={() => go(paths.tasks)}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 3.5h3v3h-3zM8.5 5h5M8.5 11.5h5" />
          <path d="M2 9.5h4v4H2z" fill="currentColor" stroke="none" />
        </svg>
        Tasks
        {asks && <i className="need-dot" />}
        {open.length > 0 && <span className="count">{open.length}</span>}
      </button>
      <div className="agent-places">
        <PlacesNav />
      </div>
    </section>
  );
}

export function Rail({ state, place, needs }: { state?: HostState; place: Place; needs: Need[] }) {
  const tiers = useTiers(state);
  const [filter, setFilter] = useState("");
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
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

        {state && <Machine state={state} place={place} words={words} />}
      </div>
      <p className="keys">
        {state && tiers && <DoneList state={state} tiers={tiers} />}
        <NotifyControl />
        <KeyHint of={KEYS.anywhere.help} />
      </p>
    </nav>
  );
}
