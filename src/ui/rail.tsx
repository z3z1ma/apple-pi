import { projectPath, useViewRoot } from "./view-root.ts";
// The left rail: the workspace's places, what waits for the human, the agents as a tree by origin, and the machine's
// live commands and terminals. Default order is creation order, each agent under the one that forked or started it; nothing
// re-sorts on activity. Large and quiet subtrees fold to one line that counts their descendants; archived agents leave
// the tree for the searchable archive at the foot.
import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import * as api from "./api.ts";
import { clearMenuPoint, showMenu } from "./context-menu.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import {
  archiveAgent,
  choicesOf,
  isArchived as archived,
  markSeen,
  notDone,
  togglePin,
  pinsOf,
  useTiers,
  type Need,
  type Tiers,
} from "./attention.ts";
import { manualArchiveBlockReasons } from "./archive-policy.ts";
import { AgentMenuItems } from "./agent-menu.tsx";
import { AgentLibrary, agentFilterWords } from "./agent-library.tsx";
import { booleanMap, decodePreference, savePreference } from "./preferences.ts";
import { activity, dollars, elapsed, indexOf, Live, needOf, originOf, primaryAgents, topOf, useNow } from "./facts.ts";
import { personalKey } from "./identity.ts";
import { startAgentIn } from "./composer.tsx";
import { useRailDrag, useRailOrder } from "./rail-drag.ts";
import { agentFileDrop } from "./rail-drop.ts";
import { Path, viewName } from "./instruments.tsx";
import { Kbd, KEYS, openKeySheet, typing } from "./keys.tsx";
import { RailToggle, useCompactRail } from "./layout.tsx";
import {
  FloorGlyph,
  TimeGlyph,
  TasksGlyph,
  ObservationsGlyph,
  CodebaseGlyph,
  GitGlyph,
  HumanMark,
  Mark,
  PinGlyph,
} from "./marks.tsx";
import { PlacesNav } from "./places.tsx";
import { When } from "./shell.tsx";
import { openSettings } from "./settings.tsx";
import { go, chooseSplit, openSplit, paths, type Place } from "./route.ts";
import { hangUpTerminal, openTerminal, terminalFacts } from "./terminal.tsx";
import { useGrowing } from "./windowing.ts";
import "./rail.css";
import "./rail-compact.css";

// Each agent followed by the agents it forked or started, in creation order.
export const roster = (state: HostState) => indexOf(state).roster;

const visit = (path: string) => (event: { shiftKey: boolean }) => (event.shiftKey ? openSplit : go)(path);
const teamPath = (name: string) => `/?team=${encodeURIComponent(name)}`;
const indent = (depth: number) => ({ "--agent-indent": `${Math.min(depth, 3) * 12}px` }) as CSSProperties;

