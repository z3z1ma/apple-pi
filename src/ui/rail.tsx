import { openAgentBrowser } from "./agent-browser-navigation.ts";
import { DesktopUpdate } from "./desktop-update.tsx";
import { useCardFacts } from "./task-board.tsx";
import { taskLane } from "./task-lane.ts";
import { useRoomStatus } from "./workspace-rooms.ts";
import { useDirectory } from "./remote-directory.tsx";
import { CatchUpSummary } from "./catch-up-mark.ts";
import { localOwner, session as viewer } from "./identity.ts";
import { projectDestination, projectPath, useViewRoot } from "./view-root.ts";
// The left rail: the workspace's places, what waits for the human, the agents as a tree by origin, and the machine's
// live commands, terminals and browsers. Default order is creation order, each agent under the one that forked or started it; nothing
// re-sorts on activity. Every open branch exposes each child as a keyboard target; archived agents leave
// the tree for the searchable archive at the foot.
import {
  Fragment,
  memo,
  useMemo,
  useContext,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import * as api from "./api.ts";
import { isCommandGeneration } from "../browser-contract.ts";
import { actionTitle } from "./action-title.ts";
import { clearMenuPoint, showMenu } from "./context-menu.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import {
  archiveAgent,
  isArchived as archived,
  notDone,
  togglePin,
  useTiers,
  useDeferredNeeds,
  type Need,
  type Tiers,
} from "./attention.ts";
import { manualArchiveBlockReasons } from "./archive-policy.ts";
import {
  AgentIdentity,
  DirectoryLabel,
  Unread,
  agentStatus,
  rowStatus,
  BranchFacts,
  useRowFacts,
} from "./rail-facts.tsx";

import { useAllNeeds } from "./network-needs.ts";
import { useOwners } from "./owner-snapshots.tsx";
import { useRemoteAction } from "./remote-menu.tsx";
import { useAdvance, focusOnArrival } from "./network-keys.ts";
import { nextUnread, visitUnread } from "./unread.ts";
import { DescendantActions } from "./descendant-actions.tsx";
import { AgentMenuItems, AgentMenuTrigger, agentContextMenu, agentMenuKey } from "./agent-menu.tsx";
import { AgentLibrary, agentFilterWords } from "./agent-library.tsx";
import {
  FoldUnpinnedApps,
  Sections,
  SectionToggle,
  useSection,
  useSections,
  useRailHandles,
  useRailList,
} from "./rail-layout.tsx";
import { visitAgent } from "./rail-visit.ts";
import { useRailFolds } from "./rail-folds.ts";
import {
  activity,
  dollars,
  elapsed,
  focusOf,
  indexOf,
  Live,
  originOf,
  primaryAgents,
  topOf,
  useMarkRoster,
  useNow,
} from "./facts.ts";

import { startAgentIn, writeTo } from "./composer.tsx";
import { directoryLabels } from "./remote-roster.ts";
import { MachineContents, useRemoteRail } from "./remote-rail.tsx";
import { chooseMachine } from "./remote-start.tsx";
import { useRailDrag, useRailOrder } from "./rail-drag.ts";
import { agentFileDrop } from "./rail-drop.ts";
import { Kbd, KEYS, openKeySheet, typing } from "./keys.tsx";
import {
  togglePlaces,
  usePlacesLabels,
  RailToggle,
  useDesktopRail,
  useCompactRail,
  openRail,
  toggleRail,
} from "./layout.tsx";
import {
  agentStyle,
  CatchUpGlyph,
  TimeGlyph,
  DecisionsGlyph,
  SupervisorGlyph,
  GitGlyph,
  CanvasGlyph,
  DirectionGlyph,
  IdeasGlyph,
  HumanMark,
  Mark,
  PinGlyph,
} from "./marks.tsx";
import { goToView } from "./apps.tsx";
import { SidebarList, useAppSidebar } from "./app-sidebar.tsx";
import { NavigationBar } from "./navigation-bar.tsx";
import { type Native, workspaceKey, useNavigation } from "./navigation-model.ts";
import { type DestinationSpec, useAppDestinations, directDestination } from "./navigation.tsx";
import { PlacesNav, RailPlaceLibrary } from "./places.tsx";
import { When } from "./shell.tsx";
import { openSettings } from "./settings.tsx";
import { go, chooseSplit, mainCovered, openSplit, paths, type Place } from "./route.ts";
import { useGrowing } from "./windowing.ts";
import { FavoriteFolder } from "./project-folder.tsx";
import { setFavoriteFolder, useFavoriteFolders } from "./favorite-folders.ts";
import { favoriteFolderKey } from "./preferences.ts";
import "./rail.css";
import "./favorite-folders.css";
import "./rail-compact.css";
import "./live-commands.css";

// Each agent followed by the agents it forked or started, in creation order.
export const roster = (state: HostState) => indexOf(state).roster;

const visit = (path: string) => (event: { shiftKey: boolean }) => (event.shiftKey ? openSplit : go)(path);
const indent = (depth: number) => ({ "--agent-indent": `${Math.min(depth, 3) * 12}px` }) as CSSProperties;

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
  const requests = Map.groupBy(needs, (need) => need.who);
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
              <span className="who">{need.who ?? (need.task !== null ? `task ${need.task}` : "")}</span>
              <span className="kind">
                {needSummary(need, Boolean(need.who && requests.get(need.who)!.length > 1), deferred.has(need.key))}
              </span>
              <When at={need.at} />
              {i === 0 && <Kbd of={KEYS.anywhere.needs} />}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function resting(t: TrajectoryInfo, doing: AgentActivity, snoozed: number | undefined, archived: boolean) {
  return (
    (doing.word === "settled" && !doing.background && !t.directoryError && !snoozed && !archived && !t.pending) ||
    undefined
  );
}
// Explain matches that would otherwise look unrelated in the dense, name-only tree.
function matchDetail(state: HostState, t: TrajectoryInfo, filter: string) {
  const task = focusOf(state, t.name);
  const fields = [task && `#${task.id} · ${task.title}`, t.purpose, t.cwd];
  for (const word of agentFilterWords(filter)) {
    if (t.name.toLowerCase().includes(word) || Object.hasOwn(STATES, word)) continue;
    for (const field of fields) {
      if (!field) continue;
      const at = field.toLowerCase().indexOf(word);
      if (at < 0) continue;
      const start = Math.max(0, at - 10);
      return (
        <>
          {start > 0 && "…"}
          {field.slice(start, at)}
          <mark>{field.slice(at, at + word.length)}</mark>
          {field.slice(at + word.length, at + word.length + 90)}
        </>
      );
    }
  }
  return null;
}

type AgentActivity = Pick<ReturnType<typeof activity>, "word" | "detail" | "words" | "ring" | "needs" | "failed"> & {
  background: boolean;
};
function agentSubject(focus: string | undefined, t: TrajectoryInfo, ago: string) {
  return (
    focus ||
    t.purpose ||
    t.last_text?.trim().slice(0, 180) ||
    `${t.last_entry_at ? "Last activity" : "Created"} ${ago} ago`
  );
}
function agentTitle(t: TrajectoryInfo, subject: string, fresh: number, doing: AgentActivity) {
  return `${t.name} · ${subject}${fresh ? ` · ${fresh.toLocaleString()} unread` : ""} · ${t.cwd}${t.directoryError ? ` · Directory unavailable: ${t.directoryError}` : ""} · ${doing.words}${t.pending ? ` · ${t.pending} queued` : ""} · ${dollars(t.cost)}`;
}
function quietRow(t: TrajectoryInfo, doing: AgentActivity, snoozed: number | undefined, archived: boolean) {
  return (
    ((doing.word === "finished" || doing.word === "settled") &&
      !archived &&
      !snoozed &&
      !t.pending &&
      !t.directoryError &&
      !doing.needs &&
      !doing.failed) ||
    undefined
  );
}
function showPin(t: TrajectoryInfo, doing: AgentActivity) {
  return t.state !== "running" && !doing.needs && !doing.failed && !t.directoryError && !t.pending;
}
function AgentSide({
  t,
  pinned,
  doing,
  fresh,
}: {
  t: TrajectoryInfo;
  pinned: boolean;
  doing: AgentActivity;
  fresh: number;
}) {
  return (
    <span className="side">
      {pinned && showPin(t, doing) && (
        <span className="roster-pin">
          <PinGlyph on={false} /> Pinned
        </span>
      )}
      <span className="cost" title="Agent spend">
        {dollars(t.cost)}
      </span>
      <Unread count={fresh} />
    </span>
  );
}

// The host updates frequently, but an unchanged agent's face depends only on
// these displayed facts. Keep menus and fold controls on the live snapshot.
const AgentButton = memo(function AgentButton({
  t,
  roster,
  depth,
  fresh,
  current,
  pinned,
  under,
  match,
  teamSize,
  focus,
  ago,
  snoozed,
  onLeave,
  ...doing
}: AgentActivity & {
  t: TrajectoryInfo;
  roster: HostState;
  depth: number;
  fresh: number;
  current: boolean;
  pinned: boolean;
  under: string | undefined;
  match: ReactNode;
  teamSize: number;
  focus: string | undefined;
  ago: string;
  snoozed: number | undefined;
  onLeave: boolean;
}) {
  const live = useContext(Live);
  const subject = agentSubject(focus, t, ago);
  return (
    <button
      title={`${agentTitle(t, subject, fresh, doing)}\nDouble-click to open in Nucleus`}
      className="row trajectory"
      draggable
      data-id={t.id}
      data-walk={t.name}
      data-name={t.name}
      data-agent={t.name}
      data-state={t.state}
      data-quiet={quietRow(t, doing, snoozed, onLeave)}
      data-rest={resting(t, doing, snoozed, onLeave)}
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
      <Mark state={roster} name={t.name} size={depth ? "sm" : "md"} ring={doing.ring} needs={doing.needs} />
      <span className="who">
        <AgentIdentity t={t} pinned={pinned} under={under} />
        {teamSize > 0 && (
          <span className="member-count" title={`${teamSize} descendants`}>
            {teamSize}
          </span>
        )}
        <span className="roster-age">{ago}</span>
        {subject && (
          <span className="purpose" title={subject}>
            {subject}
          </span>
        )}
        <span className={`doing${rowStatus(doing, t)}`}>{agentStatus(t, doing, !!snoozed, onLeave)}</span>
      </span>
      <AgentSide t={t} pinned={pinned} doing={doing} fresh={fresh} />
      {match && <span className="match-detail">{match}</span>}
    </button>
  );
});

