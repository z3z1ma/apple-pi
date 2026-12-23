// A directory listing is also the complete model for a collaborator. Only an
// owned machine can enrich it with native records and personal attention state.
import type { NetworkAgent } from "../core/network.ts";
import type { IsOpen } from "./rail-folds.ts";
import type { TrajectoryInfo } from "./api.ts";

export type RosterAgent = NetworkAgent & {
  record?: TrajectoryInfo;
  asks?: number;
  quiet?: boolean;
  archived?: boolean;
  hidden?: boolean;
  snoozed?: boolean;
};

type Facts = { word: string; failed: boolean };
function stateWords(a: RosterAgent, live: boolean) {
  const words = [a.state, a.visibility, a.quiet ? "quiet" : "active"];
  if (live && a.state === "running") words.push("working");
  if (a.needs) words.push("needs", "waiting", "asks");
  if (a.unread) words.push("unread");
  if (a.pinned) words.push("pinned");
  if (a.archived) words.push("leave", "archived", "done");
  if (a.snoozed) words.push("snoozed");
  return words;
}

function statusWords(state: string[], record?: TrajectoryInfo, facts?: Facts) {
  const status = [...state];
  if (record?.pending) status.push("queued");
  if (record?.select_wait) status.push("waiting");
  if (facts?.failed) status.push("failed");
  if (facts && ["settled", "finished", "cancelled"].includes(facts.word)) status.push("settled");
  return status;
}

export function matchesAgent(a: RosterAgent, peer: string, live: boolean, words: string[], facts?: Facts) {
  const state = stateWords(a, live);
  const status = statusWords(state, a.record, facts);
  const fields = [a.name, a.id, `${peer}/${a.id}`, `${peer}/${a.name}`, ...state];
  if (facts) {
    fields.push(...facts.word.split(" "));
    if (facts.failed) fields.push("failed");
    if (["finished", "cancelled"].includes(facts.word)) fields.push("settled");
  }
  if (a.record?.interrupted) fields.push("interrupted");
  if (a.record?.purpose) fields.push(...a.record.purpose.split(/[^\p{L}\p{N}_]+/u));
  const lower = fields.map((field) => field.toLowerCase());
  return words.every((word) =>
    word.startsWith("is:")
      ? status.includes(word.slice(3))
      : lower.some((field) => field.startsWith(word)) || a.cwd?.toLowerCase().includes(word),
  );
}

const empty = () => ({
  count: 0,
  unread: 0,
  asks: 0,
  working: 0,
  quiet: 0,
  idle: 0,
  spend: 0,
  blocked: 0,
  pinned: false,
  current: false,
});
export type Counts = ReturnType<typeof empty>;
function add(to: Counts, a: RosterAgent, current: string | undefined, children: Counts) {
  const working = a.state === "running";
  to.count += children.count + 1;
  to.unread += children.unread + (a.unread ?? 0);
  to.asks += children.asks + (a.asks ?? Number(!!a.needs));
  to.working += children.working + Number(working);
  to.quiet += children.quiet + Number(!!a.quiet);
  to.idle = to.count - to.working - to.quiet;
  to.spend += children.spend + (a.record?.cost ?? 0);
  to.blocked += children.blocked + Number(!!a.record?.directoryError);
  to.pinned ||= children.pinned || !!a.pinned;
  to.current ||= children.current || current === a.id;
}

export function directoryLabels(bases: Set<string>) {
  const basename = (path: string) => path.split("/").at(-1) || "/";
  const names = Map.groupBy(bases, basename);
  return (cwd: string) => {
    const name = basename(cwd);
    return names.get(name)!.length === 1 ? name : cwd;
  };
}

type Node = { agent: RosterAgent; depth: number; below: Counts; parent?: Node };
function originId(agent: RosterAgent) {
  return agent.detached ? undefined : (agent.parent ?? agent.startedBy);
}