export function Pin({ t, pinned }: { t: TrajectoryInfo; pinned: boolean }) {
  const { name } = t;
  return (
    <button
      className="pin"
      aria-pressed={pinned}
      aria-label={`${pinned ? "Unpin" : "Pin"} ${name}`}
      aria-keyshortcuts="p"
      title={`${pinned ? "Unpin" : "Pin"} · p`}
      onClick={() => void togglePin(t)}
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
        <span className="rail-label">Needs you</span>{" "}
        <span className="count" title="Needs you">
          {needs.length}
        </span>
      </h2>
      <div className="need-list">
        {needs.map((need, i) => (
          <button
            key={need.key}
            className="need"
            data-kind={need.kind}
            onClick={need.act}
            title={need.who ? `${need.who} · ${need.what}` : need.what}
          >
            {need.who ? <Mark state={state} name={need.who} size="xs" needs /> : <i className="need-dot" />}
            <span className="who">
              {need.who ??
                ("choice" in need ? viewName(need.choice.path) : need.task !== null ? `task ${need.task}` : "")}
            </span>
            <span className="kind">
              {twice.has(need.who) || "elicitation" in need || "consultation" in need
                ? need.what
                : need.kind.toLowerCase()}
            </span>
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
    decodePreference(localStorage.getItem(personalKey(FOLDS)), booleanMap, {}),
  );
  function setOpen(id: string, open: boolean) {
    const next = { ...decodePreference(localStorage.getItem(personalKey(FOLDS)), booleanMap, {}), [id]: open };
    savePreference(FOLDS, next);
    setFolds(next);
  }
  return [folds, setOpen] as const;
}

function AgentIdentity({ t, pinned, under }: { t: TrajectoryInfo; pinned: boolean; under?: string | undefined }) {
  return (
    <span className="nm">
      <span className="who-name">{t.name}</span>
      {pinned && <PinGlyph on />}
      {t.parent_seq !== null && (
        <span className="from">
          ⑂ {under || t.lifted ? `${t.parent ?? "retired"} ` : ""}#{t.parent_seq}
        </span>
      )}
      {t.lifted && t.parent_seq === null && <span className="from">lifted</span>}
      {under && !t.parent && <span className="from">under {under}</span>}
    </span>
  );
}

function rowStatus(doing: ReturnType<typeof activity>, t: TrajectoryInfo) {
  return doing.needs && t.state !== "running" ? " attn-fact" : doing.failed ? " fail-fact" : "";
}

function AgentRow({
  state,
  t,
  depth,
  fresh,
  current,
  pinned,
  under,
  archived = false,
  snoozed,
  needs,
  archiveReason,
}: {
  state: HostState;
  t: TrajectoryInfo;
  depth: number;
  fresh: number;
  current: boolean;
  pinned: boolean;
  under?: string | undefined;
  archived?: boolean;
  snoozed: number | undefined;
  needs: Need[];
  archiveReason: string | undefined;
}) {
  const now = useNow();
  const live = useContext(Live);
  const doing = activity(state, t, now);
  return (
    <div
      className="agent-row"
      style={indent(depth)}
      data-depth={depth}
      data-pinned={pinned}
      onContextMenu={(event) => {
        if ((event.target as HTMLElement).closest(".row-menu")) return;
        const menu = event.currentTarget.querySelector<HTMLElement>(".row-menu");
        const button = event.currentTarget.querySelector<HTMLElement>(".row-more");
        if (!menu || !button) return;
        event.preventDefault();
        showMenu(menu, button, { x: event.clientX, y: event.clientY });
      }}
    >
      <button
        title={`${t.name} · ${t.cwd}`}
        className="row trajectory"
        draggable
        data-id={t.id}
        data-walk={t.name}
        data-name={t.name}
        data-agent={t.name}
        data-state={t.state}
        data-depth={depth}
        data-fresh={fresh > 0}
        data-snoozed={snoozed !== undefined}
        {...agentFileDrop(t.name, live)}
        data-waiting={doing.ring === "waiting" && t.state === "running"}
        data-interrupted={t.interrupted}
        data-pending={t.pending}
        data-fork={t.parent_seq !== null}
        aria-current={current}
        onClick={visit(paths.trajectory(t.name))}
      >
        <Mark state={state} name={t.name} size={depth ? "sm" : "md"} ring={doing.ring} needs={doing.needs} />
        <span className="who">
          <AgentIdentity t={t} pinned={pinned} under={under} />
          {t.purpose && (
            <span className="purpose" title={t.purpose}>
              {t.purpose}
            </span>
          )}
          <span className={`doing${rowStatus(doing, t)}`}>
            {archived ? "on leave · " : ""}
            {snoozed && "snoozed · "}
            {t.directoryError ? "Directory unavailable" : doing.words}
            {t.pending > 0 && ` · ${t.pending} queued`}
          </span>
        </span>
        <span className="side">
          <span className="cost">{dollars(t.cost)}</span>
          <Unread count={fresh} />
        </span>
      </button>
      <AgentRowMenu
        state={state}
        t={t}
        pinned={pinned}
        archived={archived}
        snoozed={snoozed}
        needs={needs}
        archiveReason={archiveReason}
      />
      <OtherBase state={state} t={t} />
    </div>
  );
}

// A different base is not a lift. Keep the actual origin navigable without
// putting a second copy of either trajectory in the roster.
function OtherBase({ state, t }: { state: HostState; t: TrajectoryInfo }) {
  const parent = indexOf(state).byName.get(t.parent ?? t.started_by ?? "");
  if (!parent || parent.sideThread || parent.cwd === t.cwd) return null;
  return (
    <button
      className="link other-base"
      title={`${parent.name} · ${parent.cwd}`}
      onClick={visit(paths.trajectory(parent.name))}
    >
      ↖{" "}
      <span className="rail-label">
        {t.parent ? "Forked from" : "Started by"} {parent.name}
      </span>
    </button>
  );
}

function AgentRowMenu({
  state,
  t,
  pinned,
  archived,
  snoozed,
  needs,
  archiveReason,
}: {
  state: HostState;
  t: TrajectoryInfo;
  pinned: boolean;
  archived: boolean;
  snoozed: number | undefined;
  needs: Need[];
  archiveReason: string | undefined;
}) {
  const menu = `more-${t.id}`;
  const close = () => document.getElementById(menu)?.hidePopover();
  return (
    <>
      <button className="row-more" popoverTarget={menu} aria-label={`More for ${t.name}`}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
        </svg>
      </button>
      <div
        popover="auto"
        id={menu}
        className="row-menu"
        role="menu"
        onToggle={(event) => {
          if (event.newState === "closed") clearMenuPoint(event.currentTarget);
        }}
      >
        <AgentMenuItems
          state={state}
          t={t}
          pinned={pinned}
          archived={archived}
          snoozed={snoozed}
          needs={needs}
          archiveReason={archiveReason}
          close={close}
        />
      </div>
    </>
  );
}

function rollupCounts(below: TrajectoryInfo[], tiers: Tiers, needs: Need[]) {
  const working = below.filter((x) => x.state === "running").length;
  const quiet = below.filter((x) => tiers.quiet.has(x.name)).length;
  const idle = below.length - working - quiet;
  const names = new Set(below.map((x) => x.name));
  const asks = needs.filter((need) =>
    names.has(need.who ?? ("choice" in need ? need.choice.agent : null) ?? ""),
  ).length;
  const unread = below.reduce((sum, x) => sum + (tiers.unseen.get(x.name) ?? 0), 0);
  const spend = below.reduce((sum, x) => sum + x.cost, 0);
  const summary = `${below.length} agents, ${working} working, ${idle} active idle, ${quiet} quiet, ${unread} new, ${asks} asks`;
  return { working, quiet, idle, asks, unread, spend, summary };
}

// What a subtree holds, counted: how many work, how many are quiet, a saffron mark when any asks, and its spend.
const foldLabel = (forced: boolean, open: boolean) => (forced ? "Open for the current agent" : open ? "Fold" : "Open");

function RollUp({
  t,
  below,
  tiers,
  needs,
  open,
  forced,
  depth,
  onToggle,
}: {
  t: TrajectoryInfo;
  below: TrajectoryInfo[];
  tiers: Tiers;
  needs: Need[];
  open: boolean;
  forced: boolean;
  depth: number;
  onToggle: () => void;
}) {
  const { working, quiet, idle, asks, unread, spend, summary } = rollupCounts(below, tiers, needs);
  return (
    <div className="rollup" style={indent(depth)} data-name={t.name}>
      <button
        className="fold"
        aria-expanded={open}
        disabled={forced}
        aria-label={`${foldLabel(forced, open)} the agents under ${t.name}: ${summary}`}
        title={`${summary} · ${dollars(spend)}${forced ? " · Open for the current agent" : ""}`}
        onClick={onToggle}
      >
        <span className="chev" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <span className="branch-size">
          {below.length} {below.length === 1 ? "agent" : "agents"}
        </span>
        {unread > 0 && <Unread count={unread} />}
        {asks > 0 && (
          <span className="rollup-asks attn-fact" title={`${asks} asks`}>
            <i className="need-dot" />
            <span className="rail-label">{asks}</span>
          </span>
        )}
        {working > 0 && <span>{working} working</span>}
        {idle > 0 && <span>{idle} idle</span>}
        {quiet > 0 && <span>{quiet} quiet</span>}
      </button>
      {depth === 0 && (
        <button
          className="link team"
          aria-label={`Team under ${t.name}`}
          title={`Team under ${t.name}`}
          onClick={visit(teamPath(t.name))}
        >
          <span className="rail-label">team</span>
          <span className="rail-symbol" aria-hidden="true">
            ⑂
          </span>
        </button>
      )}
    </div>
  );
}

// The quiet agents of an open subtree, on one wrapping line of marks and names.
function QuietLine({ state, agents, depth }: { state: HostState; agents: TrajectoryInfo[]; depth: number }) {
  const live = useContext(Live);
  return (
    <p className="quiet-line" style={indent(depth)}>
      {agents.map((t) => (
        <button
          key={t.name}
          className="chip"
          title={`${t.name} · ${t.cwd}`}
          draggable
          data-id={t.id}
          data-walk={t.name}
          data-name={t.name}
          data-agent={t.name}
          {...agentFileDrop(t.name, live)}
          onClick={visit(paths.trajectory(t.name))}
        >
          <Mark state={state} name={t.name} size="xs" />
          <span className="rail-label">
            {t.parent && <span className="from">⑂ </span>}
            {t.name}
          </span>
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
  settled: (state, _, t) => ["settled", "finished", "cancelled"].includes(activity(state, t, 0).word),
  snoozed: (_, tiers, t) => tiers.snoozed.has(t.name),
  quiet: (_, tiers, t) => tiers.quiet.has(t.name),
  done: (_, tiers, t) => archived(tiers, t),
  leave: (_, tiers, t) => archived(tiers, t),
  archived: (_, tiers, t) => archived(tiers, t),
};

// Each word matches the start of a name or of a word of the purpose, or a state once only one state word starts with it.
function matches(state: HostState, tiers: Tiers, t: TrajectoryInfo, words: string[]) {
  return words.every((word) => {
    if (word.includes("/")) return t.cwd.toLowerCase().includes(word);
    const states = Object.entries(STATES).filter(([name]) => name.startsWith(word));
    const named = [t.name, ...(t.purpose ?? "").split(/\W+/)].some((part) => part.toLowerCase().startsWith(word));
    const [match] = states;
    return named || (states.length === 1 && match !== undefined && match[1](state, tiers, t));
  });
}

// The agents that have something new, in the floor's order of need.
function hasUnread(t: TrajectoryInfo, tiers: Tiers) {
  return (tiers.unseen.get(t.name) ?? 0) > 0 && !tiers.done.has(t.name) && !tiers.snoozed.has(t.name);
}

function unreadOf(state: HostState, tiers: Tiers) {
  const { order } = indexOf(state);
  return roster(state)
    .map(({ t }) => t)
    .filter((t) => hasUnread(t, tiers))
    .sort((a, b) => needOf(state, a) - needOf(state, b) || order.get(a.name)! - order.get(b.name)!);
}

// The shared roster projection. Rollups represent a folded branch, not another agent mark.
type RosterItem =
  | { kind: "row"; t: TrajectoryInfo; depth: number; under?: string | undefined }
  | { kind: "rollup"; t: TrajectoryInfo; depth: number; sub: TrajectoryInfo[]; open: boolean; forced: boolean }
  | { kind: "quiet"; t: TrajectoryInfo; depth: number; agents: TrajectoryInfo[] };

function visibleAncestors(current: TrajectoryInfo | undefined, byName: Map<string, TrajectoryInfo>) {
  const above = new Set<string>();
  if (current)
    for (
      let up = byName.get(originOf(current) ?? "");
      up && up.cwd === current.cwd;
      up = byName.get(originOf(up) ?? "")
    )
      above.add(up.name);
  return above;
}

function agentTree(
  state: HostState,
  place: Place,
  tiers: Tiers,
  folds: Record<string, boolean>,
  filter: string,
  order: ReturnType<typeof useRailOrder>,
) {
  const pins = pinsOf(state);
  const { byName, primaryKids: tree } = indexOf(state);
  const shown = primaryAgents(state)
    .filter((t) => !tiers.done.has(t.name))
    .sort(order.compare);
  const current = place.view === "trajectory" ? byName.get(place.name) : undefined;
  const kids = (name: string) =>
    (tree.get(name) ?? [])
      .filter((t) => !tiers.done.has(t.name) && t.cwd === byName.get(name)?.cwd)
      .sort(order.compare);
  const subtrees = new Map<string, TrajectoryInfo[]>();
  const below = (name: string): TrajectoryInfo[] =>
    subtrees.get(name) ??
    (subtrees.set(
      name,
      kids(name).flatMap((k) => [k, ...below(k.name)]),
    ),
    subtrees.get(name)!);
  const active = (t: TrajectoryInfo) => !tiers.quiet.has(t.name) || pins.has(t.name);
  const above = visibleAncestors(current, byName);
  const isOpen = (t: TrajectoryInfo) =>
    above.has(t.name) ||
    (folds[t.id] ??
      (below(t.name).some((x) => pins.has(x.name)) || (below(t.name).length < 5 && below(t.name).some(active))));
  const asRow = (t: TrajectoryInfo) =>
    active(t) ||
    tiers.snoozed.has(t.name) ||
    t === current ||
    above.has(t.name) ||
    below(t.name).some(active) ||
    folds[t.id] !== undefined ||
    below(t.name).some((x) => folds[x.id] !== undefined);
  function node(t: TrajectoryInfo, depth: number): RosterItem[] {
    const sub = below(t.name);
    const out: RosterItem[] = [{ kind: "row", t, depth }];
    if (!sub.length) return out;
    const open = isOpen(t);
    out.push({ kind: "rollup", t, depth, sub, open, forced: above.has(t.name) });
    if (!open) return out;
    const direct = kids(t.name);
    out.push(...direct.filter(asRow).flatMap((k) => node(k, depth + 1)));
    const chips = direct.filter((k) => !asRow(k)).flatMap((k) => [k, ...below(k.name)]);
    if (chips.length) out.push({ kind: "quiet", t, depth: depth + 1, agents: chips });
    return out;
  }

  const words = agentFilterWords(filter);
  const found = words.length ? roster(state).filter(({ t }) => matches(state, tiers, t, words)) : [];
  const children = new Set(shown.flatMap((t) => kids(t.name).map((child) => child.name)));
  const rows: RosterItem[] = words.length
    ? found.map(({ t }) => ({ kind: "row", t, depth: 0, under: topOf(state, t)?.name }))
    : shown.filter((t) => !children.has(t.name)).flatMap((t) => node(t, 0));
  return {
    order,
    shown,
    current,
    below,
    isOpen,
    found,
    rows,
    filtering: words.length > 0,
    count: words.length ? found.length : shown.length,
  };
}

type AgentTree = ReturnType<typeof agentTree>;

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

function nextUnread(
  event: Pick<KeyboardEvent, "preventDefault">,
  state: HostState,
  tiers: Tiers,
  current: TrajectoryInfo | undefined,
) {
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
  needs: Need[],
) {
  useEffect(() => {
    function modifiedKey(event: KeyboardEvent) {
      if (event.altKey && (event.code === "ArrowUp" || event.code === "ArrowDown")) walkAgent(event, current);
      else if (event.altKey && (event.code === "ArrowLeft" || event.code === "ArrowRight") && current) {
        foldAgent(event, current, below(current.name).length > 0, isOpen, setOpen);
      }
    }
    const registerFilter = place.view === "tasks" || (place.view === "observations" && place.id === undefined);
    function plainKey(event: KeyboardEvent) {
      switch (event.key) {
        case "f":
          if (!registerFilter) {
            event.preventDefault();
            askFilter();
          }
          break;
        case "p":
        case "d": {
          const name = focusedAgent(event, current);
          const t = state.trajectories.find((t) => t.name === name);
          if (!t) break;
          event.preventDefault();
          if (event.key === "p") void togglePin(t);
          else if (archived(tiers, t)) notDone(t.id);
          else void archiveAgent(state, t.name, needs);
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

function SearchGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="6.5" cy="6.5" r="4" />
      <path d="m9.5 9.5 4 4" />
    </svg>
  );
}

type RailModel = { state: HostState; tiers: Tiers; tree: AgentTree };

function RosterHeading({ model, compact }: { model: RailModel | null; compact: boolean }) {
  const suggested = useViewRoot();
  return (
    <h2 className="label sec-h">
      <span className="rail-label">Agents</span>{" "}
      <span className="count" title={model?.tree.filtering ? "Matching agents" : "Agents in the roster"}>
        {model?.tree.count}
      </span>
      {model &&
        !compact &&
        roster(model.state).some(({ t }) => t !== model.tree.current && hasUnread(t, model.tiers)) && (
          <button
            className="next-unread"
            aria-label="Next unread agent"
            aria-keyshortcuts="u"
            title="Next unread agent · u"
            onClick={(event) => nextUnread(event, model.state, model.tiers, model.tree.current)}
          >
            Next unread <Kbd of={KEYS.anywhere.unread} />
          </button>
        )}
      <button
        className="add"
        onClick={() => startAgentIn({ suggested })}
        aria-label="Start an agent"
        title="Start an agent"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 2v12M2 8h12" />
        </svg>
        <span className="rail-label">New</span>
      </button>
    </h2>
  );
}

type DirectoryRow = {
  kind: "directory";
  cwd: string;
  label: string;
  agents: TrajectoryInfo[];
  open: boolean;
  forced: boolean;
};

// Keep the roster flat for progressive rendering and keyboard navigation. Only
// cut edges here, in the rail projection; the underlying team tree is intact.
function groupRows(tree: AgentTree, folds: Record<string, boolean>): (RosterItem | DirectoryRow)[] {
  const shown = tree.filtering ? tree.found.map(({ t }) => t) : tree.shown;
  const groups = Map.groupBy(shown, (t) => t.cwd);
  const bases = new Set([...tree.shown.map((t) => t.cwd), ...groups.keys()]);
  if (bases.size < 2) return tree.rows;
  const rows = Map.groupBy(tree.rows, ({ t }) => t.cwd);
  const basename = (cwd: string) => cwd.split("/").at(-1) || "/";
  const names = Map.groupBy(bases, basename);
  const out: (RosterItem | DirectoryRow)[] = [];
  const forceOpen = (cwd: string) => tree.filtering || tree.current?.cwd === cwd;
  for (const [cwd, agents] of groups) {
    const forced = forceOpen(cwd);
    const open = forced || (folds[cwd] ?? true);
    const name = basename(cwd);
    const label = names.get(name)!.length === 1 ? name : cwd;
    out.push({ kind: "directory", cwd, label, agents, open, forced });
    if (open) out.push(...(rows.get(cwd) ?? []));
  }
  return out;
}

function DirectoryHeading({
  item,
  tiers,
  needs,
  toggle,
}: {
  item: DirectoryRow;
  tiers: Tiers;
  needs: Need[];
  toggle: () => void;
}) {
  const { cwd, label, agents, open, forced } = item;
  const { working, asks, unread, summary } = rollupCounts(agents, tiers, needs);
  const blocked = agents.filter((t) => t.directoryError).length;
  return (
    <div className="directory-heading">
      <button
        aria-label={`${open ? "Fold" : "Open"} directory ${cwd}: ${summary}`}
        aria-expanded={open}
        disabled={forced}
        title={`${cwd} · ${summary}`}
        onClick={toggle}
      >
        {open ? "▾" : "▸"}
        <span className="rail-label">{label}</span>
        {!open && (
          <>
            {asks > 0 && <span className="attn-fact">{asks} asks</span>}
            {blocked > 0 && <span className="fail-fact">{blocked} blocked</span>}
            <Unread count={unread} />
            {working > 0 && <span>{working} working</span>}
          </>
        )}
      </button>
      <button title={`New agent in ${cwd}`} aria-label={`New agent in ${cwd}`} onClick={() => startAgentIn({ cwd })}>
        +
      </button>
    </div>
  );
}

function Agents({
  state,
  place,
  tiers,
  needs,
  filter,
  setFilter,
  tree,
  setOpen,
  compact,
}: {
  state: HostState;
  place: Place;
  tiers: Tiers;
  needs: Need[];
  filter: string;
  setFilter: (filter: string) => void;
  tree: AgentTree;
  setOpen: (id: string, open: boolean) => void;
  compact: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const { current, below, isOpen, found, filtering } = tree;
  const directoryKey = personalKey("apple-pi-directory-folds");
  const readFolds = () => decodePreference(localStorage.getItem(directoryKey), booleanMap, {});
  const [directories, setDirectories] = useState(readFolds);
  const rows = groupRows(tree, directories);
  function toggleDirectory(item: DirectoryRow) {
    const next = { ...readFolds(), [item.cwd]: !item.open };
    localStorage.setItem(directoryKey, JSON.stringify(next));
    setDirectories(next);
  }
  const drag = useRailDrag(state, filtering, tree.order);
  const archiveReasons = manualArchiveBlockReasons(state, new Set(), choicesOf(needs));
  function askFilter() {
    if (compact && !search.current?.matches(":popover-open")) filterButton.current?.click();
    field.current?.focus();
  }
  useAgentKeys(state, place, tiers, current, below, isOpen, setOpen, askFilter, needs);

  function renderItem(item: RosterItem | DirectoryRow) {
    if (item.kind === "directory")
      return (
        <DirectoryHeading
          key={`directory:${item.cwd}`}
          item={item}
          needs={needs}
          tiers={tiers}
          toggle={() => toggleDirectory(item)}
        />
      );
    const { t, depth } = item;
    if (item.kind === "quiet")
      return <QuietLine key={`${t.name} quiet`} state={state} agents={item.agents} depth={depth} />;
    if (item.kind === "rollup")
      return (
        <RollUp
          key={`${t.name} rollup`}
          t={t}
          below={item.sub}
          tiers={tiers}
          needs={needs}
          open={item.open}
          forced={item.forced}
          depth={depth}
          onToggle={() => setOpen(t.id, !item.open)}
        />
      );
    return (
      <AgentRow
        key={t.name}
        state={state}
        t={t}
        depth={depth}
        fresh={tiers.unseen.get(t.name) ?? 0}
        current={t === current}
        pinned={Boolean(t.pinned)}
        under={item.under}
        snoozed={tiers.snoozed.get(t.name)}
        archived={archived(tiers, t)}
        needs={needs}
        archiveReason={archiveReasons.get(t.name)}
      />
    );
  }
  const { marker, drawn } = useGrowing<HTMLParagraphElement>(rows.length);
  return (
    <>
      <div className="roster-tools">
        <RosterHeading compact={compact} model={{ state, tiers, tree }} />
        {compact && (
          <button
            ref={filterButton}
            className="compact-filter"
            data-filtering={filtering || undefined}
            popoverTarget="rail-filter"
            aria-label="Filter agents"
            title="Filter agents · f"
          >
            <SearchGlyph />
          </button>
        )}
        <div className="agent-filter" id="rail-filter" ref={search} popover={compact ? "auto" : undefined}>
          <div className="filter">
            <SearchGlyph />
            <input
              ref={field}
              type="search"
              placeholder="Filter agents or /path"
              aria-label="Filter agents"
              value={filter}
              onChange={(event) => {
                const roster = event.currentTarget.closest(".roster");
                if (roster && roster.getBoundingClientRect().top < roster.parentElement!.getBoundingClientRect().top) {
                  roster.scrollIntoView({ block: "start" });
                }
                setFilter(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setFilter("");
                  if (compact) search.current?.hidePopover();
                  else event.currentTarget.blur();
                }
                if (event.key === "Enter" && found[0]) {
                  if (compact) search.current?.hidePopover();
                  visit(paths.trajectory(found[0].t.name))(event);
                }
              }}
              autoComplete="off"
              spellCheck={false}
            />
            {filter ? (
              <button
                type="button"
                className="filter-clear"
                aria-label="Clear agent filter"
                onClick={() => (setFilter(""), field.current?.focus())}
              >
                <span aria-hidden="true">×</span>
              </button>
            ) : (
              <Kbd of={KEYS.rail.filter} />
            )}
          </div>
        </div>
      </div>
      <div className="agents" onDragStart={drag}>
        {rows.slice(0, drawn).map(renderItem)}
        {drawn < rows.length && <p ref={marker} />}
        {filtering && found.length === 0 && (
          <p className="empty" role="status">
            No matching agents
          </p>
        )}
      </div>
    </>
  );
}

function RailMenu({
  menu,
  label,
  children,
}: {
  menu: React.RefObject<HTMLDivElement | null>;
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      ref={menu}
      popover="auto"
      className="row-menu process-menu"
      role="menu"
      aria-label={label}
      onToggle={(event) => {
        if (event.newState === "closed") clearMenuPoint(event.currentTarget);
      }}
    >
      {children}
    </div>
  );
}

function CommandRow({ c, now, lost }: { c: HostState["commands"][number]; now: number; lost: boolean }) {
  const menu = useRef<HTMLDivElement>(null);
  const cancel = () => api.cancelCommand(c.id);
  return (
    <>
      <div
        className="proc command"
        data-state={c.state}
        title={c.command}
        onContextMenu={(event) => {
          event.preventDefault();
          showMenu(menu.current!, event.currentTarget, { x: event.clientX, y: event.clientY });
        }}
      >
        <span className={`g ${c.state === "queued" ? "queue" : c.steer_lines ? "watch" : "run"}`} />
        <code className="c" id={`rail-command-${c.id}`}>
          {c.command}
        </code>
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
          aria-describedby={`rail-command-${c.id}`}
          onClick={cancel}
        >
          <span className="rail-label">Cancel</span>
          <span className="rail-symbol" aria-hidden="true">
            ×
          </span>
        </button>
      </div>
      <RailMenu menu={menu} label={`Actions for command ${c.id}`}>
        <button role="menuitem" disabled={lost} onClick={() => (menu.current!.hidePopover(), cancel())}>
          <span>Cancel command</span>
        </button>
      </RailMenu>
    </>
  );
}

function TerminalRow({ t, place, lost }: { t: HostState["terminals"][number]; place: Place; lost: boolean }) {
  const menu = useRef<HTMLDivElement>(null);
  const path = paths.terminal(t.id);
  return (
    <>
      <button
        className="proc terminal"
        aria-label={`Terminal: ${t.foreground}`}
        title={`${t.foreground} · ${terminalFacts(t)}`}
        aria-current={place.view === "terminal" && place.id === t.id}
        onClick={visit(path)}
        onContextMenu={(event) => {
          event.preventDefault();
          showMenu(menu.current!, event.currentTarget, { x: event.clientX, y: event.clientY });
        }}
      >
        <span className={`g pty${t.private ? " private" : ""}`} />
        <svg className="rail-symbol" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 3h12v10H2zM4.5 5.5l2 2-2 2m3.5 0h3.5" />
        </svg>
        <code className="c">{t.foreground}</code>
        <span className="x">
          {t.cols}×{t.rows}
        </span>
        <span className="m">{terminalFacts(t)}</span>
      </button>
      <RailMenu menu={menu} label={`Actions for terminal ${t.id.slice(0, 8)}`}>
        <button role="menuitem" onClick={() => (menu.current!.hidePopover(), go(path))}>
          <span>Open terminal</span>
        </button>
        <button role="menuitem" onClick={() => (menu.current!.hidePopover(), openSplit(path))}>
          <span>Open in split</span>
        </button>
        <button role="menuitem" disabled={lost} onClick={() => (menu.current!.hidePopover(), hangUpTerminal(t.id))}>
          <span>Hang up</span>
        </button>
      </RailMenu>
    </>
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
  const root = useViewRoot();
  async function newTerminal() {
    const id = await openTerminal(root);
    if (id) go(paths.terminal(id));
  }
  return (
    <section className="machine" aria-label="Machine">
      <h2 className="label sec-h">
        <span className="rail-label">Machine</span>
        <span className="count cwd">
          <Path value={root} />
        </span>
        <button className="add" aria-label="Open terminal" title={`Open terminal in ${root}`} onClick={newTerminal}>
          <span className="rail-label">+</span>
          <svg className="rail-symbol" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 3h12v10H2zM8 5v6M5 8h6" />
          </svg>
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
            <button
              className="owner-h"
              aria-expanded={shown}
              title={`${owner === "human" ? "you" : owner}: ${counts}`}
              onClick={() => setOpen({ ...open, [owner]: !shown })}
            >
              <span className="chev" aria-hidden="true">
                {shown ? "▾" : "▸"}
              </span>
              <OwnerMark state={state} owner={owner} />
              <span className="nm">{owner === "human" ? "you" : owner}</span>
              <span className="n">{counts}</span>
            </button>
            {shown && commands.map((c) => <CommandRow key={c.id} c={c} now={now} lost={lost} />)}
            {shown && terminals.map((t) => <TerminalRow key={t.id} t={t} place={place} lost={lost} />)}
          </div>
        );
      })}
    </section>
  );
}

function SplitGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1.5 2.5h13v11h-13zM7 2.5v11M9 8h3.5m-2-2 2 2-2 2" />
    </svg>
  );
}

function Destination({
  title,
  path,
  current,
  id,
  children,
}: {
  title: string;
  path: string;
  current: boolean;
  id?: string;
  children: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const split = () => openSplit(path);
  return (
    <div className="destination">
      <button
        className="row go"
        data-place={id}
        title={title}
        aria-current={current}
        onClick={visit(path)}
        onContextMenu={(event) => {
          event.preventDefault();
          showMenu(menu.current!, event.currentTarget, { x: event.clientX, y: event.clientY });
        }}
      >
        {children}
      </button>
      <button
        className="destination-split"
        aria-label={`Open ${title} in split`}
        title={`Open ${title} in split · Shift-click`}
        onClick={split}
      >
        <SplitGlyph />
      </button>
      <RailMenu menu={menu} label={`Actions for ${title}`}>
        <button role="menuitem" onClick={() => (menu.current!.hidePopover(), split())}>
          <span>Open in split</span> <small aria-hidden="true">Shift-click</small>
        </button>
      </RailMenu>
    </div>
  );
}

// The workspace's places: the floor, time and the tasks, then the views agents made for the whole workspace.
function Navigation({ state, place, needs }: { state?: HostState | undefined; place: Place; needs: Need[] }) {
  const root = useViewRoot();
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
      <Destination title="Floor" path={paths.floor} current={place.view === "floor"}>
        <FloorGlyph />
        <span className="rail-label">Floor</span>
      </Destination>
      <Destination title="Time" path={paths.timeline()} current={place.view === "timeline"}>
        <TimeGlyph />
        <span className="rail-label">Time</span>
      </Destination>
      <Destination
        title="Tasks"
        path={paths.tasks}
        current={place.view === "tasks" || place.view === "task"}
        id="tasks"
      >
        <TasksGlyph />
        <span className="rail-label">Tasks</span>
        {asks && <i className="need-dot" />}
        <span className="tasks-access">
          {open.length > 0 && <span className="count">{open.length}</span>}
          <span aria-hidden="true">
            <Kbd of={KEYS.anywhere.tasks} />
          </span>
        </span>
      </Destination>
      {state?.team && (
        <Destination title="Team" path={paths.team()} current={place.view === "team"} id="team">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="6" cy="5" r="2.5" />
            <path d="M1.5 14v-1a4.5 4.5 0 0 1 9 0v1M10 3a2.5 2.5 0 1 1 0 5m1 1q3.5 0 3.5 5" />
          </svg>
          <span className="rail-label">Team</span>
        </Destination>
      )}
      <Destination title="Observations" path={paths.observations()} current={place.view === "observations"}>
        <ObservationsGlyph />
        <span className="rail-label">Observations</span>
      </Destination>
      <Destination
        title="Codebase"
        path={projectPath(paths.codebase, root)}
        current={place.view === "codebase"}
        id="codebase"
      >
        <CodebaseGlyph />
        <span className="rail-label">Codebase</span>
      </Destination>
      <Destination title="Git changes" path={projectPath(paths.changes, root)} current={place.view === "changes"}>
        <GitGlyph />
        <span className="rail-label">Git changes</span>
      </Destination>
      <button className="row go" title="Split right" onClick={chooseSplit}>
        <SplitGlyph />
        <span className="rail-label">Split right</span>
      </button>
      <div className="agent-places">
        <PlacesNav />
      </div>
    </section>
  );
}

function RailDrawer({
  compact,
  state,
  place,
  needs,
  model,
  filter,
  setFilter,
  setOpen,
}: {
  compact: boolean;
  state: HostState | undefined;
  place: Place;
  needs: Need[];
  model: RailModel | null;
  filter: string;
  setFilter: (filter: string) => void;
  setOpen: (id: string, open: boolean) => void;
}) {
  return (
    <div id="drawer" className="drawer" popover="auto">
      <nav className={compact ? "rail rail-strip" : "rail"} aria-label="Places">
        <div className="rail-scroll">
          <Navigation state={state} place={place} needs={needs} />
          {state && <NeedsYou state={state} needs={needs} />}

          <section className="roster">
            {!model && <RosterHeading compact={compact} model={null} />}
            {model && (
              <Agents
                {...model}
                place={place}
                needs={needs}
                filter={filter}
                setFilter={setFilter}
                setOpen={setOpen}
                compact={compact}
              />
            )}
          </section>

          {state && <Machine state={state} place={place} />}
        </div>
        <div className="keys">
          {model && <AgentLibrary state={model.state} tiers={model.tiers} />}
          <div className="rail-utilities">
            {state && (
              <button className="settings-open" aria-label="Settings" onClick={openSettings} title="Settings">
                <span className="rail-label">Settings</span>
                <svg className="rail-symbol" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M2.5 4h11m-11 4h11m-11 4h11M6 2.5v3m4.5 1v3m-5 1v3" />
                </svg>
              </button>
            )}
            <button
              type="button"
              className="key-sheet-open key-hint"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts"
              onClick={(event) => {
                // WebKit doesn't focus a clicked button before the dialog records its opener.
                event.currentTarget.focus({ preventScroll: true });
                openKeySheet();
              }}
            >
              <Kbd of={KEYS.anywhere.help} />
            </button>
            <RailToggle compact={compact} />
          </div>
        </div>
      </nav>
    </div>
  );
}

export function Rail({ state, place, needs }: { state?: HostState | undefined; place: Place; needs: Need[] }) {
  const tiers = useTiers(state, needs);
  const [filter, setFilter] = useState("");
  const [folds, setOpen] = useFolds();
  const compact = useCompactRail();
  const order = useRailOrder();
  const model = state && tiers ? { state, tiers, tree: agentTree(state, place, tiers, folds, filter, order) } : null;
  return (
    <RailDrawer
      compact={compact}
      state={state}
      place={place}
      needs={needs}
      model={model}
      filter={filter}
      setFilter={setFilter}
      setOpen={setOpen}
    />
  );
}
