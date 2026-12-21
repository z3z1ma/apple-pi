import { useDirectory } from "./remote-directory.tsx";
import { useDesktopTabs } from "./desktop-driver.ts";
import { isLocalId } from "./local-browser.tsx";
import { CatchUpSummary } from "./catch-up-mark.ts";
import { canReadUnderstanding, session as viewer } from "./identity.ts";
import { projectDestination, projectPath, useViewRoot } from "./view-root.ts";
// The left rail: the workspace's places, what waits for the human, the agents as a tree by origin, and the machine's
// live commands, terminals and browsers. Default order is creation order, each agent under the one that forked or started it; nothing
// re-sorts on activity. Large and quiet subtrees fold to one line that counts their descendants; archived agents leave
// the tree for the searchable archive at the foot.
import { Fragment, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import * as api from "./api.ts";
import { clearMenuPoint, onMenuKeys, showMenu } from "./context-menu.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import {
  archiveAgent,
  choicesOf,
  isArchived as archived,
  notDone,
  togglePin,
  pinsOf,
  useTiers,
  useDeferredNeeds,
  type Need,
  type Tiers,
} from "./attention.ts";
import { manualArchiveBlockReasons } from "./archive-policy.ts";
import { AgentIdentity, Unread, rowStatus, BranchFacts } from "./rail-facts.tsx";
export { Unread };
import { useAllNeeds } from "./network-needs.ts";
import { useOwners } from "./owner-snapshots.tsx";
import { useRemoteAction } from "./remote-menu.tsx";
import { useAdvance, focusOnArrival } from "./network-keys.ts";
import { nextUnread, visitUnread } from "./unread.ts";
import { DescendantActions } from "./descendant-actions.tsx";
import { AgentMenuItems, AgentMenuTrigger, agentContextMenu, agentMenuKey } from "./agent-menu.tsx";
import { AgentLibrary, agentFilterWords } from "./agent-library.tsx";
import { Sections, SectionToggle, useSection, useSections, useRailHandles, useRailList } from "./rail-layout.tsx";
import { visitAgent } from "./rail-visit.ts";
import { useRailFolds } from "./rail-folds.ts";
import { activity, dollars, elapsed, indexOf, Live, originOf, primaryAgents, topOf, useNow } from "./facts.ts";

