import { interleave } from "./workspace-map.ts";
import { consultationTerminal, type Consultation } from "../../core/consultation.ts";
import type { Agent, AgentGroup, Lens } from "./model-data.ts";

export function working(a: Agent) {
  return a.commands.length > 0 || a.t.state === "running";
}

function cluster(
  id: string,
  label: string,
  kind: AgentGroup["kind"],
  members: Agent[],
  anchor: string | null,
): AgentGroup {
  return { id, label, kind, members, anchor, active: members.filter(working).length };
}

function round(c: Consultation, members: Agent[], requester: Agent | undefined) {
  const group = cluster(
    `consultation:${c.id}`,
    `Consultation #${c.id} · ${c.title}`,
    "consultation",
    members,
    requester?.name ?? null,
  );
  const p = c.progress;
  group.progress = c.phase.replaceAll("_", " ") + (p ? ` · ${p.completed}/${p.total} complete` : "");
  group.active = p?.running ?? 0;
  return group;
}

// Consultation branches never join the roster. Show their actual round progress,
// and drill into their *participants*, not fabricated branch recipients.
function consultations(records: Consultation[], all: Agent[], nearby: Set<string>) {
  const byId = new Map(all.map((a) => [a.id, a]));
  const groups: AgentGroup[] = [];
  for (const c of records) {
    if (consultationTerminal(c.phase)) continue;
    const members = c.participants.flatMap((p) => byId.get(p.id) ?? []);
    if (!members.length) continue;
    const requester = byId.get(c.requesterId ?? "");
    if (!nearby.has(c.requesterId ?? "") && !members.some((a) => nearby.has(a.id))) continue;
    groups.push(round(c, members, requester));
  }
  return groups;
}

// Track each delegate's subtree once, even for deeply nested spawn chains.
function delegates(focus: Agent, ranked: Agent[]) {
  const children = Map.groupBy(ranked, (a) => a.parent);
  const owners = new Map<Agent, Agent>();
  for (const first of children.get(focus.name) ?? []) {
    for (const child of children.get(first.name) ?? []) owners.set(child, first);
  }
  for (const [node, first] of owners) {
    for (const child of children.get(node.name) ?? []) owners.set(child, first);
  }
  return owners;
}