function AgentRow({
  state,
  roster,
  t,
  depth,
  fresh,
  current,
  pinned,
  under,
  match,
  branch,
  teamSize,
  tiers,
  needs,
  archiveReason,
}: {
  state: HostState;
  roster: HostState;
  t: TrajectoryInfo;
  depth: number;
  fresh: number;
  current: boolean;
  pinned: boolean;
  under?: string | undefined;
  match?: ReactNode;
  branch?: ReactNode;
  teamSize: number;
  tiers: Tiers;
  needs: Need[];
  archiveReason: string | undefined;
}) {
  const { doing, ago } = useRowFacts(state, t, true)!;
  const snoozed = tiers.snoozed.get(t.name);
  const onLeave = archived(tiers, t);
  return (
    <div
      className="agent-row"
      style={{ ...indent(depth), ...agentStyle(state, t.name, t.id) }}
      data-depth={depth}
      data-pinned={pinned}
      data-secondary={t.cwd !== state.cwd && !current}
      onContextMenu={agentContextMenu}
      onKeyDown={agentMenuKey}
    >
      <AgentButton
        t={t}
        roster={roster}
        depth={depth}
        fresh={fresh}
        current={current}
        pinned={pinned}
        under={under}
        match={match}
        teamSize={teamSize}
        focus={focusOf(state, t.name)?.title}
        ago={ago}
        snoozed={snoozed}
        onLeave={onLeave}
        word={doing.word}
        detail={doing.detail}
        words={doing.words}
        ring={doing.ring}
        needs={doing.needs}
        failed={doing.failed}
        background={Boolean(doing.background)}
      />
      <AgentMenuTrigger name={t.name} id={t.id}>
        {(close) => (
          <>
            <AgentMenuItems
              state={state}
              t={t}
              pinned={pinned}
              archived={onLeave}
              snoozed={snoozed}
              needs={needs}
              archiveReason={archiveReason}
              close={close}
            />
            <DescendantActions state={state} lead={t} tiers={tiers} close={close} />
          </>
        )}
      </AgentMenuTrigger>
      {branch}
    </div>
  );
}

function emptyCounts() {
  return { count: 0, working: 0, quiet: 0, asks: 0, unread: 0, spend: 0 };
}
type Counts = ReturnType<typeof emptyCounts>;
function addMember(to: Counts, t: TrajectoryInfo, tiers: Tiers, asks: number, sub?: Counts) {
  to.count += 1 + (sub?.count ?? 0);
  to.working += Number(t.state === "running");
  to.quiet += Number(tiers.quiet.has(t.name));
  to.asks += asks;
  to.unread += tiers.unseen.get(t.name) ?? 0;
  to.spend += t.cost;
  if (!sub) return;
  to.working += sub.working;
  to.quiet += sub.quiet;
  to.asks += sub.asks;
  to.unread += sub.unread;
  to.spend += sub.spend;
}
function rollupCounts({ count, working, quiet, asks, unread, spend }: Counts) {
  const idle = count - working - quiet;
  const summary = `${count} agents, ${working} working, ${idle} active idle, ${quiet} quiet, ${unread} new, ${asks} asks`;
  return { working, quiet, idle, asks, unread, spend, summary };
}

// What a subtree holds, counted: how many work, how many are quiet, a saffron mark when any asks, and its spend.
function RollUp({
  t,
  below,
  open,
  here,
  depth,
  onToggle,
}: {
  t: TrajectoryInfo;
  below: Counts;
  open: boolean;
  here: boolean;
  depth: number;
  onToggle: () => void;
}) {
  const { working, quiet, idle, asks, unread, spend, summary } = rollupCounts(below);
  return (
    <div className="rollup" data-here={here && !open} style={indent(depth)} data-name={t.name}>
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
        <BranchFacts count={below.count} working={working} idle={idle} quiet={quiet} asks={asks} unread={unread} />
      </button>
    </div>
  );
}