import { startAgentIn, writeTo } from "./composer.tsx";
import { directoryLabels } from "./remote-roster.ts";
import { MachineContents, useRemoteRail } from "./remote-rail.tsx";
import { chooseMachine } from "./remote-start.tsx";
import { useRailDrag, useRailOrder } from "./rail-drag.ts";
import { agentFileDrop } from "./rail-drop.ts";
import { Path, viewName } from "./instruments.tsx";
import { Kbd, KEYS, openKeySheet, typing } from "./keys.tsx";
import { RailToggle, useCompactRail } from "./layout.tsx";
import {
  CatchUpGlyph,
  SplitGlyph,
  TimeGlyph,
  TasksGlyph,
  NucleusGlyph,
  DecisionsGlyph,
  SupervisorGlyph,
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
import { closeBrowser, openBrowser } from "./browser.tsx";
import { hangUpTerminal, openTerminal, terminalFacts } from "./terminal.tsx";
import { useGrowing } from "./windowing.ts";
import "./rail.css";
import "./rail-compact.css";

// Each agent followed by the agents it forked or started, in creation order.
export const roster = (state: HostState) => indexOf(state).roster;

const visit = (path: string) => (event: { shiftKey: boolean }) => (event.shiftKey ? openSplit : go)(path);
const teamPath = (name: string) => `${paths.floor}?team=${encodeURIComponent(name)}`;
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

function needSummary(need: Need, expanded: boolean, deferred: boolean) {
  const what = expanded || "elicitation" in need || "consultation" in need ? need.what : need.kind.toLowerCase();
  return deferred ? `Deferred · ${what}` : what;
}

function NeedsYou({ state, needs: local }: { state: HostState; needs: Need[] }) {
  const needs = useAllNeeds(local);
  const deferred = useDeferredNeeds(needs);
  const { expanded } = useSection("needs");
  const active = useRailHandles(
    "needs",
    needs.filter((n) => !deferred.has(n.key)),
    (n) => n.key,
  );
  const later = useRailHandles(
    "deferred",
    needs.filter((n) => deferred.has(n.key)),
    (n) => n.key,
  );
  if (!needs.length) return null;
  const twice = new Set(needs.map((need) => need.who).filter((who, i, all) => who && all.indexOf(who) !== i));
  return (
    <section className="needs" aria-label="Needs you">
      <h2 className="label sec-h">
        <SectionToggle section="needs">
          <span className="count" title="Needs you">
            {needs.length}
          </span>
        </SectionToggle>
      </h2>
      {expanded && (
        <div className="need-list">
          {needs.map((need, i) => (
            <button
              key={need.key}
              className="need"
              {...(deferred.has(need.key) ? later : active)(need)}
              data-kind={need.kind}
              onClick={need.act}
              title={need.who ? `${need.who} · ${need.what}` : need.what}
            >
              {need.who ? <Mark state={state} name={need.who} size="xs" needs /> : <i className="need-dot" />}
              <span className="who">
                {need.who ??
                  ("choice" in need ? viewName(need.choice.path) : need.task !== null ? `task ${need.task}` : "")}
              </span>
              <span className="kind">{needSummary(need, twice.has(need.who), deferred.has(need.key))}</span>
              <When at={need.at} />
              {i === 0 && <Kbd of={KEYS.anywhere.needs} />}
            </button>
          ))}
        </div>
      )}
    </section>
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
      onContextMenu={agentContextMenu}
      onKeyDown={agentMenuKey}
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
        onClick={visitAgent(paths.trajectory(t.name), t.id)}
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

// A different base is not a detachment. Keep the actual origin navigable without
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
  return (
    <AgentMenuTrigger name={t.name} id={t.id}>
      {(close) => (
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
      )}
    </AgentMenuTrigger>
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
function RollUp({
  state,
  t,
  below,
  tiers,
  needs,
  open,
  here,
  depth,
  onToggle,
}: {
  state: HostState;
  t: TrajectoryInfo;
  below: TrajectoryInfo[];
  tiers: Tiers;
  needs: Need[];
  open: boolean;
  here: boolean;
  depth: number;
  onToggle: () => void;
}) {
  const { working, quiet, idle, asks, unread, spend, summary } = rollupCounts(below, tiers, needs);
  return (
    <div
      onContextMenu={agentContextMenu}
      onKeyDown={agentMenuKey}
      className="rollup"
      data-here={here && !open}
      style={indent(depth)}
      data-name={t.name}
    >
      <button
        className="fold"
        aria-expanded={open}
        aria-label={`${open ? "Fold" : "Open"} the agents under ${t.name}: ${summary}`}
        title={`${summary} · ${dollars(spend)}${here && !open ? " · Contains current agent" : ""}`}
        onClick={onToggle}
      >
        <span className="chev" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <BranchFacts count={below.length} working={working} idle={idle} quiet={quiet} asks={asks} unread={unread} />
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
      <DescendantActions menu state={state} lead={t} tiers={tiers} needs={needs} />
    </div>
  );
}

// The quiet agents of an open subtree, on one wrapping line of marks and names.
function QuietLine({ state, agents, depth }: { state: HostState; agents: TrajectoryInfo[]; depth: number }) {
  const live = useContext(Live);
  // Opening the record promotes a chip to a row, moving it out from under the second click.
  const pending = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pending.current), []);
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
          onClick={(event) => {
            window.clearTimeout(pending.current);
            const record = paths.trajectory(t.name);
            if (event.shiftKey || !event.detail) return visit(record)(event);
            if (event.detail === 2) return go(paths.nucleus(t.id));
            const from = location.href;
            pending.current = window.setTimeout(() => {
              if (location.href === from) go(record);
            }, 300);
          }}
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
    if (state.network && ["mine", "local", state.host.hostname.toLowerCase()].includes(word)) return true;
    if (word.includes("/")) return t.cwd.toLowerCase().includes(word);
    const states = Object.entries(STATES).filter(([name]) => name.startsWith(word));
    const named = [t.name, ...(t.purpose ?? "").split(/\W+/)].some((part) => part.toLowerCase().startsWith(word));
    const [match] = states;
    return named || (states.length === 1 && match !== undefined && match[1](state, tiers, t));
  });
}