function branches(focus: Agent, ranked: Agent[], protectedNames: Set<string>) {
  const owners = delegates(focus, ranked);
  // Active counts are live badges, not a page or cluster ordering key.
  const loose = ranked
    .filter((a) => !a.needs && !protectedNames.has(a.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const groups: AgentGroup[] = [];
  const folded = new Set<Agent>();
  for (const [leader, members] of Map.groupBy(loose, (a) => owners.get(a))) {
    if (!leader || members.length < 6) continue;
    groups.push(cluster(`branch:${leader.id}`, `${leader.name}’s crew`, "branch", members, leader.name));
    for (const member of members) folded.add(member);
  }
  const forks = loose.filter((a) => a.fork && !folded.has(a));
  const parents = new Map([focus, ...ranked].map((a) => [a.name, a]));
  for (const [name, members] of Map.groupBy(forks, (a) => a.parent)) {
    const parent = name && parents.get(name);
    if (!parent || members.length < 5) continue;
    groups.push(cluster(`forks:${parent.id}`, `${parent.name}’s forks`, "branch", members, parent.name));
  }
  return groups.sort((a, b) => b.members.length - a.members.length || a.id.localeCompare(b.id));
}

// A newly busy neighbor should not close a group a person is reading.
function seats(options: AgentGroup[], expanded: string | null) {
  const visible = options.slice(0, 3);
  const pinned = options.find((g) => g.id === expanded);
  if (pinned && !visible.includes(pinned)) visible[2] = pinned;
  return visible;
}

// A reviewer can also be a delegate. Give it one place in the collapsed
// picture, unless its request or a direct wait needs to remain visible.
function disclosures(
  records: Consultation[],
  all: Agent[],
  focus: Agent,
  ranked: Agent[],
  dependencies: Set<string>,
  expanded: string | null,
  lens: Lens,
) {
  const nearby = new Set(lens === "orbit" ? [focus.id] : [focus.id, ...ranked.map((a) => a.id)]);
  const rounds = seats(consultations(records, all, nearby), expanded);
  const reserved = new Set(dependencies);
  for (const group of rounds) for (const member of group.members) reserved.add(member.name);
  const groups = seats([...rounds, ...branches(focus, ranked, reserved)], expanded);
  const folded = new Set(groups.flatMap((g) => g.members));
  const candidates = ranked.filter((a) => !folded.has(a) || a.needs || dependencies.has(a.name));
  return { groups, candidates };
}

// One very large family still fits on a single track. With several active
// crews, spend the extra seats on their parents instead of orphaning the
// busy leaves. Preserve the protected prefix and the normal overflow path.
function capacity(lens: Lens, agents: Agent[]) {
  if (lens === "constellation") return 36;
  if (lens !== "gravity") return 12;
  const crews = new Set(agents.filter((a) => working(a) && a.parent).map((a) => a.parent));
  return 12 + Math.min(12, Math.max(0, crews.size - 1) * 3);
}
function seatsForCrews(pool: Agent[], dependencies: Set<string>, limit: number) {
  if (pool.length <= limit) return pool;
  const byName = new Map(pool.map((a) => [a.name, a]));
  const seats = new Set(pool.filter((a) => dependencies.has(a.name) || a.needs));
  for (const agent of pool) {
    if (seats.size >= limit) break;
    seats.add(agent);
    const parent = byName.get(agent.parent ?? "");
    if (parent && working(agent)) seats.add(parent);
  }
  return [...seats, ...pool.filter((a) => !seats.has(a))];
}
function order(lens: Lens, pool: Agent[], dependencies: Set<string>, limit: number) {
  if (lens === "gravity") return seatsForCrews(pool, dependencies, limit);
  return lens === "constellation" ? interleave(pool, limit) : pool;
}

// Rank on entry or a real roster change. Remember only identities and the
// seat budget, never stale agent objects, group counts, edges or tie reasons.
export type Seating = { focus: string; lens: Lens; ids: string[]; limit: number };
function seatingFor(pool: Agent[], focus: Agent, lens: Lens, dependencies: Set<string>, previous?: Seating) {
  const current = new Map(pool.map((a) => [a.id, a]));
  if (
    previous?.focus === focus.id &&
    previous.lens === lens &&
    previous.ids.length === pool.length &&
    previous.ids.every((id) => current.has(id))
  ) {
    const candidates = previous.ids.map((id) => current.get(id)!);
    // A new direct wait or human request may still displace a non-urgent
    // seat. Keep the underlying order so that resolving it restores the map.
    const urgent = (a: Agent) => dependencies.has(a.name) || !!a.needs;
    if (candidates.slice(previous.limit).some(urgent)) candidates.sort((a, b) => Number(urgent(b)) - Number(urgent(a)));
    return { seating: previous, candidates };
  }
  const limit = capacity(lens, pool);
  const candidates = order(lens, pool, dependencies, limit);
  return { seating: { focus: focus.id, lens, ids: candidates.map((a) => a.id), limit }, candidates };
}

// Keep a populated family's parent in view as a landmark. Without this,
// opening the overflow makes every child of a hidden parent look like a
// separate system. Use only visible-roster parents outside the opened set.
function landmarks(agents: Agent[], candidates: Agent[], limit: number) {
  const parents = Map.groupBy(agents, (a) => a.parent);
  const chosen = new Set(agents);
  const count = (a: Agent) => parents.get(a.name)?.length ?? 0;
  const hubs = candidates.filter((a) => !chosen.has(a) && count(a) > 0).sort((a, b) => count(b) - count(a));
  agents.push(...hubs.slice(0, Math.max(0, limit + 1 - agents.length)));
}

function expandedPage(
  open: AgentGroup,
  focus: Agent,
  candidates: Agent[],
  dependencies: Set<string>,
  limit: number,
  page: number,
) {
  // Keep urgent dependencies on the map, but use the rest of the seats for
  // just the expanded group. Don't refill its last page with unrelated agents.
  const keep = candidates.filter((a) => a.needs || dependencies.has(a.name));
  const reserved = new Set([focus, ...keep]);
  const members = open.members.filter((a) => !reserved.has(a));
  const size = Math.max(1, limit - keep.length);
  const pages = Math.max(1, Math.ceil(members.length / size));
  const index = Math.min(page, pages - 1);
  const offset = index * size;
  const agents = [...reserved, ...members.slice(offset, offset + size)];
  const window = {
    index,
    pages,
    start: offset + 1,
    end: Math.min(members.length, offset + size),
    total: members.length,
  };
  return { agents, window };
}

function clearHiddenAnchors(groups: AgentGroup[], agents: Agent[]) {
  const visible = new Set(agents.map((a) => a.name));
  for (const g of groups) if (g.anchor && !visible.has(g.anchor)) g.anchor = null;
}

export function population(
  all: Agent[],
  focus: Agent,
  lens: Lens,
  ranked: Agent[],
  dependencies: Set<string>,
  records: Consultation[],
  expanded: string | null,
  page = 0,
  previous?: Seating,
) {
  const { groups, candidates: pool } = disclosures(records, all, focus, ranked, dependencies, expanded, lens);
  const { seating, candidates } = seatingFor(pool, focus, lens, dependencies, previous);
  const { limit } = seating;
  // Derive disclosures *before* expansion: opening a cluster must not destroy
  // its own identity, or make the next tick promote a different set of agents.
  if (candidates.length > limit)
    groups.push(cluster(`more:${lens}:${focus.id}`, "More agents", "overflow", candidates.slice(limit), null));
  const open = groups.find((g) => g.id === expanded);
  const { agents, window } = open
    ? expandedPage(open, focus, candidates, dependencies, limit, page)
    : { agents: [focus, ...candidates.slice(0, limit)], window: undefined };
  if (open && lens !== "orbit") landmarks(agents, candidates.slice(0, limit), limit);
  clearHiddenAnchors(groups, agents);
  return { agents, groups, window, seating, expanded: open?.id ?? null };
}