const STATES: Record<string, (state: HostState, tiers: Tiers, t: TrajectoryInfo) => boolean> = {
  unread: (_, tiers, t) => !!tiers.unseen.get(t.name),
  pinned: (_, __, t) => !!t.pinned,
  running: (_, __, t) => t.state === "running",
  queued: (_, __, t) => !!t.pending,
  waiting: (_, __, t) => !!t.select_wait,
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

const statusOptions = [
  ["", "Any status"],
  ["working", "Working"],
  ["unread", "Unread"],
  ["pinned", "Pinned"],
  ["waiting", "Waiting"],
  ["queued", "Queued"],
  ["asks", "Needs you"],
  ["snoozed", "Snoozed"],
  ["failed", "Failed"],
  ["settled", "Settled"],
  ["archived", "On leave"],
] as const;
type StatusFilter = (typeof statusOptions)[number][0];

// Resolve the finite set of status prefixes once, not once per agent per keystroke.
const statusPrefixes = new Map<string, (typeof STATES)[string] | undefined>();
for (const [name, test] of Object.entries(STATES)) {
  for (let size = 1; size <= name.length; size++) {
    const prefix = name.slice(0, size);
    statusPrefixes.set(prefix, statusPrefixes.has(prefix) ? undefined : test);
  }
}
function matchesTextOrPrefix(state: HostState, tiers: Tiers, t: TrajectoryInfo, word: string) {
  const task = focusOf(state, t.name);
  const named = [t.name, t.purpose, task?.title, task && `#${task.id}`, t.cwd.split("/").pop()].some((part) =>
    part?.toLowerCase().includes(word),
  );
  return named || Boolean(statusPrefixes.get(word)?.(state, tiers, t));
}

// Rank exact agent names ahead of substring matches. A status prefix must be unambiguous.
function matches(state: HostState, tiers: Tiers, t: TrajectoryInfo, words: string[]) {
  return words.every((word) => {
    if (state.network && ["mine", "local", state.host.hostname.toLowerCase()].includes(word)) return true;
    if (Object.hasOwn(STATES, word)) return t.name.toLowerCase() === word || STATES[word]!(state, tiers, t);
    if (word.startsWith("is:") && Object.hasOwn(STATES, word.slice(3))) return STATES[word.slice(3)]!(state, tiers, t);
    if (/^#\d+$/.test(word)) return `#${focusOf(state, t.name)?.id}` === word;
    if (word.includes("/")) return t.cwd.toLowerCase().includes(word);
    return matchesTextOrPrefix(state, tiers, t, word);
  });
}

// The shared roster projection. Rollups represent a folded branch, not another agent mark.
type RosterItem = {
  kind: "row";
  t: TrajectoryInfo;
  depth: number;
  under?: string | undefined;
  branch?: { sub: Counts; open: boolean; here: boolean };
};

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

// Keep only direct edges, not a copy of every descendant under every ancestor.
// primaryKids already bridges side threads. A hidden parent or a directory
// boundary cuts an edge in this projection only, leaving the child a root.
function localBranches(state: HostState, shown: TrajectoryInfo[], compare: ReturnType<typeof useRailOrder>["compare"]) {
  const { primaryKids } = indexOf(state);
  const visible = new Set(shown);
  const children = new Set<TrajectoryInfo>();
  const branches = new Map<string, TrajectoryInfo[]>();
  for (const t of shown) {
    const kids = primaryKids.get(t.name)?.filter((child) => visible.has(child) && child.cwd === t.cwd);
    if (!kids?.length) continue;
    branches.set(t.name, kids.sort(compare));
    for (const child of kids) children.add(child);
  }
  return { branches, roots: shown.filter((t) => !children.has(t)) };
}

// Visit children in display order, summing each finished branch into its parent.
// A collapsed branch contributes counts but doesn't create any descendant rows.
function branchRows(
  { branches, roots }: ReturnType<typeof localBranches>,
  tiers: Tiers,
  requests: Map<string | null, Need[]>,
  isOpen: (t: TrajectoryInfo) => boolean,
  above: Set<string>,
) {
  const rows: RosterItem[] = [];
  function visit(t: TrajectoryInfo, depth: number, visible: boolean): Counts | undefined {
    const kids = branches.get(t.name);
    const row: RosterItem = { kind: "row", t, depth };
    if (visible) rows.push(row);
    if (!kids) return;
    const sub = emptyCounts();
    const open = visible && isOpen(t);
    if (visible) row.branch = { sub, open, here: above.has(t.name) };
    for (const child of kids)
      addMember(sub, child, tiers, requests.get(child.name)?.length ?? 0, visit(child, depth + 1, open));
    return sub;
  }
  for (const t of roots) visit(t, 0, true);
  return rows;
}

function agentTree(
  state: HostState,
  needs: Need[],
  place: Place,
  tiers: Tiers,
  { open, setMany }: ReturnType<typeof useRailFolds>,
  filter: string,
  order: ReturnType<typeof useRailOrder>,
  status: [StatusFilter, (value: StatusFilter) => void],
) {
  const { byName } = indexOf(state);
  const current = place.view === "trajectory" ? byName.get(place.name) : undefined;
  const shown = primaryAgents(state)
    .filter((t) => t === current || !tiers.done.has(t.name))
    .sort(order.compare);
  const requests = Map.groupBy(needs, (need) => need.who);
  const family = localBranches(state, shown, order.compare);
  const hasKids = (name: string) => family.branches.has(name);
  const above = visibleAncestors(current, byName);
  const isOpen = (t: TrajectoryInfo) => open(t.id, above.has(t.name));
  const words = agentFilterWords(filter);
  const rank = (name: string) =>
    name.toLowerCase() === words[0] ? 0 : words.some((word) => name.toLowerCase().startsWith(word)) ? 1 : 2;
  const found = words.length
    ? roster(state)
        .filter(({ t }) => matches(state, tiers, t, words))
        .sort((a, b) => rank(a.t.name) - rank(b.t.name))
    : [];
  const rows: RosterItem[] = words.length
    ? found.map(({ t }) => ({ kind: "row", t, depth: 0, under: topOf(state, t)?.name }))
    : branchRows(family, tiers, requests, isOpen, above);
  return {
    order,
    status,
    filter,
    shown,
    setTeamsExpanded(expanded: boolean) {
      // Collapse neighbours, not the path to the record currently being read.
      setMany(
        shown.filter((t) => hasKids(t.name) && (expanded || !above.has(t.name))).map((t) => t.id),
        expanded,
      );
    },
    revealPath() {
      setMany(
        shown.filter((t) => above.has(t.name) && !isOpen(t)).map((t) => t.id),
        true,
      );
    },
    earlierByDirectory: Map.groupBy(
      primaryAgents(state).filter((t) => t !== current && tiers.done.has(t.name) && tiers.autoArchived.has(t.name)),
      (t) => t.cwd,
    ),
    current,
    hasKids,
    requests,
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
function focusedRow(target: HTMLElement) {
  return (
    target.closest?.(".agent-row")?.querySelector<HTMLElement>("[data-address],[data-agent]") ??
    target.closest?.<HTMLElement>("[data-address],[data-agent]")
  );
}
function focusTarget(event: KeyboardEvent, place: Place, current?: TrajectoryInfo) {
  const target = event.target as HTMLElement;
  const row = focusedRow(target);
  if (row) return row.dataset;
  if (target.dataset?.agentAddress) return { address: target.dataset.agentAddress };
  if (mainCovered()) return {};
  return place.view === "network" ? { address: place.address } : { agent: current?.name };
}

function useAgentKeys(
  state: HostState,
  place: Place,
  tiers: Tiers,
  current: TrajectoryInfo | undefined,
  hasKids: (name: string) => boolean,
  isOpen: (t: TrajectoryInfo) => boolean,
  setOpen: (id: string, open: boolean) => void,
  askFilter: () => void,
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
    else void archiveAgent(state, t.name);
  }
  useEffect(() => {
    function modifiedKey(event: KeyboardEvent) {
      if (event.altKey && (event.code === "ArrowUp" || event.code === "ArrowDown")) walkAgent(event, place);
      else if (event.altKey && (event.code === "ArrowLeft" || event.code === "ArrowRight")) {
        if (current) foldAgent(event, current, hasKids(current.name), isOpen, setOpen);
        if (place.view === "network") {
          event.preventDefault();
          foldRemote(place.address, event.code === "ArrowRight");
        }
      }
    }
    const registerFilter = place.view === "tasks";
    function plainKey(event: KeyboardEvent) {
      switch (event.key) {
        case "f":
          if (!registerFilter && !document.querySelector(".task-switcher")) {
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
          <svg className="unread-jump" aria-hidden="true" viewBox="0 0 18 18">
            <path d="M3 5h7m-7 4h6m-6 4h4m6-5v7m-3-3 3 3 3-3" />
            <circle cx="14" cy="4" r="2" />
          </svg>
          <span className="next-unread-text">Next unread</span> <Kbd of={KEYS.anywhere.unread} />
        </button>
      )}
    </h2>
  );
}

function NewAgentButton() {
  const suggested = useViewRoot();
  return (
    <button type="button" className="btn primary roster-new" onClick={() => startAgentIn({ suggested })}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 2v12M2 8h12" />
      </svg>
      New Agent
    </button>
  );
}

function FirstAgent() {
  const suggested = useViewRoot();
  return (
    <div className="first-agent">
      <strong>Start your first agent</strong>
      <p>Choose a folder and tell your agent what to do.</p>
      <button className="link" onClick={() => startAgentIn({ suggested, chooseFolder: true })}>
        Choose a folder…
      </button>
    </div>
  );
}

type Earlier = { kind: "earlier"; cwd: string; open: boolean; count: number };
type DirectoryRow = {
  kind: "directory";
  cwd: string;
  label: string;
  agents: TrajectoryInfo[];
  open: boolean;
  here: boolean;
};

// Fold keys for real directories are absolute paths.
const otherFolders = "other-folders";
type OtherFolders = { kind: "others"; count: number; agents: TrajectoryInfo[]; open: boolean; here: boolean };
type GroupRow = RosterItem | DirectoryRow | OtherFolders | Earlier;
function appendHistory(out: GroupRow[], tree: AgentTree, cwd: string, earlier: Set<string>) {
  // Automatic leave is a history view, not a manual dismissal. Keep it
  // behind the same disclosure; reading an older row does not restore it.
  const history = tree.earlierByDirectory.get(cwd);
  if (!history?.length) return;
  const open = earlier.has(cwd);
  out.push({ kind: "earlier", cwd, count: history.length, open });
  if (!open) return;
  for (const t of [...history].sort((a, b) =>
    (b.last_entry_at ?? b.created_at).localeCompare(a.last_entry_at ?? a.created_at),
  )) {
    out.push({ kind: "row", t, depth: 0 });
  }
}

// Keep the roster flat for progressive rendering and keyboard navigation. Only
// cut edges here, in the rail projection; the underlying team tree is intact.
function groupRows(
  tree: AgentTree,
  folds: ReturnType<typeof useRailFolds>,
  { localOpen }: ReturnType<typeof useRemoteRail>,
  order: string[],
  favorites: ReadonlySet<string>,
  earlier: Set<string>,
): GroupRow[] {
  if (!localOpen) return [];
  const shown = tree.filtering ? tree.found.map(({ t }) => t) : tree.shown;
  const groups = Map.groupBy(shown, (t) => t.cwd);
  const rows = Map.groupBy(tree.rows, ({ t }) => t.cwd);
  const labelFor = directoryLabels(new Set([...order, ...favorites]));
  const out: GroupRow[] = [];
  function append(cwd: string) {
    const agents = groups.get(cwd) ?? [];
    const here = tree.current?.cwd === cwd;
    const open = folds.open(cwd, tree.filtering || here);
    const label = labelFor(cwd);
    out.push({ kind: "directory", cwd, label, agents, open, here });
    if (!open) return;
    out.push(...(rows.get(cwd) ?? []));
    if (!tree.filtering) appendHistory(out, tree, cwd, earlier);
  }
  // Search keeps its relevance order and ignores both favorite membership and the group fold.
  if (tree.filtering) {
    for (const cwd of groups.keys()) append(cwd);
    return out;
  }
  for (const cwd of favorites) append(cwd);
  const others = order.filter((cwd) => groups.has(cwd) && !favorites.has(cwd));
  if (favorites.size && others.length) {
    const group = otherFolderGroup(others, groups, tree.current, folds);
    out.push(group);
    if (!group.open) return out;
  }
  for (const cwd of others) append(cwd);
  return out;
}

function otherFolderGroup(
  others: string[],
  groups: Map<string, TrajectoryInfo[]>,
  current: TrajectoryInfo | undefined,
  folds: ReturnType<typeof useRailFolds>,
): OtherFolders {
  const here = !!current && others.includes(current.cwd);
  const open = folds.open(otherFolders, here, false);
  const agents = open ? [] : others.flatMap((cwd) => groups.get(cwd)!);
  return { kind: "others", count: others.length, agents, open, here };
}

function FolderStar({ cwd, favorite }: { cwd: string; favorite: boolean }) {
  const label = favorite ? `Remove ${cwd} from favorites` : `Add ${cwd} to favorites`;
  return (
    <button
      className="folder-star"
      aria-label={label}
      title={label}
      aria-pressed={favorite}
      onClick={() => setFavoriteFolder(cwd, !favorite)}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.5 10 6l4.8.5-3.6 3.2 1 4.8L8 12l-4.2 2.5 1-4.8L1.2 6.5 6 6Z" />
      </svg>
    </button>
  );
}

function folderSummary(item: DirectoryRow | OtherFolders, tiers: Tiers, requests: AgentTree["requests"]) {
  const { agents, open } = item;
  const counts = emptyCounts();
  for (const t of agents) addMember(counts, t, tiers, requests.get(t.name)?.length ?? 0);
  const { working, asks, unread, summary } = rollupCounts(counts);
  const blocked = agents.filter((t) => t.directoryError).length;
  const label = item.kind === "others" ? `Other folders · ${item.count}` : `directory ${item.cwd}`;
  const title = agents.length ? `${label} · ${summary}` : label;
  const facts = open ? null : (
    <>
      {asks > 0 && <span className="attn-fact">{asks} asks</span>}
      {blocked > 0 && <span className="fail-fact">{blocked} blocked</span>}
      <Unread count={unread} />
      {working > 0 && <span>{working} working</span>}
    </>
  );
  return { title, facts };
}

function DirectoryHeading({
  item,
  tiers,
  requests,
  toggle,
  drag,
  favorite,
}: {
  item: DirectoryRow | OtherFolders;
  drag?: DragProps;
  favorite?: boolean;
  tiers: Tiers;
  requests: AgentTree["requests"];
  toggle: () => void;
}) {
  const { agents, open, here } = item;
  const { title, facts } = folderSummary(item, tiers, requests);
  return (
    <div
      className="directory-heading local-folder"
      data-others={item.kind === "others" ? "" : undefined}
      data-here={here && !open}
      data-current-folder={here}
    >
      <button
        {...drag}
        aria-label={`${open ? "Fold" : "Open"} ${title}`}
        aria-expanded={open}
        title={favorite ? `${title} · Drag to reorder favorites` : title}
        onClick={toggle}
      >
        {item.kind === "directory" ? (
          <DirectoryLabel cwd={item.cwd} label={item.label} count={agents.length} />
        ) : (
          <>
            <svg className="folder-chevron" viewBox="0 0 12 12" aria-hidden="true">
              <path d="m4 3 3 3-3 3" />
            </svg>
            <span className="rail-label">Other folders</span>
            <span className="other-count">{item.count}</span>
          </>
        )}
        {facts}
      </button>
      {item.kind === "directory" && (
        <>
          <FolderStar cwd={item.cwd} favorite={!!favorite} />
          <button
            className="directory-new"
            title={`New agent in ${item.cwd}`}
            aria-label={`New agent in ${item.cwd}`}
            onClick={() => startAgentIn({ cwd: item.cwd })}
          >
            +
          </button>
        </>
      )}
    </div>
  );
}

function firstMatch(found: AgentTree["found"], remote: ReturnType<typeof useRemoteRail>) {
  if (remote.localVisible && found[0]) return visit(paths.trajectory(found[0].t.name));
  const path = remote.first;
  if (!path) return undefined;
  return visit(path);
}

// Reveal only after navigation. Updates to costs, states or timestamps must not
// pull the user away while they are reading a different part of the tree.
function useRosterPosition(
  current: TrajectoryInfo | undefined,
  expanded: boolean,
  filtering: boolean,
  selectedIndex: number,
) {
  const list = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState<"above" | "below" | "hidden">();
  const [request, setRequest] = useState(0);
  const reveal = () => setRequest((id) => id + 1);
  const id = current?.id;
  const last = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const header = tools.current;
    const viewport = header?.closest<HTMLElement>(".rail-scroll");
    const rows = list.current;
    if (!header || !viewport || !rows || !id || !expanded) {
      setAway(undefined);
      last.current = undefined;
      return;
    }
    const active = rows.querySelector<HTMLElement>('[data-walk][aria-current="true"]');
    if (!active) {
      setAway("hidden");
      return;
    }
    const measure = () => {
      if (!viewport.clientHeight) return;
      const box = viewport.getBoundingClientRect();
      const row = active.getBoundingClientRect();
      const top = box.top + header.offsetHeight;
      const key = `${id}-${request}`;
      if (!filtering && key !== last.current) {
        last.current = key;
        if (row.top < top || row.bottom > box.bottom) {
          viewport.scrollTop += row.top - top - (box.bottom - top) * 0.38;
          setAway(undefined);
          return;
        }
      }
      setAway(row.bottom <= top + 2 ? "above" : row.top >= box.bottom - 2 ? "below" : undefined);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(rows);
    observer.observe(header);
    viewport.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", measure);
    };
  }, [id, expanded, filtering, selectedIndex, request]);
  return { list, tools, away, reveal };
}

type RemoteRail = ReturnType<typeof useRemoteRail>;
type RosterPosition = ReturnType<typeof useRosterPosition>;
type RosterSearch = ReturnType<typeof useRosterSearch>;

function useRosterSearch(
  tree: AgentTree,
  section: ReturnType<typeof useSection>,
  position: RosterPosition,
  remote: RemoteRail,
  drawn: number,
  compact: boolean,
  filter: string,
  setFilter: (filter: string) => void,
) {
  const { expanded, setExpanded } = section;
  const { filtering } = tree;
  const first = firstMatch(tree.found, remote);
  const field = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = tree.status;
  const statusLabel = statusOptions.find(([id]) => id === status)?.[1];
  const filterId = useId();
  const [searching, setSearching] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const matchesInOrder = () => [
    ...(position.list.current?.querySelectorAll<HTMLButtonElement>("button[data-walk],button[data-address]") ?? []),
  ];
  useLayoutEffect(() => {
    if (cursor < 0 || !filtering) return;
    const row = matchesInOrder()[cursor];
    if (!row) return;
    row.dataset.searchCursor = "";
    row.scrollIntoView({ block: "nearest" });
    return () => {
      delete row.dataset.searchCursor;
    };
  }, [cursor, filtering, tree.filter, drawn, remote.count]);
  // F can reveal the column and its search field together. Wait for React to
  // make the field focusable rather than guessing when its render will finish.
  useLayoutEffect(() => {
    if (searching) field.current?.focus();
  }, [searching]);
  function askFilter() {
    if (location.pathname === paths.agents || matchMedia("(max-width: 760px)").matches) {
      openAgentBrowser();
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>(".agent-browser input[type=search]")?.focus(),
      );
      return;
    }
    const reveal = document.querySelector<HTMLButtonElement>(".rail:is([data-solo],[data-context]) .browse-agents");
    if (reveal || !expanded) {
      reveal?.click();
      if (!expanded) setExpanded(true);
      requestAnimationFrame(focusFilter);
      return;
    }
    focusFilter();
  }
  function focusFilter() {
    if (compact && !search.current?.matches(":popover-open")) filterButton.current?.click();
    if (searching) field.current?.focus();
    else setSearching(true);
  }
  function chooseStatus(value: StatusFilter) {
    if (!expanded) setExpanded(true);
    setStatus(value);
    setCursor(value || filter.trim() ? 0 : -1);
    setSearching(true);
    requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
  }
  function resetSearch() {
    setStatus("");
    setCursor(-1);
    setFilter("");
    setSearching(false);
  }
  function finishSearch() {
    resetSearch();
    position.reveal();
    if (compact) search.current?.hidePopover();
  }

  function openMatch(event: React.KeyboardEvent<HTMLInputElement>, visitFirst: NonNullable<typeof first>) {
    event.preventDefault();
    const row = matchesInOrder()[Math.max(cursor, 0)];
    if (row) row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: event.shiftKey }));
    else visitFirst(event);
    if (!event.shiftKey) field.current?.blur();
  }
  function moveCursor(step: 1 | -1) {
    const n = matchesInOrder().length;
    if (!n) return;
    setCursor((old) => (old < 0 ? (step === 1 ? 0 : n - 1) : (old + step + n) % n));
  }
  function onSearchKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finishSearch();
      if (!compact) {
        event.currentTarget.blur();
        setSearching(false);
      }
      return;
    }
    if (!filtering) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveCursor(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter" && first) {
      openMatch(event, first);
    }
  }
  return {
    field,
    search,
    filterButton,
    filterId,
    status,
    statusLabel,
    filtering,
    searching,
    filter,
    first,
    changeFilter: (value: string) => {
      setCursor(status || value.trim() ? 0 : -1);
      setFilter(value);
    },
    clearFilter: () => {
      setFilter("");
      setCursor(status ? 0 : -1);
      field.current?.focus();
    },
    matchesInOrder,
    askFilter,
    finishSearch,
    resetSearch,
    chooseStatus,
    onSearchKey,
  };
}
function SearchToggle({ controls }: { controls: RosterSearch }) {
  const { searching, filtering, finishSearch, askFilter } = controls;
  const active = searching || filtering;
  return (
    <button
      className="roster-search"
      aria-expanded={active}
      aria-label={active ? "Close agent search" : "Search agents"}
      title={active ? "Close agent search · Esc" : "Search agents · f"}
      onClick={() => (active ? finishSearch() : askFilter())}
    >
      <SearchGlyph />
    </button>
  );
}
function RosterOptions({
  tree,
  controls,
  expandTeams,
}: {
  tree: AgentTree;
  controls: RosterSearch;
  expandTeams: (open: boolean) => void;
}) {
  const { status, filterId, chooseStatus } = controls;
  return (
    <>
      <button
        className="roster-options"
        data-active={!!status}
        popoverTarget={filterId}
        aria-label="Filter by status"
        title="Filter by status"
      >
        <svg viewBox="0 0 16 16">
          <path d="M2 4h12M4 8h8M6 12h4" />
        </svg>
      </button>
      <div
        id={filterId}
        popover="auto"
        className="row-menu roster-options-menu"
        onToggle={(e) => {
          if (e.newState === "open")
            e.currentTarget.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
        }}
        onKeyDown={(event) => {
          const list = [...event.currentTarget.querySelectorAll("button")];
          const i = list.indexOf(event.target as HTMLButtonElement);
          const at = {
            ArrowDown: (i + 1) % list.length,
            ArrowUp: (i + list.length - 1) % list.length,
            Home: 0,
            End: list.length - 1,
          }[event.key];
          if (at !== undefined) {
            event.preventDefault();
            event.stopPropagation();
            list[at]?.focus();
          }
        }}
        aria-label="Filter by status"
      >
        {tree.shown.some((t) => tree.hasKids(t.name)) && (
          <>
            {[true, false].map((open) => (
              <button
                key={String(open)}
                onClick={(event) => {
                  event.currentTarget.parentElement?.hidePopover();
                  expandTeams(open);
                }}
              >
                {open ? "Expand local teams" : "Collapse other teams"}
              </button>
            ))}
            <hr />
          </>
        )}
        {statusOptions.map(([value, label]) => (
          <button
            key={label}
            aria-pressed={value === status}
            onClick={(e) => {
              e.currentTarget.parentElement?.hidePopover();
              chooseStatus(value);
            }}
          >
            {label}
            {value === status && <span aria-hidden="true">✓</span>}
          </button>
        ))}
      </div>
    </>
  );
}
function RosterFilter({ controls, remote, compact }: { controls: RosterSearch; remote: RemoteRail; compact: boolean }) {
  const {
    filterButton,
    filtering,
    search,
    status,
    chooseStatus,
    statusLabel,
    field,
    filter,
    clearFilter,
    changeFilter,
    onSearchKey,
  } = controls;
  return (
    <>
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
        {(status || filtering) && (
          <div className="rail-criteria">
            {status ? (
              <button
                className="remove-scope"
                onClick={() => chooseStatus("")}
                aria-label={`Remove ${statusLabel} filter`}
              >
                {statusLabel} <span aria-hidden="true">×</span>
              </button>
            ) : (
              <span>All statuses</span>
            )}
            <span role="status">
              {remote.count} {remote.count === 1 ? "match" : "matches"}
            </span>
          </div>
        )}
        <div className="filter">
          <SearchGlyph />
          <input
            ref={field}
            type="search"
            placeholder="Name, #task or /path"
            aria-description="Use arrows to choose, Enter to open or Shift + Enter to split."
            aria-label="Filter agents"
            value={filter}
            onChange={(event) => {
              const roster = event.currentTarget.closest(".roster");
              if (roster && roster.getBoundingClientRect().top < roster.parentElement!.getBoundingClientRect().top) {
                roster.scrollIntoView({ block: "start" });
              }
              changeFilter(event.target.value);
            }}
            onKeyDown={onSearchKey}
            autoComplete="off"
            spellCheck={false}
          />
          {filter ? (
            <button type="button" className="filter-clear" aria-label="Clear agent filter" onClick={clearFilter}>
              <span aria-hidden="true">×</span>
            </button>
          ) : (
            <Kbd of={KEYS.rail.filter} />
          )}
        </div>
      </div>
    </>
  );
}
function RosterTools({
  model,
  position,
  controls,
  remote,
  compact,
  expanded,
  next,
  expandTeams,
  locate,
}: {
  model: RailModel;
  position: RosterPosition;
  controls: RosterSearch;
  remote: RemoteRail;
  compact: boolean;
  expanded: boolean;
  next: ReturnType<typeof nextUnread>;
  expandTeams: (open: boolean) => void;
  locate: () => void;
}) {
  const { state, tree } = model;
  const { current, filtering } = tree;
  const { searching } = controls;
  const away = compact || filtering ? undefined : position.away;
  return (
    <div
      ref={position.tools}
      className="roster-tools"
      data-away={away}
      data-folded={!expanded}
      data-search={searching || filtering || remote.scoped}
    >
      {!compact && <SearchToggle controls={controls} />}
      <RosterHeading compact={compact} model={model} total={remote.count} next={next} />
      {away && current && (
        <button
          className="current-locator"
          style={agentStyle(state, current.name, current.id)}
          title={`Reveal ${current.name} in the tree`}
          aria-label={`Reveal current agent ${current.name}`}
          onClick={locate}
        >
          <Mark state={state} name={current.name} size="xs" />
          <span>{current.name}</span>
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d="M7 12V2M3 6l4-4 4 4" />
          </svg>
        </button>
      )}
      {!compact && <RosterOptions tree={tree} controls={controls} expandTeams={expandTeams} />}
      <NewAgentButton />
      <RosterFilter controls={controls} remote={remote} compact={compact} />
    </div>
  );
}
function plainArrow(event: React.KeyboardEvent) {
  return (
    !event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.defaultPrevented &&
    event.key.startsWith("Arrow")
  );
}
function foldFocusedRow(event: React.KeyboardEvent, row: HTMLButtonElement) {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const fold = row.parentElement?.querySelector<HTMLButtonElement>(".rollup .fold");
    const right = event.key === "ArrowRight";
    if (fold && fold.getAttribute("aria-expanded") !== String(right)) {
      event.preventDefault();
      fold.click();
    }
  }
}
function LocalAgents({
  hostname,
  remote,
  compact,
  local,
  toggle,
  children,
}: {
  hostname: string;
  remote: RemoteRail;
  compact: boolean;
  local: boolean;
  toggle: () => void;
  children: ReactNode;
}) {
  return (
    <>
      {!remote.localGroup && !compact && (
        <button className="local-host" aria-expanded={local} onClick={toggle}>
          <svg viewBox="0 0 16 16">
            <path d="M1.5 2.5h13v9h-13zM8 12v2m-3 0h6" />
          </svg>
          <span>{hostname}</span>
          <small>Local</small>
          <svg viewBox="0 0 16 16">
            <path d="m6 5 3 3-3 3" />
          </svg>
        </button>
      )}
      {remote.localOpen && (local || compact || remote.localGroup) && (
        <MachineContents name={remote.localGroup}>{children}</MachineContents>
      )}
    </>
  );
}