// The shared roster projection. Rollups represent a folded branch, not another agent mark.
type RosterItem =
  | { kind: "row"; t: TrajectoryInfo; depth: number; under?: string | undefined }
  | { kind: "rollup"; t: TrajectoryInfo; depth: number; sub: TrajectoryInfo[]; open: boolean; here: boolean }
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
  { saved: folds, open }: ReturnType<typeof useRailFolds>,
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
    open(
      t.id,
      above.has(t.name),
      below(t.name).some((x) => pins.has(x.name)) || (below(t.name).length < 5 && below(t.name).some(active)),
    );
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
    out.push({ kind: "rollup", t, depth, sub, open, here: above.has(t.name) });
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
function walkAgent(event: KeyboardEvent, place: Place) {
  event.preventDefault();
  const rows = document.querySelectorAll<HTMLElement>(
    '.rail .agents:not([data-folded="true"]) :is([data-walk],[data-address])',
  );
  const routes = [...rows].map(({ dataset }) =>
    dataset.address ? paths.remote(dataset.address) : paths.trajectory(dataset.walk!),
  );
  const current =
    place.view === "trajectory"
      ? paths.trajectory(place.name)
      : place.view === "network" && place.address
        ? paths.remote(place.address)
        : "";
  const at = routes.includes(current) ? routes.indexOf(current) : event.code === "ArrowUp" ? 0 : -1;
  const next = routes[(at + (event.code === "ArrowUp" ? -1 : 1) + routes.length) % routes.length];
  if (next) go(next);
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

// Never look up a remote row's display name in the local roster.
function focusTarget(event: KeyboardEvent, place: Place, current?: TrajectoryInfo) {
  const target = event.target as HTMLElement;
  const row =
    target.closest?.(".agent-row")?.querySelector<HTMLElement>("[data-address],[data-agent]") ??
    target.closest?.<HTMLElement>("[data-address],[data-agent]");
  if (row) return row.dataset;
  if (target.dataset?.agentAddress) return { address: target.dataset.agentAddress };
  return place.view === "network" ? { address: place.address } : { agent: current?.name };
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
  next: ReturnType<typeof nextUnread>,
  foldRemote: (address: string, expand: boolean) => void,
) {
  const remoteAction = useRemoteAction();
  useAdvance(
    next
      ? () => {
          if (!next.peer) return writeTo(next.t.name);
          focusOnArrival(`${next.peer}/${next.t.id}`);
          visitUnread(next);
        }
      : undefined,
  );
  function act(event: KeyboardEvent) {
    const focused = focusTarget(event, place, current);
    if (focused.address) {
      const [peer, id] = focused.address.split("/");
      if (peer && id) {
        event.preventDefault();
        remoteAction(peer, id, event.key === "p" ? "pin" : "leave");
      }
      return;
    }
    const t = state.trajectories.find((t) => t.name === focused.agent);
    if (!t) return;
    event.preventDefault();
    if (event.key === "p") void togglePin(t);
    else if (archived(tiers, t)) notDone(t.id);
    else void archiveAgent(state, t.name, needs);
  }
  useEffect(() => {
    function modifiedKey(event: KeyboardEvent) {
      if (event.altKey && (event.code === "ArrowUp" || event.code === "ArrowDown")) walkAgent(event, place);
      else if (event.altKey && (event.code === "ArrowLeft" || event.code === "ArrowRight")) {
        if (current) foldAgent(event, current, below(current.name).length > 0, isOpen, setOpen);
        if (place.view === "network") {
          event.preventDefault();
          foldRemote(place.address, event.code === "ArrowRight");
        }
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
        case "d":
          return act(event);
        case "u":
          if (next) {
            event.preventDefault();
            visitUnread(next);
          }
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

function RosterHeading({
  model,
  compact,
  total,
  next,
}: {
  model: RailModel | null;
  compact: boolean;
  total?: number;
  next?: ReturnType<typeof nextUnread> | undefined;
}) {
  const suggested = useViewRoot();
  return (
    <h2 className="label sec-h">
      <SectionToggle section="agents">
        <span className="count" title={model?.tree.filtering ? "Matching agents" : "Agents in the roster"}>
          {total}
        </span>
      </SectionToggle>
      {model && !compact && next && (
        <button
          className="next-unread"
          aria-label="Next unread agent"
          aria-keyshortcuts="u"
          title="Next unread agent · u"
          onClick={() => visitUnread(next)}
        >
          Next unread <Kbd of={KEYS.anywhere.unread} />
        </button>
      )}
      <button
        className="add"
        onClick={() =>
          model?.state.network ? chooseMachine(() => startAgentIn({ suggested })) : startAgentIn({ suggested })
        }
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
  here: boolean;
};

// Keep the roster flat for progressive rendering and keyboard navigation. Only
// cut edges here, in the rail projection; the underlying team tree is intact.
function groupRows(
  tree: AgentTree,
  folds: ReturnType<typeof useRailFolds>,
  { localOpen, localGroup }: ReturnType<typeof useRemoteRail>,
  order: string[],
): (RosterItem | DirectoryRow)[] {
  if (!localOpen) return [];
  const shown = tree.filtering ? tree.found.map(({ t }) => t) : tree.shown;
  const groups = Map.groupBy(shown, (t) => t.cwd);
  const bases = new Set(order);
  if (!localGroup && bases.size < 2) return tree.rows;
  const rows = Map.groupBy(tree.rows, ({ t }) => t.cwd);
  const labelFor = directoryLabels(bases);
  const out: (RosterItem | DirectoryRow)[] = [];
  for (const cwd of order.filter((key) => groups.has(key))) {
    const agents = groups.get(cwd)!;
    const here = tree.current?.cwd === cwd;
    const open = folds.open(cwd, tree.filtering || here);
    const label = labelFor(cwd);
    out.push({ kind: "directory", cwd, label, agents, open, here });
    if (open) out.push(...(rows.get(cwd) ?? []));
  }
  return out;
}

function DirectoryHeading({
  item,
  tiers,
  needs,
  toggle,
  drag,
}: {
  item: DirectoryRow;
  drag: DragProps;
  tiers: Tiers;
  needs: Need[];
  toggle: () => void;
}) {
  const { cwd, label, agents, open, here } = item;
  const { working, asks, unread, summary } = rollupCounts(agents, tiers, needs);
  const blocked = agents.filter((t) => t.directoryError).length;
  return (
    <div className="directory-heading" data-here={here && !open}>
      <button
        {...drag}
        aria-label={`${open ? "Fold" : "Open"} directory ${cwd}: ${summary}`}
        aria-expanded={open}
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

function firstMatch(found: AgentTree["found"], remote: ReturnType<typeof useRemoteRail>) {
  if (remote.localVisible && found[0]) return visit(paths.trajectory(found[0].t.name));
  const path = remote.first;
  if (!path) return undefined;
  return visit(path);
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
  const { expanded, setExpanded } = useSection("agents");
  const field = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const { current, below, isOpen, found, filtering } = tree;
  const remote = useRemoteRail(state, filter, place, tree.count);
  const first = firstMatch(found, remote);
  const directories = useRailFolds("apple-pi-directory-folds", filter);
  const bases = useRailList(
    "directories",
    [...new Set([...tree.shown.map((t) => t.cwd), ...tree.found.map(({ t }) => t.cwd)])],
    (cwd) => cwd,
  );
  const rows = groupRows(tree, directories, remote, bases.rows);
  function toggleDirectory(item: DirectoryRow) {
    directories.setOpen(item.cwd, !item.open);
  }
  const owners = useOwners();
  const drag = useRailDrag(state, filtering, tree.order, owners);
  const archiveReasons = manualArchiveBlockReasons(state, new Set(), choicesOf(needs));
  function askFilter() {
    if (!expanded) {
      setExpanded(true);
      requestAnimationFrame(focusFilter);
      return;
    }
    focusFilter();
  }
  function focusFilter() {
    if (matchMedia("(max-width: 760px)").matches) document.getElementById("drawer")?.showPopover();
    if (compact && !search.current?.matches(":popover-open")) filterButton.current?.click();
    field.current?.focus();
  }
  const next = nextUnread(state, tiers, place, owners);
  useAgentKeys(state, place, tiers, current, below, isOpen, setOpen, askFilter, needs, next, remote.foldAgent);

  function renderItem(item: RosterItem | DirectoryRow) {
    if (item.kind === "directory")
      return (
        <DirectoryHeading
          key={`directory:${item.cwd}`}
          item={item}
          drag={bases.drag(item.cwd)}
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
          state={state}
          key={`${t.name} rollup`}
          t={t}
          below={item.sub}
          tiers={tiers}
          needs={needs}
          open={item.open}
          here={item.here}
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
  const localRows = (
    <>
      {rows.slice(0, drawn).map(renderItem)}
      {drawn < rows.length && <p ref={marker} />}
    </>
  );
  return (
    <>
      <div className="roster-tools" data-folded={!expanded}>
        <RosterHeading compact={compact} model={{ state, tiers, tree }} total={remote.count} next={next} />
        {compact && (
          <button
            ref={filterButton}
            className="compact-filter"
            data-filtering={filtering || remote.scoped || undefined}
            popoverTarget="rail-filter"
            aria-label="Filter agents"
            title="Filter agents · f"
          >
            <SearchGlyph />
          </button>
        )}
        <div className="agent-filter" id="rail-filter" ref={search} popover={compact ? "auto" : undefined}>
          {remote.selector}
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
                if (event.key === "Enter" && filtering && first) {
                  if (compact) search.current?.hidePopover();
                  first(event);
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
      <div className="agents" data-folded={!expanded} onDragStart={drag}>
        {remote.header}
        {remote.localOpen && <MachineContents name={remote.localGroup}>{localRows}</MachineContents>}
        {remote.rows}
        {filtering && !first && (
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

type DragProps = ReturnType<ReturnType<typeof useRailList>["drag"]>;
function CommandRow({
  c,
  now,
  lost,
  drag,
}: {
  drag: DragProps;
  c: HostState["commands"][number];
  now: number;
  lost: boolean;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const cancel = () => api.cancelCommand(c.id);
  return (
    <>
      <div
        className="proc command"
        {...drag}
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

type MachineSession = HostState["terminals"][number] | NonNullable<HostState["browsers"]>[number];

export const browserControl = (driver: string | null) => (driver ? `${driver} controls` : "nobody controls");

function sessionDisplay(session: MachineSession) {
  if ("foreground" in session)
    return {
      kind: "terminal" as const,
      label: session.foreground,
      facts: terminalFacts(session),
      detail: `${session.cols}×${session.rows}`,
      icon: session.private ? "pty private" : "pty",
    };
  return {
    kind: "browser" as const,
    label: session.url === "about:blank" ? "New tab" : session.title || session.url,
    facts: browserControl(session.driver),
    detail: "browser",
    icon: "web",
  };
}

function SessionGlyph({ kind, compact }: { kind: "terminal" | "browser"; compact?: boolean }) {
  return (
    <svg
      className={compact ? "rail-symbol" : undefined}
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      {kind === "terminal" ? (
        <path d="M2 3h12v10H2zM4.5 5.5l2 2-2 2m3.5 0h3.5" />
      ) : (
        <path d="M2 3h12v10H2zM2 6h12M6 3v3" />
      )}
    </svg>
  );
}

function SessionRow({
  session,
  place,
  lost,
  drag,
}: {
  drag: DragProps;
  session: MachineSession;
  place: Place;
  lost: boolean;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const { id } = session;
  const { kind, label, facts, detail, icon } = sessionDisplay(session);
  const path = paths[kind](id);
  const terminal = kind === "terminal";
  return (
    <>
      <button
        className={`proc ${kind}`}
        {...drag}
        aria-label={`${terminal ? "Terminal" : "Browser"}: ${label}`}
        title={`${label} · ${facts}`}
        aria-current={place.view === kind && place.id === id}
        onClick={visit(path)}
        onContextMenu={(event) => {
          event.preventDefault();
          showMenu(menu.current!, event.currentTarget, { x: event.clientX, y: event.clientY });
        }}
      >
        <span className={`g ${icon}`} />
        <SessionGlyph kind={kind} compact />
        <code className="c">{label}</code>
        <span className="x">{detail}</span>
        <span className="m">{facts}</span>
      </button>
      <RailMenu menu={menu} label={`Actions for ${kind} ${id.slice(0, 8)}`}>
        <button role="menuitem" onClick={() => (menu.current!.hidePopover(), go(path))}>
          <span>Open {kind}</span>
        </button>
        <button role="menuitem" onClick={() => (menu.current!.hidePopover(), openSplit(path))}>
          <span>Open in split</span>
        </button>
        {!isLocalId(id) && (
          <button
            role="menuitem"
            disabled={lost}
            onClick={() => (menu.current!.hidePopover(), terminal ? hangUpTerminal(id) : closeBrowser(id))}
          >
            <span>{terminal ? "Hang up" : "Close browser"}</span>
          </button>
        )}
      </RailMenu>
    </>
  );
}

function MachineHeader({ lost, home }: { lost: boolean; home: string }) {
  const menu = useRef<HTMLDivElement>(null);
  const target = useId();
  async function launch(kind: "terminal" | "browser", split: boolean) {
    menu.current!.hidePopover();
    const id = await (kind === "terminal" ? openTerminal(home) : openBrowser());
    if (id) (split ? openSplit : go)(paths[kind](id));
  }
  return (
    <>
      <h2 className="label sec-h">
        <SectionToggle section="machine" />
        <span className="count cwd">
          <Path value={home} />
        </span>
        <button
          className="add"
          aria-label="Open terminal or browser"
          title="Open terminal or browser"
          disabled={lost || viewer()?.person.role === "member"}
          aria-haspopup="menu"
          popoverTarget={target}
        >
          <span className="rail-label">+</span>
          <svg className="rail-symbol" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 3h12v10H2zM8 5v6M5 8h6" />
          </svg>
        </button>
      </h2>
      <div
        ref={menu}
        id={target}
        className="row-menu machine-menu"
        popover="auto"
        role="menu"
        aria-label="Open on machine"
        onKeyDown={onMenuKeys}
        onToggle={(event) => {
          if (event.newState === "open") event.currentTarget.querySelector("button")?.focus({ preventScroll: true });
        }}
      >
        <button
          role="menuitem"
          title={`Open terminal in ${home} · Shift-click to split`}
          onClick={(event) => launch("terminal", event.shiftKey)}
        >
          <SessionGlyph kind="terminal" /> Open terminal
        </button>
        <button
          role="menuitem"
          title="Open browser · Shift-click to split"
          onClick={(event) => launch("browser", event.shiftKey)}
        >
          <SessionGlyph kind="browser" /> Open browser
        </button>
      </div>
    </>
  );
}

function machineCounts(commands: number, terminals: number, browsers: number) {
  return [
    commands && `${commands} command${commands > 1 ? "s" : ""}`,
    terminals && `${terminals} terminal${terminals > 1 ? "s" : ""}`,
    browsers && `${browsers} browser${browsers > 1 ? "s" : ""}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function OwnerMark({ state, owner }: { state: HostState; owner: string }) {
  if (state.trajectories.some((t) => t.name === owner)) return <Mark state={state} name={owner} size="xs" />;
  return owner === "human" ? <HumanMark size="xs" /> : null;
}

// The machine: running and queued commands and live sessions under the agent they belong to, each named by what runs
// in it. An agent's group folds to its counts.
function Machine({ state, place }: { state: HostState; place: Place }) {
  const now = useNow();
  const lost = !useContext(Live);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // A command that ends within two seconds never shows: it would only flash and move the rows below it.
  const lasting = state.commands.filter((c) => now - Date.parse(c.queued_at) >= 2000);
  const sessions: MachineSession[] = [...state.terminals, ...(state.browsers ?? []), ...useDesktopTabs()];
  const owners = useRailList(
    "owners",
    [...new Set([...lasting.map((c) => c.trajectory), ...sessions.map((t) => t.opened_by)])],
    (owner) => owner,
  );
  const { expanded } = useSection("machine");
  return (
    <section className="machine" aria-label="Machine">
      <MachineHeader lost={lost} home={state.home ?? state.cwd} />
      {expanded &&
        owners.rows.map((owner) => {
          const commands = lasting.filter((c) => c.trajectory === owner);
          const owned = sessions.filter((t) => t.opened_by === owner);
          const terminals = owned.filter((t) => "foreground" in t).length;
          const here =
            (place.view === "trajectory" && place.name === owner) ||
            owned.some((t) => (place.view === "terminal" || place.view === "browser") && place.id === t.id);
          const shown = open[owner] ?? (owners.rows.length === 1 || here);
          const counts = machineCounts(commands.length, terminals, owned.length - terminals);
          return (
            <div key={owner} className="owner">
              <button
                className="owner-h"
                {...owners.drag(owner)}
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
              {shown && (
                <MachineRows owner={owner} rows={[...commands, ...owned]} now={now} lost={lost} place={place} />
              )}
            </div>
          );
        })}
    </section>
  );
}

type MachineItem = MachineSession | HostState["commands"][number];
function machineKey(item: MachineItem) {
  return "command" in item ? `command:${item.id}` : paths[sessionDisplay(item).kind](item.id);
}
function MachineRows({
  owner,
  rows,
  now,
  lost,
  place,
}: {
  owner: string;
  rows: MachineItem[];
  now: number;
  lost: boolean;
  place: Place;
}) {
  const list = useRailList(`machine:${owner}`, rows, machineKey);
  return list.rows.map((item) =>
    "command" in item ? (
      <CommandRow key={machineKey(item)} c={item} now={now} lost={lost} drag={list.drag(item)} />
    ) : (
      <SessionRow
        key={machineKey(item)}
        session={item}
        place={place}
        lost={lost}
        drag={list.drag(item, machineKey(item))}
      />
    ),
  );
}

function Destination({
  drag,
  title,
  path,
  current,
  id,
  children,
}: {
  drag: DragProps;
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
        {...drag}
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

// The workspace's places: Nucleus, time and the tasks, then the views agents made for the whole workspace.
function Navigation({ state, place, needs }: { state?: HostState | undefined; place: Place; needs: Need[] }) {
  const count = useContext(CatchUpSummary)?.count;
  const root = projectDestination(useViewRoot());
  const open = state?.tasks.filter((task) => task.status !== "closed") ?? [];
  const asks = needs.some((need) => need.task !== null && open.some((task) => task.id === need.task));
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        !["t", "b"].includes(event.key) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typing(event.target) ||
        event.defaultPrevented
      )
        return;
      event.preventDefault();
      go(event.key === "b" ? paths.catchUp : paths.tasks);
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const nav = useRailList(
    "navigation",
    ["nucleus", "catchUp", "time", "tasks", "decisions", "supervisor", "codebase", "changes", "split"] as const,
    (id) => id,
  );
  const links = {
    nucleus: (
      <Destination
        drag={nav.drag("nucleus", paths.nucleus())}
        title="Nucleus"
        path={paths.nucleus()}
        current={place.view === "nucleus"}
      >
        <NucleusGlyph />
        <span className="rail-label">Nucleus</span>
      </Destination>
    ),
    catchUp: (
      <Destination
        drag={nav.drag("catchUp", paths.catchUp)}
        title="Catch up"
        path={paths.catchUp}
        current={place.view === "catchUp"}
      >
        <CatchUpGlyph />
        <span className="rail-label">Catch up</span>
        {count !== undefined && (
          <span aria-hidden="true" className="count catch-count">
            {count}
          </span>
        )}
      </Destination>
    ),
    time: (
      <Destination
        drag={nav.drag("time", paths.timeline())}
        title="Time"
        path={paths.timeline()}
        current={place.view === "timeline"}
      >
        <TimeGlyph />
        <span className="rail-label">Time</span>
      </Destination>
    ),
    tasks: (
      <Destination
        drag={nav.drag("tasks", paths.tasks)}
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
    ),
    decisions: (
      <Destination
        drag={nav.drag("decisions", paths.decisions)}
        title="Decisions"
        path={paths.decisions}
        current={place.view === "decisions"}
      >
        <DecisionsGlyph />
        <span className="rail-label">Decisions</span>
        {needs.some((n) => "elicitation" in n || "consultation" in n) && <i className="need-dot" />}
      </Destination>
    ),
    supervisor: canReadUnderstanding() && (
      <Destination
        drag={nav.drag("supervisor", paths.supervisor())}
        title="Supervisor"
        path={paths.supervisor()}
        current={place.view === "supervisor"}
      >
        <SupervisorGlyph />
        <span className="rail-label">Supervisor</span>
      </Destination>
    ),
    codebase: (
      <Destination
        drag={nav.drag("codebase", projectPath(paths.codebase, root))}
        title="Codebase"
        path={projectPath(paths.codebase, root)}
        current={place.view === "codebase"}
        id="codebase"
      >
        <CodebaseGlyph />
        <span className="rail-label">Codebase</span>
        <SessionCount />
      </Destination>
    ),
    changes: (
      <Destination
        drag={nav.drag("changes", projectPath(paths.changes, root))}
        title="Git changes"
        path={projectPath(paths.changes, root)}
        current={place.view === "changes"}
      >
        <GitGlyph />
        <span className="rail-label">Git changes</span>
      </Destination>
    ),
    split: (
      <button {...nav.drag("split")} className="row go" title="Split right" onClick={chooseSplit}>
        <SplitGlyph />
        <span className="rail-label">Split right</span>
      </button>
    ),
  };
  return (
    <section className="go-to" aria-label="Go to">
      {nav.rows.map((id) => (
        <Fragment key={id}>{links[id]}</Fragment>
      ))}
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
  const sections = useSections();
  const content = {
    instruments: <PlacesNav />,
    needs: state && <NeedsYou state={state} needs={needs} />,
    agents: (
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
    ),
    machine: state && <Machine state={state} place={place} />,
  };
  return (
    <div id="drawer" className="drawer" popover="auto">
      <nav className={compact ? "rail rail-strip" : "rail"} aria-label="Places">
        <div className="rail-scroll">
          <Navigation state={state} place={place} needs={needs} />
          <Sections.Provider value={sections}>
            {sections.rows.map((id) => (
              <Fragment key={id}>{content[id]}</Fragment>
            ))}
          </Sections.Provider>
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
  const folds = useRailFolds("apple-pi-folds", filter);
  const { setOpen } = folds;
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

function SessionCount() {
  const { data } = useDirectory();
  const count = data?.codeRooms?.filter((room) => room.host.id !== data.self.id).length;
  return count ? (
    <span aria-hidden="true" className="count" title="Available code sessions">
      {count}
    </span>
  ) : null;
}
