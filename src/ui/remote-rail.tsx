import { useRoomStatus } from "./workspace-rooms.ts";
import { Fragment, memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { NetworkAgent as Agent, NetworkDirectory, NetworkPeer } from "../core/network.ts";
import { isSideThreadName } from "../core/trajectory-name.ts";
import type { HostState } from "./api.ts";
import { agentFilterWords } from "./agent-library.tsx";
import { isArchived } from "./attention.ts";
import { activity, dollars, indexOf, primaryAgents } from "./facts.ts";
import { personalKey } from "./identity.ts";
import { Mark, PinGlyph } from "./marks.tsx";
import { networkDrop } from "./network-drop.ts";
import { machineHealth, type StreamIssue } from "./machine-health.ts";
import { MachineStatus } from "./network-diagnostics.tsx";
import { useOwnerIssues, useOwners, type OwnerSnapshot } from "./owner-snapshots.tsx";
import { visitAgent } from "./rail-visit.ts";
import { useRailFolds } from "./rail-folds.ts";
import { decodePreference, numberMap } from "./preferences.ts";
import {
  AgentIdentity,
  BranchFacts,
  DirectoryLabel,
  Unread,
  agentStatus,
  rowStatus,
  useRowFacts,
} from "./rail-facts.tsx";
import { machineName, useDirectory } from "./remote-directory.tsx";
import { RemoteMenu, remoteContextMenu, remoteMenuKey } from "./remote-menu.tsx";
import {
  matchesAgent,
  remoteRows,
  type Counts,
  type Disclosure,
  type RosterAgent,
  type RosterRow,
} from "./remote-roster.ts";
import { startRemote } from "./remote-start.tsx";
import { go, openSplit, paths, type Place } from "./route.ts";
import { useGrowing } from "./windowing.ts";
import "./remote-rail.css";

function withUnread(id: string, agents: Agent[]): RosterAgent[] {
  const read = decodePreference(localStorage.getItem(personalKey("apple-pi-read", id)), numberMap, {});
  return agents
    .filter((a) => !isSideThreadName(a.name))
    .map((a) => ({ ...a, unread: Math.max(0, (a.written ?? 0) - (read[a.id] ?? 0)) }));
}

// The directory is polled; a native snapshot supersedes it for membership,
// relationships and activity. Never join records across hosts by agent name.
function ownerAgents({ state, tiers, needs, order }: OwnerSnapshot, listing: Agent[]): RosterAgent[] {
  const visibility = new Map(listing.map((a) => [a.id, a.visibility]));
  const asks = Map.groupBy(needs, (n) => n.who);
  const { primaryKids, byName } = indexOf(state);
  const origins = new Map<string, string>();
  for (const [name, children] of primaryKids) {
    const parent = name && byName.get(name);
    if (parent) for (const child of children) origins.set(child.id, parent.id);
  }
  return primaryAgents(state)
    .sort(order.compare)
    .map((t) => {
      const count = asks.get(t.name)?.length ?? 0;
      const parent = origins.get(t.id);
      return {
        id: t.id,
        name: t.name,
        cwd: t.cwd,
        state: t.state,
        written: t.written,
        visibility: visibility.get(t.id) ?? "private",
        ...(parent && { parent }),
        record: t,
        pinned: !!t.pinned,
        needs: count > 0,
        asks: count,
        unread: tiers.unseen.get(t.name) ?? 0,
        archived: isArchived(tiers, t),
        hidden: tiers.done.has(t.name),
        quiet: tiers.quiet.has(t.name),
        snoozed: tiers.snoozed.has(t.name),
      };
    });
}

function machineListing(peer: NetworkPeer, owned: boolean, snapshot: OwnerSnapshot | undefined): RosterAgent[] {
  if (snapshot) return ownerAgents(snapshot, peer.agents);
  return owned ? withUnread(peer.id, peer.agents) : peer.agents;
}

function railName(peer: NetworkPeer, mine: Map<string, NetworkDirectory["self"][]>, owned: boolean) {
  // A host label is enough within Mine unless two accounts share a machine.
  return owned && mine.get(peer.host)?.length === 1 ? peer.host : machineName(peer);
}

export function machines(
  data: NetworkDirectory | undefined,
  stale: boolean,
  owners?: ReadonlyMap<string, OwnerSnapshot>,
  issues?: ReadonlyMap<string, StreamIssue>,
) {
  if (!data) return [];
  const mine = Map.groupBy(
    [data.self, ...data.peers].filter((peer) => peer.owner === data.self.owner),
    (peer) => peer.host,
  );
  return data.peers.map((peer) => {
    const owned = peer.owner === data.self.owner;
    const snapshot = owned ? owners?.get(peer.id) : undefined;
    return {
      id: peer.id,
      name: machineName(peer),
      shortName: railName(peer, mine, owned),
      user: peer.user,
      host: peer.host,
      owner: owned ? null : peer.owner,
      label: owned ? "Mine" : `Shared by ${peer.owner}`,
      owned,
      ...machineHealth(peer, data.online, stale, snapshot?.live, owned ? issues?.get(peer.id) : undefined),
      state: snapshot?.state,
      agents: machineListing(peer, owned, snapshot),
    };
  });
}
type Machine = ReturnType<typeof machines>[number];

function matchingAgents(host: Machine, words: string[]) {
  if (!words.length) return host.agents.filter((a) => !a.hidden);
  const fields = [host.id, host.host, host.user, host.name, ...host.label.split(/\s+/), host.status, "remote"].map(
    (s) => s.toLowerCase(),
  );
  const terms = words.filter((w) => !fields.some((s) => s.startsWith(w)));
  if (!terms.length) return host.agents;
  return host.agents.filter((a) =>
    matchesAgent(a, host.id, host.live, terms, a.record && host.state ? activity(host.state, a.record, 0) : undefined),
  );
}

const visit = (address: string) => (event: { shiftKey: boolean }) =>
  (event.shiftKey ? openSplit : go)(paths.remote(address));
const indent = (depth: number) => ({ "--agent-indent": `${Math.min(depth, 3) * 12}px` }) as CSSProperties;

function useRemoteStatus(host: Machine, a: RosterAgent, nestedLeave: boolean) {
  const t = a.record;
  const doing = useRowFacts(host.state, t, false)?.doing;
  if (doing && t) {
    const words = [
      a.archived && !nestedLeave && "on leave",
      a.snoozed && "snoozed",
      t.directoryError ? "Directory unavailable" : doing.words,
      t.pending > 0 && `${t.pending} queued`,
    ].filter(Boolean);
    return {
      text: words.join(" · "),
      label: agentStatus(t, doing, !!a.snoozed, !!a.archived && !nestedLeave),
      ring: doing.ring,
      style: rowStatus(doing, t),
    };
  }
  return listingStatus(host, a);
}

function listingStatus(host: Machine, a: RosterAgent) {
  const status = a.needs ? "Needs you" : a.state;
  const permission = a.visibility === "write" ? "Can write" : a.visibility === "contact" ? "Message only" : "Read only";
  return {
    label: undefined,
    text: host.owned ? status : status === "idle" ? permission : `${permission} · ${status}`,
    ring: a.state === "running" ? ("waiting" as const) : null,
    style: a.needs ? " attn-fact" : "",
  };
}

function Identity({ row: { agent, origin }, filtering }: { row: AgentRow; filtering: boolean }) {
  const under = filtering || agent.hidden ? origin?.name : undefined;
  return agent.record ? (
    <AgentIdentity t={agent.record} pinned={!!agent.pinned} under={under} />
  ) : (
    <span className="nm">
      <span className="who-name">{agent.name}</span>
      {agent.pinned && <PinGlyph on />}
    </span>
  );
}

function useReveal(active: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return ref;
}

type AgentRow = Extract<RosterRow, { kind: "agent" }>;
function useRowDetails(host: Machine, agent: RosterAgent, nestedLeave: boolean) {
  const t = agent.record;
  const status = useRemoteStatus(host, agent, nestedLeave);
  const text = host.live ? status.text : `last known: ${status.text}`;
  const cost = t ? dollars(t.cost) : null;
  const details = [text, cost, agent.unread && `${agent.unread} unread`, t?.purpose].filter(Boolean).join(" · ");
  const hint = host.owned && host.live ? "\nDouble-click to open in Nucleus" : "";
  return { text: host.live ? (status.label ?? text) : text, cost, status, details, hint, purpose: t?.purpose };
}

function rowData(agent: RosterAgent, waiting: boolean) {
  const t = agent.record;
  return {
    "data-state": agent.state,
    "data-fresh": !!agent.unread,
    "data-needs": !!agent.needs,
    "data-snoozed": !!agent.snoozed,
    "data-waiting": waiting && agent.state === "running",
    "data-interrupted": t?.interrupted,
    "data-pending": t?.pending,
    "data-fork": t?.parent_seq != null,
  };
}

function RemoteMark({
  host,
  row,
  status,
}: {
  host: Machine;
  row: AgentRow;
  status: ReturnType<typeof useRemoteStatus>;
}) {
  const { agent, depth, key: address } = row;
  return (
    <Mark
      name={agent.name}
      state={host.state}
      size={depth ? "sm" : "md"}
      id={host.owned ? agent.id : address}
      needs={!!agent.needs}
      ring={host.live ? status.ring : null}
    />
  );
}

function RemoteAgent({
  row,
  host,
  current,
  filtering,
  toggle,
}: {
  row: AgentRow;
  host: Machine;
  current: boolean;
  filtering: boolean;
  toggle: Toggle;
}) {
  const { agent, depth, key: address } = row;
  const nestedLeave = !!agent.hidden && !filtering;
  const { text, cost, status, details, hint, purpose } = useRowDetails(host, agent, nestedLeave);
  const ref = useReveal(current);
  return (
    <div
      className="agent-row remote-agent"
      style={indent(depth)}
      data-depth={depth}
      data-pinned={!!agent.pinned}
      data-on-leave={nestedLeave}
      onContextMenu={remoteContextMenu}
      onKeyDown={remoteMenuKey}
    >
      <button
        className="row trajectory"
        data-id={address}
        // The rail walks data-address for keyboard navigation and drag targets.
        data-address={host.live ? address : undefined}
        disabled={!host.live}
        draggable={host.live}
        ref={ref}
        data-depth={depth}
        {...rowData(agent, status.ring === "waiting")}
        {...networkDrop(host.id, agent.id, host.live && host.owned)}
        aria-current={current}
        aria-label={`${agent.name} on ${host.id} · ${details}`}
        title={[agent.name, host.label, address, agent.cwd, details].filter(Boolean).join(" · ") + hint}
        onClick={host.owned ? visitAgent(paths.remote(address), agent.id, host.id) : visit(address)}
      >
        <RemoteMark host={host} row={row} status={status} />
        <span className="who">
          <Identity row={row} filtering={filtering} />
          {purpose && (
            <span className="purpose" title={purpose}>
              {purpose}
            </span>
          )}
          <span className={`doing${status.style}`}>{text}</span>
        </span>
        <span className="side">
          {cost && <span className="cost">{cost}</span>}
          <Unread count={agent.unread ?? 0} />
        </span>
      </button>
      <RemoteMenu peer={host.id} agent={agent} live={host.live} origin={row.origin} />
      {row.fold && <RemoteBranch row={row} fold={row.fold} toggle={toggle} />}
    </div>
  );
}

function useMachineFolds(filter: string) {
  const { open: expanded, setOpen } = useRailFolds("apple-pi-machine-folds", filter);
  return useMemo(() => {
    function fold(id: string, reveal: boolean) {
      const open = expanded(id, reveal);
      return { open, toggle: () => setOpen(id, !open) };
    }
    return { expanded, fold, setOpen, toggle: (fold: Disclosure) => setOpen(fold.key, !fold.open) };
  }, [expanded, setOpen]);
}

type Fold = ReturnType<ReturnType<typeof useMachineFolds>["fold"]>;
function foldedFacts(agents: RosterAgent[]) {
  const visible = agents.filter((a) => !a.hidden);
  const unread = visible.reduce((n, a) => n + (a.unread ?? 0), 0);
  const asks = visible.reduce((n, a) => n + (a.asks ?? Number(!!a.needs)), 0);
  const working = visible.filter((a) => a.state === "running").length;
  return [asks && `${asks} asks`, unread && `${unread} new`, working && `${working} working`]
    .filter(Boolean)
    .join(" · ");
}

function localMachine(data: NetworkDirectory | undefined, hostname?: string) {
  return {
    name: hostname || data?.self.host || "This machine",
    id: data?.self.id,
    label: "Mine",
    status: "Local",
    connected: true,
  };
}

function useMachineLabel(host: Machine | undefined, count: number, open: boolean, hostname?: string) {
  const { data } = useDirectory();
  const { label: owner, name, id, status, connected } = host ?? localMachine(data, hostname);
  const activity = !open && host?.live ? foldedFacts(host.agents) : "";
  const label = [
    owner,
    name,
    id === name ? undefined : id,
    status,
    `${count} ${count === 1 ? "agent" : "agents"}`,
    activity,
  ]
    .filter(Boolean)
    .join(" · ");
  return { name: host?.shortName ?? name, label, status, activity, connected };
}

function MachineSession({ id }: { id: string }) {
  const status = useRoomStatus(id);
  if (!status) return null;
  return (
    <button
      className="machine-session rail-label"
      onClick={(event) => (event.shiftKey ? openSplit : go)(paths.remote(id, paths.codebase))}
    >
      Code session · {status}
    </button>
  );
}
function MachineHeading({
  host,
  hostname,
  count,
  fold,
  here,
  workspace,
}: {
  host?: Machine;
  hostname?: string;
  count: number;
  fold: Fold;
  here: boolean;
  workspace?: boolean;
}) {
  const { name, label, status, activity, connected } = useMachineLabel(host, count, fold.open, hostname);
  const ref = useReveal(!!workspace);
  return (
    <div className="rail-machine" data-local={!host || undefined} data-here={here && !fold.open}>
      <button
        className="machine-fold"
        title={label}
        aria-label={`${fold.open ? "Fold" : "Expand"} ${label}`}
        aria-expanded={fold.open}
        disabled={!!host && !host.agents.length}
        onClick={fold.toggle}
      >
        <svg className="machine-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m6 4 4 4-4 4" />
        </svg>
        <span className="machine-name rail-label">{name}</span>
        <span aria-hidden="true" className="rail-symbol">
          {name.slice(0, 2).toUpperCase()}
        </span>
        <span className="machine-count rail-label">{count}</span>
      </button>
      <MachineStatus id={host?.id} status={status} connected={connected} />
      {activity && <span className="machine-activity rail-label">{activity}</span>}
      {host?.owned && (
        <>
          <MachineSession id={host.id} />
          <div className="machine-actions">
            <button
              ref={ref}
              title={`Open ${host.id} workspace · Shift-click for split`}
              aria-label={`Open ${host.id}`}
              aria-current={workspace}
              disabled={!host.connected}
              onClick={visit(host.id)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M7 3H2v11h11V9M6 10l8-8M8 2h6v6" />
              </svg>
              <span>Workspace</span>
            </button>
            <button
              className="machine-new"
              title={`New agent on ${host.id}`}
              aria-label={`New agent on ${host.id}`}
              disabled={!host.connected}
              onClick={() => startRemote(host.id)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 2v12M2 8h12" />
              </svg>
              <span>New Agent</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function countsLabel(n: Counts) {
  const parts = [
    `${n.count} ${n.count === 1 ? "agent" : "agents"}`,
    `${n.working} working`,
    `${n.idle} active idle`,
    `${n.quiet} quiet`,
    `${n.unread} new`,
    `${n.asks} asks`,
  ];
  if (n.blocked) parts.push(`${n.blocked} blocked`);
  if (n.spend) parts.push(dollars(n.spend));
  return parts.join(" · ");
}

type Toggle = (fold: Disclosure) => void;
function DirectoryFacts({ n, leave }: { n: Counts; leave: number }) {
  return (
    <span className="remote-directory-counts rail-label">
      {n.asks > 0 && <span className="attn-fact">{n.asks} asks</span>}
      {n.blocked > 0 && <span className="fail-fact">{n.blocked} blocked</span>}
      <Unread count={n.unread} />
      {n.working > 0 && <span>{n.working} working</span>}
      {!n.count && leave > 0 && <span>{leave} on leave</span>}
    </span>
  );
}

function RemoteDirectory({ row, toggle }: { row: Extract<RosterRow, { kind: "directory" }>; toggle: Toggle }) {
  const { cwd, label, fold } = row;
  const { open, totals: n } = fold;

  const title = [cwd, countsLabel(n), row.leave && `${row.leave} on leave`].filter(Boolean).join(" · ");
  return (
    <div className="directory-heading" data-here={!open && n.current}>
      <button
        aria-expanded={open}
        aria-label={`${open ? "Fold" : "Open"} directory ${title}`}
        title={title}
        onClick={() => toggle(fold)}
      >
        <DirectoryLabel cwd={cwd} label={label} count={n.count} />
        {!open && <DirectoryFacts n={n} leave={row.leave} />}
      </button>
    </div>
  );
}

function RemoteBranch({ row, fold, toggle }: { row: AgentRow; fold: Disclosure; toggle: Toggle }) {
  const { open, totals } = fold;
  const title = countsLabel(totals);
  const action = open ? "Fold" : "Open";
  return (
    <div className="rollup" data-here={!open && totals.current}>
      <button
        className="fold"
        aria-expanded={open}
        title={title}
        aria-label={`${action} the agents under ${row.agent.name}: ${title}`}
        onClick={() => toggle(fold)}
      >
        <span className="chev" aria-hidden="true" />
        <BranchFacts {...totals} />
      </button>
    </div>
  );
}

type ListProps = { host: Machine; rows: RosterRow[]; current: string | undefined; filtering: boolean; toggle: Toggle };
function RemoteRows({ host, rows, current, filtering, toggle }: ListProps) {
  // Grow in pages, not one observer per agent. A keyboard jump or deep link
  // must reveal its target without waiting to scroll through earlier pages.
  const size = 32;
  const { marker, drawn } = useGrowing<HTMLParagraphElement>(Math.ceil(rows.length / size));
  const active = current ? rows.findIndex((row) => row.key === current) : -1;
  const end = Math.max(drawn * size, active + 2);
  return (
    <>
      {rows
        .slice(0, end)
        .map((row) =>
          row.kind === "directory" ? (
            <RemoteDirectory key={row.key} row={row} toggle={toggle} />
          ) : row.kind === "leave" ? (
            <Leave key={row.key} row={row} peer={host.id} toggle={toggle} />
          ) : (
            <RemoteAgent
              key={row.key}
              host={host}
              row={row}
              current={current === row.key}
              filtering={filtering}
              toggle={toggle}
            />
          ),
        )}
      {end < rows.length && <p ref={marker} />}
    </>
  );
}

type Projection = {
  host: Machine;
  agents: RosterAgent[];
  rows: RosterRow[];
  current: string | undefined;
  filtering: boolean;
  fold: Fold;
};
function Leave({
  row: { cwd, fold },
  peer,
  toggle,
}: {
  row: Extract<RosterRow, { kind: "leave" }>;
  peer: string;
  toggle: Toggle;
}) {
  const { open, totals } = fold;
  const label = [`Leave on ${peer}`, cwd, totals.count].filter(Boolean).join(" · ");
  return (
    <div className="rollup remote-leave" data-here={!open && totals.current}>
      <button className="fold" aria-expanded={open} title={label} aria-label={label} onClick={() => toggle(fold)}>
        <span className="chev" aria-hidden="true" />
        <span className="branch-size">Leave · {totals.count}</span>
        <span aria-hidden="true" className="rail-symbol">
          L
        </span>
      </button>
    </div>
  );
}

export function MachineContents({ name, children }: { name: string | undefined; children: ReactNode }) {
  if (!name) return children;
  return (
    <div className="machine-contents" role="group" aria-label={name}>
      {children}
    </div>
  );
}

const RemoteHost = memo(function RemoteHost({ model, toggle }: { model: Projection; toggle: Toggle }) {
  const { host, current, fold, agents } = model;
  const here = !!current?.startsWith(`${host.id}/`);
  return (
    <div
      data-remote-host={host.id}
      className="remote-host"
      onKeyDown={(event) => {
        // A stale row's copy menu has no walk target. Don't let pin/leave
        // shortcuts fall through to the unrelated agent in the main pane.
        if (!host.live && (event.key === "p" || event.key === "d")) event.stopPropagation();
      }}
    >
      <MachineHeading host={host} count={agents.length} fold={fold} here={here} workspace={current === host.id} />
      {!host.live && <DirectoryRetry peer={host.id} />}
      {fold.open && (
        <MachineContents name={host.name}>
          <RemoteRows {...model} toggle={toggle} />
        </MachineContents>
      )}
    </div>
  );
});
function Owner({ label }: { label: string }) {
  return (
    <h3 className="rail-owner" title={label}>
      <span className="rail-label">{label}</span>
      <span className="rail-symbol" aria-hidden="true">
        {label === "Mine" ? "Me" : label.slice("Shared by ".length).slice(0, 2)}
      </span>
    </h3>
  );
}

function MachineFilter({ hosts, value, choose }: { hosts: Machine[]; value: string; choose: (id: string) => void }) {
  return (
    <select
      className="machine-filter"
      aria-label="Filter by machine"
      value={value}
      onChange={(event) => choose(event.target.value)}
    >
      <option value="">All machines</option>
      <option value="local">This machine</option>
      {hosts.map((host) => (
        <option key={host.id} value={`remote:${host.id}`}>
          {host.label} · {host.name}
          {host.name !== host.id && ` (${host.id})`}
        </option>
      ))}
    </select>
  );
}

type Choices = ReturnType<typeof useMachineFolds>;
function projection(host: Machine, words: string[], current: string | undefined, choices: Choices): Projection {
  const active = current?.startsWith(`${host.id}/`) ? current.slice(host.id.length + 1) : undefined;
  const filtering = words.length > 0;
  const agents = matchingAgents(host, words);
  const fold = choices.fold(`remote:${host.id}`, filtering || !!active);
  const rows = fold.open ? remoteRows(host.id, agents, active, choices.expanded, filtering, host.agents) : [];
  return { host, agents, rows, fold, current, filtering };
}

// Every owner update invalidates the owners map, and every directory poll
// supplies fresh JSON, even for untouched machines. Reuse a projection only
// when *all* its inputs match, including order, permissions and live state.
// Native records and state require identity. A claim is itself polled JSON.
function sameFields<T extends object>(a: T, b: T) {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
}

function sameAgent(a: RosterAgent, b: RosterAgent) {
  if (a.claim === b.claim) return sameFields(a, b);
  return !!a.claim && !!b.claim && sameFields(a.claim, b.claim) && sameFields(a, { ...b, claim: a.claim });
}

function sameHost({ agents, ...facts }: Machine, { agents: next, ...other }: Machine) {
  return (
    sameFields(facts, other) &&
    (agents === next || (agents.length === next.length && agents.every((a, i) => sameAgent(a, next[i]!))))
  );
}

function projector(words: string[], current: string | undefined, choices: Choices) {
  let previous = new Map<string, Projection>();
  return (hosts: Machine[], scope: string) => {
    const visible = hosts
      .filter((host) => !scope || scope === `remote:${host.id}`)
      .map((host) => {
        const prior = previous.get(host.id);
        // A folded machine has no tree or mounted rows to save.
        return prior?.fold.open && sameHost(prior.host, host) ? prior : projection(host, words, current, choices);
      })
      .filter((model) => !words.length || model.agents.length);
    previous = new Map(visible.map((model) => [model.host.id, model]));
    return groupMachines(visible, choices);
  };
}

function groupMachines(visible: Projection[], choices: Choices) {
  const groups = Map.groupBy(visible, (model) => model.host.owner);
  const mine = groups.get(null) ?? [];
  groups.delete(null);
  const ordered = [...mine, ...[...groups.values()].flat()];
  const first = ordered.find((m) => m.host.live && m.agents.length);
  function foldAgent(address: string, expand: boolean) {
    const model = ordered.find((m) => address.startsWith(`${m.host.id}/`));
    if (!model?.host.live) return;
    const row = model.rows.find((r) => r.key === address);
    if (row?.kind !== "agent") return;
    if (row.fold && (expand || row.fold.open)) choices.setOpen(row.key, expand);
    else if (!expand && row.origin) go(paths.remote(`${model.host.id}/${row.origin.id}`));
  }
  return {
    mine,
    groups,
    foldAgent,
    count: ordered.reduce((n, m) => n + m.agents.length, 0),
    first: first ? paths.remote(`${first.host.id}/${first.agents[0]!.id}`) : undefined,
  };
}
// Choosing a machine is deliberate, even when another agent is still open.
// Only a subsequent navigation (e.g. Next unread) can clear a mismatched scope.
function useScope(hosts: Machine[], place: Place) {
  const [selected, choose] = useState("");
  const destination =
    place.view === "network" ? `remote:${place.address.split("/")[0]}` : place.view === "trajectory" ? "local" : "";
  const path = location.pathname;
  useLayoutEffect(() => {
    if (destination) choose((before) => (before === destination ? before : ""));
  }, [path, destination]);
  const scope = selected === "local" || hosts.some((host) => `remote:${host.id}` === selected) ? selected : "";
  const selector = hosts.length > 0 && <MachineFilter hosts={hosts} value={scope} choose={choose} />;
  return { scope, selector };
}

function retryLabels(peer: string | undefined, data: NetworkDirectory | undefined, error: string) {
  if (peer)
    return {
      reason: "Directory",
      title: `Refresh the directory for ${peer}. Workspace streams reconnect automatically.`,
      label: `Retry directory for ${peer}`,
    };
  const reason = error && data?.online ? "Directory unavailable" : "Network unavailable";
  return { reason, title: error || data?.relayIssue, label: `${reason} · Retry` };
}

function DirectoryRetry({ peer }: { peer?: string }) {
  const { data, error, refresh } = useDirectory();
  const unavailable = !!error || data?.online === false;
  if (peer && unavailable) return null; // One global Retry when the directory itself is down.
  if (!peer && !unavailable) return null;
  const { reason, title, label } = retryLabels(peer, data, error);
  return (
    <button className="link remote-retry" title={title} aria-label={label} onClick={refresh}>
      <span className="rail-label">{reason} · Retry</span>
      <span className="rail-symbol">↻</span>
    </button>
  );
}

function useMachines(state: HostState, place: Place) {
  const { data, error } = useDirectory();
  const owners = useOwners();
  const issues = useOwnerIssues();
  const hosts = useMemo(() => machines(data, Boolean(error), owners, issues), [data, error, owners, issues]);
  const { scope, selector } = useScope(hosts, place);
  const retry = state.network && <DirectoryRetry />;
  const localGroup = state.network ? state.host.hostname : undefined;
  return { hosts, localGroup, scope, selector, retry, current: place.view === "network" ? place.address : undefined };
}

function wantsLocal(words: string[], place: Place) {
  return words.length > 0 || place.view === "trajectory";
}

export function useRemoteRail(state: HostState, filter: string, place: Place, localCount: number) {
  const { hosts, localGroup, scope, selector, retry, current } = useMachines(state, place);
  const words = useMemo(() => agentFilterWords(filter), [filter]);
  const choices = useMachineFolds(filter);
  const local = choices.fold("local", wantsLocal(words, place));
  const project = useMemo(() => projector(words, current, choices), [words, current, choices]);
  const { mine, groups, count, first, foldAgent } = useMemo(() => project(hosts, scope), [project, hosts, scope]);
  const { toggle } = choices;
  const localVisible = !scope.startsWith("remote:");
  const showLocal = localVisible && (!words.length || localCount > 0);
  const row = (model: Projection) => <RemoteHost key={model.host.id} model={model} toggle={toggle} />;
  const grouped = !!localGroup;
  const header = grouped && (
    <>
      {(showLocal || mine.length > 0) && <Owner label="Mine" />}
      {showLocal && (
        <MachineHeading
          hostname={state.host.hostname}
          count={localCount}
          fold={local}
          here={place.view === "trajectory"}
        />
      )}
    </>
  );
  const rows = (
    <>
      {retry}
      {mine.map(row)}
      {[...groups].map(([owner, list]) => (
        <Fragment key={owner}>
          <Owner label={list[0]!.host.label} />
          {list.map(row)}
        </Fragment>
      ))}
    </>
  );

  return {
    header,
    rows,
    selector,
    foldAgent,
    first,
    count: count + (localVisible ? localCount : 0),
    localVisible,
    localGroup,
    localOpen: !grouped || (showLocal && local.open),
    scoped: !!scope,
  };
}