// One preorder pass to establish rows, then sum from the leaves. No recursion
// or descendant arrays per ancestor, even for a very deep chain of forks.
function branch(agents: RosterAgent[], current: string | undefined, flat: boolean) {
  const visible = new Set(agents.map((a) => a.id));
  const parent = (a: RosterAgent) => {
    const id = originId(a);
    return !flat && id && visible.has(id) ? id : null;
  };
  const children = Map.groupBy(agents, parent);
  const stack: Node[] = (children.get(null) ?? []).map((agent) => ({ agent, depth: 0, below: empty() })).reverse();
  const rows: Node[] = [];
  for (const root of agents) {
    // A malformed cycle in a listing cannot hide agents or hang navigation.
    if (!stack.length && visible.has(root.id)) stack.push({ agent: root, depth: 0, below: empty() });
    while (stack.length) {
      const node = stack.pop()!;
      if (!visible.delete(node.agent.id)) continue;
      rows.push(node);
      for (const child of (children.get(node.agent.id) ?? []).reverse())
        stack.push({ agent: child, depth: node.depth + 1, below: empty(), parent: node });
    }
  }
  return { rows, totals: sumTree(rows, current) };
}

function sumTree(rows: Node[], current: string | undefined) {
  const totals = empty();
  for (let i = rows.length - 1; i >= 0; i--) {
    const { agent, parent, below } = rows[i]!;
    add(parent?.below ?? totals, agent, current, below);
  }
  return totals;
}

export type Disclosure = { key: string; open: boolean; totals: Counts };
export type RosterRow =
  | { kind: "directory"; key: string; label: string; cwd: string; leave: number; fold: Disclosure }
  | { kind: "leave"; key: string; cwd: string; fold: Disclosure }
  | {
      kind: "agent";
      key: string;
      agent: RosterAgent;
      depth: number;
      fold: Disclosure | undefined;
      origin: RosterAgent | undefined;
    };

function disclosure(key: string, totals: Counts, folds: IsOpen, filtering: boolean, defaultOpen: boolean): Disclosure {
  return { key, totals, open: folds(key, filtering || totals.current, defaultOpen) };
}

function agentRow(
  peer: string,
  agent: RosterAgent,
  depth: number,
  fold: Disclosure | undefined,
  all: Map<string, RosterAgent>,
): RosterRow {
  const id = originId(agent);
  const origin = id ? all.get(id) : undefined;
  return { kind: "agent", key: `${peer}/${agent.id}`, agent, depth, fold, origin };
}

function appendBranch(out: RosterRow[], nodes: Node[], peer: string, folds: IsOpen, all: Map<string, RosterAgent>) {
  for (let i = 0; i < nodes.length; i++) {
    const { agent, depth, below } = nodes[i]!;
    const defaultOpen = below.pinned || (below.count < 5 && below.quiet < below.count);
    const key = `${peer}/${agent.id}`;
    const fold = below.count ? disclosure(key, below, folds, false, defaultOpen) : undefined;
    out.push(agentRow(peer, agent, depth, fold, all));
    if (fold && !fold.open) i += below.count;
  }
}

export function remoteRows(
  peer: string,
  agents: RosterAgent[],
  current: string | undefined,
  folds: IsOpen,
  filtering: boolean,
  all: RosterAgent[],
) {
  const base = (a: RosterAgent) => a.cwd ?? "";
  const visible = Map.groupBy(agents, base);
  // Search already includes matching agents on leave as ordinary flat rows.
  // Otherwise keep even a wholly archived directory reachable under its own fold.
  const leave = Map.groupBy(filtering ? [] : all.filter((a) => a.hidden), base);
  const labelFor = directoryLabels(new Set(all.map(base)));
  const index = new Map(all.map((a) => [a.id, a]));
  const out: RosterRow[] = [];
  function appendLeave(cwd: string, archived: RosterAgent[], totals: Counts) {
    if (!archived.length) return;
    const key = `leave:${peer}/${cwd}`;
    // Putting the open conversation on leave should still hide its row.
    const fold = { key, totals, open: folds(key, false, false) };
    out.push({ kind: "leave", key, cwd, fold });
    if (fold.open) for (const agent of archived) out.push(agentRow(peer, agent, 1, undefined, index));
  }
  for (const cwd of new Set([...visible.keys(), ...leave.keys()])) {
    const { rows, totals } = branch(visible.get(cwd) ?? [], current, filtering);
    const archived = leave.get(cwd) ?? [];
    const hidden = empty();
    const leaf = empty();
    for (const agent of archived) add(hidden, agent, current, leaf);
    if (cwd) {
      const key = `directory:${peer}/${cwd}`;
      totals.current ||= hidden.current;
      const fold = disclosure(key, totals, folds, filtering, true);
      out.push({ kind: "directory", key, cwd, label: labelFor(cwd), leave: archived.length, fold });
      if (!fold.open) continue;
    }
    appendBranch(out, rows, peer, folds, index);
    appendLeave(cwd, archived, hidden);
  }
  return out;
}
