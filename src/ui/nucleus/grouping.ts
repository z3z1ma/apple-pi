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
  const loose = ranked.filter((a) => !a.needs && !protectedNames.has(a.name));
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
  return groups.sort((a, b) => b.active - a.active || b.members.length - a.members.length);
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

export function population(
  all: Agent[],
  focus: Agent,
  lens: Lens,
  ranked: Agent[],
  dependencies: Set<string>,
  records: Consultation[],
  expanded: string | null,
) {
  const limit = lens === "constellation" ? 36 : 12;
  const { groups, candidates } = disclosures(records, all, focus, ranked, dependencies, expanded, lens);
  // Derive disclosures *before* expansion: opening a cluster must not destroy
  // its own identity, or make the next tick promote a different set of agents.
  if (candidates.length > limit)
    groups.push(cluster(`more:${lens}:${focus.id}`, "More agents", "overflow", candidates.slice(limit), null));
  const open = groups.find((g) => g.id === expanded);
  const raised = open?.members.filter((a) => a !== focus) ?? [];
  const keep = candidates.filter((a) => open && (a.needs || dependencies.has(a.name)));
  const agents = [focus, ...new Set([...keep, ...raised, ...candidates])].slice(0, limit + 1);
  const visible = new Set(agents.map((a) => a.name));
  for (const g of groups) if (g.anchor && !visible.has(g.anchor)) g.anchor = null;
  return { agents, groups, expanded: open?.id ?? null };
}