function rosterExpanded(place: Place, section: ReturnType<typeof useSection>) {
  return place.view === "agents" || section.expanded;
}
function emptyRoster(state: HostState, filtering: boolean, rows: GroupRow[]) {
  return !state.trajectories.length && !filtering && !rows.length;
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
  const section = useSection("agents");
  const browsing = place.view === "agents";
  const expanded = rosterExpanded(place, section);
  const { current, hasKids, isOpen, filtering } = tree;
  const [local, setLocal] = useState(true);
  useEffect(() => setLocal(true), [current?.id, tree.filter]);
  const remote = useRemoteRail(state, tree.filter, place, tree.count);

  const directories = useRailFolds("apple-pi-directory-folds", tree.filter);
  const favoritePaths = useFavoriteFolders();
  const favorites = useMemo(() => new Set(favoritePaths), [favoritePaths]);
  const dragFavorite = useRailHandles(favoriteFolderKey, favoritePaths, (cwd) => cwd);
  const bases = useRailList(
    "directories",
    [...new Set([state.cwd, ...tree.shown.map((t) => t.cwd), ...tree.found.map(({ t }) => t.cwd)])],
    (cwd) => cwd,
  );
  const [earlier, setEarlier] = useState(new Set<string>());
  const rows = groupRows(tree, directories, remote, bases.rows, favorites, earlier);
  function folderHeading(item: DirectoryRow | OtherFolders) {
    const key = item.kind === "directory" ? item.cwd : otherFolders;
    const favorite = favorites.has(key);
    return (
      <DirectoryHeading
        key={`directory:${key}`}
        item={item}
        favorite={favorite}
        {...(item.kind === "directory" ? { drag: favorite ? dragFavorite(key) : bases.drag(key) } : {})}
        requests={tree.requests}
        tiers={tiers}
        toggle={() => directories.setOpen(key, !item.open)}
      />
    );
  }
  const owners = useOwners();
  const drag = useRailDrag(state, filtering, tree.order, owners);
  const markRoster = useMarkRoster(state);
  const archiveReasons = manualArchiveBlockReasons(state, new Set());
  const next = nextUnread(state, tiers, place, owners);
  function renderItem(item: GroupRow) {
    if (item.kind === "earlier")
      return (
        <button
          key={`earlier:${item.cwd}`}
          className="earlier"
          title={`${item.count} earlier conversations`}
          aria-expanded={item.open}
          onClick={() => {
            const next = new Set(earlier);
            if (item.open) next.delete(item.cwd);
            else next.add(item.cwd);
            setEarlier(next);
          }}
        >
          <svg viewBox="0 0 12 12">
            <path d="m4 3 3 3-3 3" />
          </svg>
          <span className="rail-label">Earlier conversations</span>
          <span className="directory-size">{item.count}</span>
        </button>
      );
    if (item.kind !== "row") return folderHeading(item);
    const { t, depth } = item;
    const branch = item.branch && (
      <RollUp
        t={t}
        below={item.branch.sub}
        open={item.branch.open}
        here={item.branch.here}
        depth={depth}
        onToggle={() => setOpen(t.id, !item.branch?.open)}
      />
    );
    return (
      <AgentRow
        key={t.name}
        roster={markRoster}
        teamSize={item.branch?.sub.count ?? 0}
        branch={branch}
        state={state}
        t={t}
        depth={depth}
        fresh={tiers.unseen.get(t.name) ?? 0}
        current={t === current}
        pinned={Boolean(t.pinned)}
        under={item.under}
        match={filter.trim() && !compact ? matchDetail(state, t, filter) : undefined}
        tiers={tiers}
        needs={needs}
        archiveReason={archiveReasons.get(t.name)}
      />
    );
  }
  const { marker, drawn: grown } = useGrowing<HTMLParagraphElement>(rows.length);
  const selectedIndex = current ? rows.findIndex((item) => item.kind === "row" && item.t.id === current.id) : -1;
  // Draw through the destination even when a link jumps past the progressive-render marker.
  const drawn = Math.min(rows.length, Math.max(80, grown, selectedIndex + 12));
  const position = useRosterPosition(current, expanded, filtering, selectedIndex);
  const controls = useRosterSearch(tree, section, position, remote, drawn, compact, filter, setFilter);
  const { askFilter, finishSearch, matchesInOrder, resetSearch, first } = controls;
  useAgentKeys(state, place, tiers, current, hasKids, isOpen, setOpen, askFilter, next, remote.foldAgent);

  function expandTeams(open: boolean) {
    finishSearch();
    if (open) {
      setLocal(true);
      directories.setMany([...bases.rows, ...favorites, otherFolders], true);
    }
    tree.setTeamsExpanded(open);
  }
  function locate() {
    resetSearch();
    setLocal(true);
    if (current) {
      directories.setMany(
        favorites.size && !favorites.has(current.cwd) ? [otherFolders, current.cwd] : [current.cwd],
        true,
      );
      const local = position.list.current?.querySelector<HTMLButtonElement>(
        '.rail-machine[data-local] .machine-fold[aria-expanded="false"]',
      );
      local?.click();
      tree.revealPath();
    }
    position.reveal();
  }
  const localRows = (
    <>
      {rows.slice(0, drawn).map(renderItem)}
      {drawn < rows.length && <p ref={marker} />}
      {!filtering && <FavoriteFolder state={state} />}
    </>
  );
  return (
    <>
      {browsing ? (
        remote.selector
      ) : (
        <RosterTools
          model={{ state, tiers, tree }}
          position={position}
          controls={controls}
          remote={remote}
          compact={compact}
          expanded={expanded}
          next={next}
          expandTeams={expandTeams}
          locate={locate}
        />
      )}
      <div
        ref={position.list}
        className="agents"
        data-folded={!expanded}
        onDragStart={drag}
        onKeyDown={(event) => {
          if (!plainArrow(event)) return;
          const row = (event.target as HTMLElement).closest<HTMLButtonElement>(
            "button[data-walk],button[data-address]",
          );
          if (!row) return;
          const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
          if (step) {
            event.preventDefault();
            const options = matchesInOrder();
            options[options.indexOf(row) + step]?.focus();
          }
          foldFocusedRow(event, row);
        }}
        onClickCapture={(event) => {
          if (
            !browsing &&
            filtering &&
            !event.shiftKey &&
            (event.target as HTMLElement).closest("[data-walk],[data-address]")
          )
            finishSearch();
        }}
      >
        {remote.header}
        <LocalAgents
          hostname={state.host.hostname}
          remote={remote}
          compact={compact}
          local={local}
          toggle={() => setLocal(!local)}
        >
          {emptyRoster(state, filtering, rows) && <FirstAgent />}
          {localRows}
        </LocalAgents>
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

// One folder tree for the desktop rail and the full-screen browser. The page
// owns its title and search, not the desktop section's expansion preference.
export function AgentFolders({
  state,
  tiers,
  needs,
  filter,
  setFilter,
}: {
  state: HostState;
  tiers: Tiers;
  needs: Need[];
  filter: string;
  setFilter: (filter: string) => void;
}) {
  const folds = useRailFolds("apple-pi-folds", filter);
  const place = { view: "agents" } as const;
  const tree = agentTree(state, needs, place, tiers, folds, filter, useRailOrder(), useState<StatusFilter>(""));
  return (
    <div className="rail browser-folders">
      <section className="roster" data-busy-workspace="true">
        <Agents
          state={state}
          place={place}
          tiers={tiers}
          needs={needs}
          filter={filter}
          setFilter={setFilter}
          tree={tree}
          setOpen={folds.setOpen}
          compact={false}
        />
      </section>
    </div>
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
type LiveCommand = HostState["commands"][number];

function CommandCapacity({ state, lost }: { state: HostState; lost: boolean }) {
  const { reserved, total, queued } = state.bash;
  const fill = total > 0 ? Math.min(1, reserved / total) : 0;
  const jump = queued > 0 && state.commands.some((c) => c.state === "queued");
  return (
    <div className="command-capacity">
      <span>
        <strong>
          {reserved} / {total}
        </strong>{" "}
        Bash units reserved
      </span>
      {jump ? (
        <button
          onClick={(e) => {
            const next = e.currentTarget
              .closest(".session-page")
              ?.querySelector<HTMLButtonElement>('.command-line[data-state="queued"] .command-reveal');
            next?.focus({ preventScroll: true });
            next?.scrollIntoView({ block: "center" });
          }}
        >
          {queued} queued <span aria-hidden="true">↓</span>
        </button>
      ) : (
        <span>{queued} queued</span>
      )}
      <div aria-hidden="true" data-over={reserved > total}>
        <i style={{ width: `${fill * 100}%` }} />
      </div>
      {lost && <p role="status">Disconnected · Last known commands</p>}
      {!lost && commandOwner() && state.commands.some((c) => !isCommandGeneration(c.generation)) && (
        <p role="status">
          Stop is disabled for commands without a run identifier. Older hosts need an update and restart.
        </p>
      )}
    </div>
  );
}

function CommandCheck({ c, title, keep, stop }: { c: LiveCommand; title: string; keep: () => void; stop: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const description = useId();
  const heading = useId();
  const [armed, setArmed] = useState(false);
  useLayoutEffect(() => {
    // The row can scroll under a second tap as the question appears.
    const arm = window.setTimeout(() => setArmed(true), 400);
    const el = panel.current!;
    el.querySelector("button")!.focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest" });
    return () => clearTimeout(arm);
  }, []);
  return (
    <div ref={panel} className="command-check" role="group" aria-labelledby={heading} aria-describedby={description}>
      <strong id={heading}>
        Stop #{c.id} · <bdi>{c.trajectory}</bdi> · {title}?
      </strong>
      <p id={description}>
        Removes this run from the queue or force-stops it if running. A later run won’t be stopped. Changes remain. The
        agent can continue.
      </p>
      <div>
        <button className="btn" onClick={keep}>
          Keep
        </button>
        <button
          className="btn primary stop"
          disabled={!armed}
          onClick={(e) => {
            if (e.detail <= 1) stop();
          }}
        >
          Stop command
        </button>
      </div>
    </div>
  );
}

const commandOwner = () => viewer()?.person.role === "owner";
function useCommandStop(c: LiveCommand, lost: boolean) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<"sending" | "requested" | "refused" | "unknown">();
  const trigger = useRef<HTMLButtonElement>(null);
  const readonly = lost || !commandOwner() || !isCommandGeneration(c.generation);
  const busy = result === "sending" || result === "requested";
  // A queued command may start while the human is reading the question.
  useLayoutEffect(() => setChecking(false), [c.command, c.state, c.started_at, readonly]);
  function keep() {
    setChecking(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function review() {
    if (readonly || !commandOwner() || busy) return;
    setResult(undefined);
    setChecking(true);
  }
  async function stop() {
    keep();
    if (!checking || lost || !commandOwner() || busy || !isCommandGeneration(c.generation)) return;
    setResult("sending");
    try {
      // An acknowledgement is not evidence of exit. Only the stream removes the row.
      const response = await api.cancelCommand(c.id, c.generation);
      setResult(response === null ? "refused" : response.requested === true ? "requested" : "unknown");
    } catch {
      setResult("unknown");
    }
  }
  return { checking, trigger, readonly, busy, review, keep, stop, result };
}
const commandFeedback = {
  sending: "Sending stop request…",
  requested: "Stop requested · Waiting for the host to report exit",
  refused: "Stop not confirmed. Check the host response before retrying.",
  unknown: "Could not confirm the stop. Check the command before retrying.",
};

function CommandSummary({ c, now, drag }: { c: LiveCommand; now: number; drag: DragProps }) {
  const queued = c.state === "queued";
  return (
    <span className="command-clock" {...drag} title={`Drag to reorder commands for ${c.trajectory}`}>
      <span>{queued ? "Queued" : "Running"}</span>
      <span>{elapsed(queued ? c.queued_at : (c.started_at ?? c.queued_at), now)}</span>
    </span>
  );
}
function commandMode(c: LiveCommand) {
  return [c.background && "pipe", c.steer_lines && "line watcher"].filter(Boolean).join(" · ");
}
function CommandRow({ c, now, lost, drag }: { drag: DragProps; c: LiveCommand; now: number; lost: boolean }) {
  const menu = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const meta = useId();
  const [shown, setShown] = useState<string>();
  const open = shown === c.command;
  useLayoutEffect(() => setShown(undefined), [c.command]);
  const title = actionTitle({ name: "bash", arguments: { command: c.command } });
  const mode = commandMode(c);
  const stop = useCommandStop(c, lost);
  useLayoutEffect(() => {
    const el = row.current!;
    return () => {
      if (!el.contains(document.activeElement)) return;
      const heading = el.closest(".session-page")?.querySelector("h1");
      queueMicrotask(() => {
        if (document.activeElement === document.body) heading?.focus({ preventScroll: true });
      });
    };
  }, []);
  return (
    <div
      className="command-line"
      ref={row}
      data-state={c.state}
      onKeyDown={(e) => {
        if (e.key === "Escape" && stop.checking) {
          e.preventDefault();
          e.stopPropagation();
          stop.keep();
        }
      }}
    >
      <div
        className="command-bar"
        onContextMenu={(e) => {
          e.preventDefault();
          showMenu(menu.current!, e.currentTarget, { x: e.clientX, y: e.clientY });
        }}
      >
        <CommandSummary c={c} now={now} drag={drag} />
        <button
          className="command-reveal"
          aria-expanded={open}
          aria-describedby={meta}
          aria-label={`${open ? "Hide" : "Show"} command #${c.id} · ${c.trajectory} · ${title}`}
          onClick={() => setShown(open ? undefined : c.command)}
        >
          <span>{title}</span>
          <small id={meta}>
            <span>
              #{c.id} · load {c.load}
            </span>
            {mode && <span>{mode}</span>}
          </small>
        </button>
        <button
          className="btn command-stop"
          ref={stop.trigger}
          disabled={stop.readonly}
          aria-disabled={stop.busy || stop.readonly}
          aria-label={`Stop command #${c.id} · ${c.trajectory} · ${title}`}
          aria-expanded={stop.checking}
          onClick={stop.checking ? stop.keep : stop.review}
        >
          Stop…
        </button>
      </div>
      <RailMenu menu={menu} label={`Actions for command ${c.id}`}>
        <button
          role="menuitem"
          disabled={stop.readonly || stop.busy}
          onClick={() => {
            menu.current!.hidePopover();
            stop.review();
          }}
        >
          <span>Stop command #{c.id}…</span>
        </button>
      </RailMenu>
      {stop.checking && <CommandCheck c={c} title={title} keep={stop.keep} stop={stop.stop} />}
      {stop.result && (
        <p className="command-feedback" role="status">
          #{c.id} · {commandFeedback[stop.result]}
        </p>
      )}
      {open && <pre tabIndex={0}>{c.command}</pre>}
    </div>
  );
}

function OwnerMark({ state, owner }: { state: HostState; owner: string }) {
  if (state.trajectories.some((t) => t.name === owner)) return <Mark state={state} name={owner} size="xs" />;
  return owner === "human" ? <HumanMark size="xs" /> : null;
}

export function LiveCommands({ state }: { state: HostState }) {
  const now = useNow();
  const lost = !useContext(Live);
  const owners = useRailList("owners", [...new Set(state.commands.map((c) => c.trajectory))], (owner) => owner);
  return (
    <section className="session-index">
      <div className="session-page command-page">
        <header>
          <h1 tabIndex={-1}>Live commands</h1>
          <button className="btn" onClick={visit(paths.terminals)}>
            Terminals
          </button>
        </header>
        <CommandCapacity state={state} lost={lost} />
        {owners.rows.map((owner) => (
          <CommandRows key={owner} state={state} owner={owner} drag={owners.drag(owner)} now={now} lost={lost} />
        ))}
        {!state.commands.length && !lost && <p className="session-empty">No commands running or queued</p>}
      </div>
    </section>
  );
}
function CommandRows({
  owner,
  state,
  drag,
  now,
  lost,
}: {
  owner: string;
  state: HostState;
  drag: DragProps;
  now: number;
  lost: boolean;
}) {
  const rows = state.commands.filter((c) => c.trajectory === owner);
  const list = useRailList(`machine:${owner}`, rows, (c) => `command:${c.id}`);
  return (
    <section className="command-owner">
      <h2 {...drag} title="Drag to reorder owners">
        <OwnerMark state={state} owner={owner} />
        <bdi>{owner}</bdi> <span>{rows.length}</span>
      </h2>
      {list.rows.map((c) => (
        <CommandRow
          key={`${c.id}:${c.queued_at}:${c.generation ?? ""}`}
          c={c}
          now={now}
          lost={lost}
          drag={list.drag(c)}
        />
      ))}
    </section>
  );
}

function nucleusPath(state: HostState | undefined, place: Place) {
  return place.view === "trajectory" && state?.trajectories.some((t) => t.name === place.name)
    ? paths.nucleus(place.name)
    : paths.home;
}
function unreadMessages(tiers: Tiers) {
  let total = 0;
  for (const [name, count] of tiers.unseen) {
    if (!tiers.done.has(name) && !tiers.snoozed.has(name)) total += count;
  }
  return total;
}

function openDecisionCount(state: HostState | undefined) {
  const forms = state?.elicitations?.filter((e) => e.status === "pending") ?? [];
  const discussions = state?.consultations?.filter((c) => c.elicitationId === null) ?? [];
  return forms.length + discussions.length;
}

function PlaceBadge({ count, label }: { count: number | undefined; label: string }) {
  if (!count) return null;
  const description = `${count} ${label}`;
  return (
    <span className="place-badge" title={description} aria-label={description} role="img">
      {count > 99 ? "99+" : count}
    </span>
  );
}

function TaskBadge({ state }: { state: HostState }) {
  const facts = useCardFacts(state, state.tasks);
  const count = state.tasks.filter((task) => {
    const lane = taskLane(task, Boolean(facts.get(task.id)?.running));
    return lane === "ready" || lane === "in work";
  }).length;
  return <PlaceBadge count={count} label="ready or in work" />;
}

function SupervisorDot({ state }: { state: HostState | undefined }) {
  const live = useContext(Live);
  return live && state?.supervisorRunning ? (
    <span className="place-working" title="Review in progress" role="img" aria-label="Review in progress" />
  ) : null;
}

// The workspace's places: Nucleus, time and the tasks, then the views agents made for the whole workspace.
function Navigation({
  state,
  place,
  unread,
  model,
}: {
  state?: HostState | undefined;
  place: Place;
  unread: number;
  model: RailModel | null;
}) {
  const count = useContext(CatchUpSummary)?.count;
  const root = projectDestination(useViewRoot());
  const mapPath = nucleusPath(state, place);
  useEffect(() => {
    if (place.view === "canvas") return;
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
  }, [place.view]);
  const space = state ? workspaceKey(state) : "";
  const nav = useNavigation(space);
  const { destinations, active } = useAppDestinations(state, nav.apps, goToView);
  const shortcuts = useRailShortcuts(place, model, unread, active);
  const links: Record<Native, DestinationSpec | false> = {
    nucleus: {
      title: "Nucleus",
      path: mapPath,
      current: place.view === "nucleus",
      icon: (
        <svg viewBox="0 0 18 18">
          <path d="M3 12A7.4 7.4 0 0 1 12 2m3 4A7.4 7.4 0 0 1 6 16" />
          <circle cx="9" cy="9" r="2.4" />
          <circle cx="14.5" cy="3.5" r="1.8" />
          <circle cx="3.5" cy="14.5" r="1.8" />
        </svg>
      ),
    },
    catchUp: {
      title: "Catch up",
      path: paths.catchUp,
      current: place.view === "catchUp",
      icon: <CatchUpGlyph />,
      badge: <PlaceBadge count={count} label="unread results" />,
    },
    time: {
      title: "Time",
      path: paths.timeline(),
      current: place.view === "timeline",
      icon: <TimeGlyph />,
    },
    tasks: {
      title: "Tasks",
      path: paths.tasks,
      current: !active && ["task", "tasks"].includes(place.view),
      icon: (
        <svg viewBox="0 0 18 18">
          <path d="M9 4h7M9 9h7M9 14h7M2 4l1 1 3-3M2 9l1 1 3-3M2 14l1 1 3-3" />
        </svg>
      ),
      badge: state && <TaskBadge state={state} />,
    },
    direction: localOwner() && {
      title: "Direction",
      path: paths.direction(),
      current: place.view === "direction",
      icon: <DirectionGlyph />,
    },
    decisions: {
      title: "Decisions",
      path: paths.decisions,
      current: place.view === "decisions",
      icon: <DecisionsGlyph />,
      badge: <PlaceBadge count={openDecisionCount(state)} label="open decisions" />,
    },
    supervisor: localOwner() && {
      title: "Supervisor",
      path: paths.supervisor(),
      current: place.view === "supervisor",
      icon: <SupervisorGlyph />,
      badge: <SupervisorDot state={state} />,
    },
    codebase: {
      title: "Codebase",
      path: projectPath(paths.codebase, root),
      current: place.view === "codebase",
      icon: (
        <svg viewBox="0 0 18 18">
          <path d="M3 9V3q0-1.5 1.5-1.5H11L15 6v9q0 1.5-1.5 1.5H12M10 2v5h5M4 11l-2.5 2.5L4 16m3-5 2.5 2.5L7 16" />
        </svg>
      ),
      badge: <SessionCount />,
    },
    changes: {
      title: "Git changes",
      path: projectPath(paths.changes, root),
      current: place.view === "changes",
      icon: <GitGlyph />,
    },
    ideas: localOwner() && {
      title: "Ideas",
      path: paths.ideas(),
      current: place.view === "ideas",
      icon: <IdeasGlyph />,
    },
    canvas: {
      title: "Canvas",
      path: paths.canvas(),
      current: place.view === "canvas",
      icon: <CanvasGlyph />,
      badge: <AvailableSessions canvas />,
    },
    terminals: {
      title: "Terminals",
      path: paths.terminals,
      current: ["terminal", "terminals"].includes(place.view),
      icon: (
        <svg viewBox="0 0 18 18">
          <rect x="1.5" y="3" width="15" height="12" rx="2" />
          <path d="m4.5 6.5 2.5 2.5-2.5 2.5m4.5 0h4" />
        </svg>
      ),
    },
    browsers: {
      title: "Browsers",
      path: paths.browsers,
      current: ["browser", "browsers"].includes(place.view),
      icon: (
        <svg viewBox="0 0 18 18">
          <circle cx="9" cy="9" r="7.5" />
          <ellipse cx="9" cy="9" rx="3.5" ry="7.5" />
          <path d="M2 9h14" />
        </svg>
      ),
    },
    ...shortcuts.places,
  };
  for (const [key, value] of Object.entries(links)) if (value) destinations.set(key, value);
  return (
    <section className="go-to" aria-label="Go to">
      <NavigationBar space={space} nav={nav} destinations={destinations} />
      {shortcuts.add}
      <button className="row go" title="Split right" onClick={chooseSplit}>
        <svg viewBox="0 0 18 18">
          <rect x="2" y="2" width="14" height="14" rx="2" />
          <path d="M9 2v14" />
        </svg>
        <span className="rail-label">Split right</span>
      </button>
      <DesktopUpdate />
      {shortcuts.settings}
    </section>
  );
}

type Navigator = "agents" | "place" | "timeline";
function defaultNavigator(view: Place["view"]): Navigator | undefined {
  if (view === "trajectory" || view === "network") return "agents";
  if (view === "apps") return "place";
  if (view === "timeline" || view === "place") return view;
  return undefined;
}

function localDestination(last: Place | undefined, model: RailModel) {
  const agents = model.state.trajectories;
  const previous =
    last?.view === "trajectory" ? agents.find((t) => t.name === last.name || t.id === last.name) : undefined;
  return previous ?? model.tree.shown[0] ?? agents[0];
}

function agentDestination(last: Place | undefined, model: RailModel, directory: ReturnType<typeof useDirectory>) {
  const peers = directory.data?.peers.filter((peer) => peer.online) ?? [];
  if (last?.view === "network") {
    const [host, id] = last.address.split("/");
    if (peers.find((peer) => peer.id === host)?.agents.some((agent) => agent.id === id))
      return paths.remote(last.address);
  }
  const agent = localDestination(last, model);
  if (agent) return paths.trajectory(agent.name);
  const peer = peers.find((peer) => peer.agents.length);
  return peer && paths.remote(`${peer.id}/${peer.agents[0]!.id}`);
}

// Remember selections in this window, including visits via links and Back.
function useRailShortcuts(place: Place, model: RailModel | null, unread: number, active: boolean) {
  const state = model?.state;
  const suggested = useViewRoot();
  const agents = useSection("agents");
  const directory = useDirectory();
  const lastAgent = useRef<Place | undefined>(undefined);
  const current = defaultNavigator(place.view);
  useLayoutEffect(() => {
    if (current === "agents") lastAgent.current = place;
  }, [current, place]);
  function createAgent() {
    const start = () => startAgentIn({ suggested });
    if (state?.network) chooseMachine(start);
    else start();
  }
  const desktop = useDesktopRail();
  function visitAgents() {
    if (!desktop) return openAgentBrowser();
    if (!model) return;
    const target = agentDestination(lastAgent.current, model, directory);
    if (!target) return startAgentIn({ suggested });
    openRail();
    if (!agents.expanded) agents.setExpanded(true);
    if (target !== location.pathname) go(target);
  }
  function visitApps() {
    openRail();
    go(paths.apps);
  }
  return {
    add: (
      <div className="rail-jump">
        {" "}
        <button className="spine-add" title="New agent" aria-label="Start an agent" onClick={createAgent}>
          <svg viewBox="0 0 18 18">
            <path d="M9 3v12M3 9h12" />
          </svg>
        </button>
      </div>
    ),
    settings: (
      <div className="rail-jump">
        {" "}
        <button className="spine-settings" aria-label="Settings" title="Settings" onClick={openSettings}>
          <svg viewBox="0 0 18 18">
            <path d="M7 5h9M2 13h9" />
            <circle cx="4.5" cy="5" r="2.3" />
            <circle cx="13.5" cy="13" r="2.3" />
          </svg>
        </button>
      </div>
    ),
    places: {
      agents: {
        title: "Agents",
        current: current === "agents" || place.view === "agents",
        open: visitAgents,
        description: unread ? `${unread} unread messages` : undefined,
        icon: (
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M3 3.5h9v8H7L3 14zm12 4h2V17l-4-2H9" />
          </svg>
        ),
        badge: <PlaceBadge count={unread} label="unread messages" />,
      },
      apps: !!state &&
        (state.views.length > 0 || viewer()?.person.role === "owner") && {
          title: "Apps",
          current: !active && current === "place",
          path: paths.apps,
          open: visitApps,
          icon: (
            <svg viewBox="0 0 18 18">
              <rect x="2" y="2" width="14" height="14" rx="2" />
              <path d="M2 7h14M8 7v9M11 13v-1m2 1v-3" />
            </svg>
          ),
        },
    },
  };
}

type RailProps = {
  compact: boolean;
  state: HostState | undefined;
  place: Place;
  needs: Need[];
  model: RailModel | null;
  filter: string;
  setFilter: (filter: string) => void;
  setOpen: (id: string, open: boolean) => void;
};
function railContent({ compact, state, place, needs, model, filter, setFilter, setOpen }: RailProps) {
  return {
    apps: <PlacesNav dismiss={toggleRail} />,
    needs: state && <NeedsYou state={state} needs={needs} />,
    agents: place.view !== "agents" && (
      <section className="roster" data-busy-workspace={(model?.tree.shown.length ?? 0) > 9 || undefined}>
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
    machine: null,
  };
}

function ContextSlot({ place }: { place: Place }) {
  if (place.view === "timeline") return <div id="time-navigation" />;
  return null;
}
function RailUtilities({ model, state, compact }: Pick<RailProps, "model" | "state" | "compact">) {
  return (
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
  );
}
function PlacesSpine({ children }: { children: ReactNode }) {
  const desktop = useDesktopRail();
  const labels = usePlacesLabels();
  return (
    <div className="rail-spine" data-labels={(desktop && labels) || undefined}>
      {desktop && (
        <button
          type="button"
          className="row go place-labels"
          aria-expanded={labels}
          aria-label="Places"
          title={`${labels ? "Hide" : "Show"} navigation labels · ${KEYS.anywhere.rail.keys[0]?.[0]}`}
          onClick={togglePlaces}
        >
          <svg viewBox="0 0 18 18" aria-hidden="true">
            <path d="M2.5 4h13m-13 5h13m-13 5h13" />
          </svg>
          <span className="rail-label">Places</span>
          {labels && <Kbd of={KEYS.anywhere.rail} />}
        </button>
      )}
      {children}
    </div>
  );
}
function useNavigator(place: Place, state: HostState | undefined) {
  const offered = useAppSidebar();
  const sidebar = (place.view === "place" || place.view === "task") && offered;
  // A fresh profile with a configured model already has one idle agent.
  const firstVisit = place.view === "nucleus" && state && state.trajectories.length <= 1;
  const panel = firstVisit
    ? "agents"
    : sidebar
      ? "app"
      : directDestination(place, state)
        ? undefined
        : defaultNavigator(place.view);
  return { sidebar, panel };
}
function RailDrawer({ compact, state, place, needs, model, filter, setFilter, setOpen }: RailProps) {
  const { sidebar, panel } = useNavigator(place, state);
  const sections = useSections(panel === "agents" ? "trajectory" : place.view);
  const active = compact ? undefined : panel;
  const unread = useUnreadMessages(model);
  const navigation = <Navigation model={model} state={state} place={place} unread={unread} />;
  const content = railContent({ model, compact: false, state, place, needs, filter, setFilter, setOpen });
  return (
    <div id="drawer" className="drawer" popover="auto">
      <RailPlaceLibrary />
      <nav
        className="rail"
        data-solo={!active || undefined}
        data-context={active === "agents" ? undefined : active}
        aria-label="Places"
      >
        <PlacesSpine>
          {navigation}
          {compact && panel && <RailToggle compact />}
        </PlacesSpine>
        <div className="rail-scroll" data-custom={active === "agents" || undefined}>
          {!compact && (sidebar ? <SidebarList sidebar={sidebar} /> : <ContextSlot place={place} />)}
          <Sections.Provider value={sections}>
            {sections.rows.map((id) => (
              <Fragment key={id}>{content[id]}</Fragment>
            ))}
          </Sections.Provider>
        </div>
        <RailUtilities model={model} state={state} compact={compact} />
      </nav>
    </div>
  );
}

type RailInputs = { state?: HostState | undefined; place: Place; needs: Need[] };

export function Rail(props: RailInputs) {
  // useRoute parses a fresh Place on every streamed preview. The rail depends on
  // the resolved place and URL (including query-only navigation), not the preview.
  return useMemo(
    () => <WorkspaceRail {...props} />,
    [props.state, props.needs, JSON.stringify(props.place), location.pathname, location.search],
  );
}

function WorkspaceRail({ state, place, needs }: RailInputs) {
  const tiers = useTiers(state, needs);
  const [filter, setFilter] = useState("");
  const status = useState<StatusFilter>("");
  const terms = status[0] ? `${filter} is:${status[0]}` : filter;
  const folds = useRailFolds("apple-pi-folds", terms);
  const { setOpen } = folds;
  const compact = useCompactRail();
  const order = useRailOrder();
  const model =
    state && tiers ? { state, tiers, tree: agentTree(state, needs, place, tiers, folds, terms, order, status) } : null;
  return (
    <FoldUnpinnedApps.Provider
      value={defaultNavigator(place.view) !== "place" && !state?.views.some((view) => view.pinned)}
    >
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
    </FoldUnpinnedApps.Provider>
  );
}

function SessionCount() {
  const status = useRoomStatus();
  if (status)
    return (
      <span
        className="code-session-status"
        data-status={status}
        title="Code session"
        aria-label={`Code session: ${status}`}
      >
        {status}
      </span>
    );
  return <AvailableSessions />;
}

function AvailableSessions({ canvas }: { canvas?: boolean }) {
  const { data, error } = useDirectory();
  const rooms = canvas ? data?.canvasRooms : data?.codeRooms;
  const count = rooms?.filter((room) => room.host.id !== data?.self.id).length;
  return error ? null : (
    <PlaceBadge count={count} label={canvas ? "available canvas sessions" : "available code sessions"} />
  );
}

function useUnreadMessages(model: RailModel | null) {
  const owners = useOwners();
  let unread = model ? unreadMessages(model.tiers) : 0;
  for (const owner of owners.values()) if (owner.live) unread += unreadMessages(owner.tiers);
  return unread;
}
