import type { Identity } from "./identity.ts";
import { systems, workspaceEdges, type System } from "./workspace-map.ts";
import type { Consultation } from "../../core/consultation.ts";
import { orbit, type OrbitContext, type Tie } from "./orbit.ts";
import { population, working, type Seating } from "./grouping.ts";
import type { Command, DeliveryDetails, HostEvent, TaskInfo, TrajectoryInfo } from "../api.ts";

export type Lens = "orbit" | "gravity" | "constellation";
export type Status =
  | "running"
  | "thinking"
  | "tool"
  | "waiting"
  | "needs"
  | "held"
  | "idle"
  | "error"
  | "cancelled"
  | "done";
export type Agent = {
  identity: Identity;
  network?: { host: string; label: string; name: string; address: string; owned?: boolean };
  name: string;
  id: string;
  t: TrajectoryInfo;
  status: Status;
  activity: string;
  heat: number;
  parent: string | null;
  depth: number;
  fork: boolean;
  commands: Command[];
  needs: number;
  task: TaskInfo | null;
  onLeave?: boolean;
  recession?: number;
};
export type Edge = {
  task?: string;
  at?: number;
  from: string;
  to: string;
  kind: "spawn" | "fork" | "wait" | "message" | "task";
};
export type SceneEvent = Omit<Edge, "kind"> & {
  id: string;
  at: number;
  kind: Exclude<Edge["kind"], "task"> | "tool" | "done" | "error" | "needs";
  label: string;
};
export type AgentGroup = {
  id: string;
  label: string;
  kind: "consultation" | "branch" | "overflow";
  members: Agent[];
  active: number;
  anchor: string | null;
  progress?: string;
};
export type Scene = {
  seating?: Seating;
  contacts?: { from: string; to: string; at: number; delivery?: { entry: string; at: number } }[];
  systems?: System[];
  ties?: Map<string, Tie>;
  groups?: AgentGroup[];
  expanded?: string | null;
  window?: undefined | { index: number; pages: number; start: number; end: number; total: number };
  focus: Agent;
  agents: Agent[];
  all: Agent[];
  edges: Edge[];
  events: SceneEvent[];
};

// The bounded live journal never stores message text, tool arguments, or partial output.
export function entrySignal({
  trajectory,
  entry: { entry, source },
}: Extract<HostEvent, { type: "entry" }>): SceneEvent | null {
  const signal = {
    from: trajectory,
    to: trajectory,
    at: Date.parse(entry.timestamp),
    id: `entry:${trajectory}:${entry.id}`,
  };
  if (entry.type === "custom_message") {
    if (source === "human") return { ...signal, kind: "message", label: "human message" };
    if (source !== "peer") return null;
    const details = entry.details as DeliveryDetails | undefined;
    return details?.sender ? { ...signal, kind: "message", from: details.sender, label: "message" } : null;
  }
  if (entry.type === "compaction") return { ...signal, kind: "tool", label: "checkpoint" };
  if (entry.type !== "message" || entry.message.role !== "toolResult") return null;
  const { toolName, isError } = entry.message;
  return { ...signal, kind: isError ? "error" : "tool", label: toolName };
}

function lastActive(a: Agent) {
  const t = a.t;
  return Math.max(
    Date.parse(t.last_entry_at ?? t.created_at),
    Date.parse(t.idle_since ?? t.created_at),
    Date.parse(t.last_completion?.completedAt ?? t.created_at),
  );
}

// Fresh completions linger at full strength; fade over minutes rather than
// snapping on a status change. A live dependency or request stays legible.
export function recession(a: Agent, now: number) {
  if (a.needs || working(a) || a.t.pending) return 0;
  const age = Math.max(0, now - lastActive(a) - 15_000);
  const ceiling = a.t.select_wait || a.status === "error" ? 0.45 : 1;
  return (ceiling * age) / (age + 120_000);
}

function urgency(a: Agent) {
  if (a.needs) return 4;
  if (working(a)) return 3;
  if (a.t.pending || a.status === "error") return 2;
  return 0;
}
function highestPriority(all: Agent[]) {
  let best: Agent | undefined;
  for (const a of all) {
    if (!best || (urgency(a) - urgency(best) || lastActive(a) - lastActive(best)) > 0) best = a;
  }
  return best;
}

// Prefer a working agent's root so opening Nucleus starts with its crew in view.
export function defaultFocus(roster: Agent[]) {
  const all = roster.filter((a) => !a.onLeave);
  const working = all.filter((a) => a.t.state === "running");
  const candidate = working.find((a) => !a.parent) ?? working[0] ?? all.find((a) => a.needs) ?? highestPriority(all);
  const byName = new Map(all.map((a) => [a.name, a]));
  let root = candidate;
  while (root?.parent) root = byName.get(root.parent);
  return root ?? candidate;
}

function distances(all: Agent[], focus: Agent) {
  const family = new Map(all.map((a) => [a.name, [] as string[]]));
  for (const a of all)
    if (a.parent) {
      family.get(a.parent)?.push(a.name);
      family.get(a.name)!.push(a.parent);
    }
  const distance = new Map([[focus.name, 0]]);
  for (const [name, d] of distance) {
    for (const next of family.get(name) ?? []) if (!distance.has(next)) distance.set(next, d + 1);
  }
  return distance;
}

function ranked(all: Agent[], focus: Agent, lens: Lens) {
  const distance = distances(all, focus);
  const candidates = all.filter((a) => a !== focus);
  const dependencies = new Set(lens === "gravity" ? focus.t.select_wait?.agents : []);
  if (lens === "gravity")
    for (const a of candidates) if (a.t.select_wait?.agents?.includes(focus.name)) dependencies.add(a.name);
  // Compare numbers, not timestamps: a busy map can compare the same
  // trajectory dozens of times on each scene refresh.
  const ranks = candidates.map((agent) => ({
    agent,
    dependency: Number(dependencies.has(agent.name)),
    urgency: urgency(agent),
    active: lastActive(agent),
    distance: distance.get(agent.name) ?? Infinity,
  }));
  ranks.sort(
    (a, b) => b.dependency - a.dependency || b.urgency - a.urgency || b.active - a.active || a.distance - b.distance,
  );
  return { candidates: ranks.map((r) => r.agent), dependencies, ties: undefined };
}

function lineage(a: Agent, edges: Edge[], events: SceneEvent[]) {
  if (!a.parent) return;
  const kind = a.fork ? "fork" : "spawn";
  const edge = { from: a.parent, to: a.name, kind } as const;
  edges.push(edge);
  if (a.network) return;
  events.push({ ...edge, at: Date.parse(a.t.created_at), id: `born:${a.id}`, label: a.fork ? "forked" : "spawned" });
}

function completion(a: Agent, events: SceneEvent[]) {
  const last = a.t.last_completion;
  if (!last || last.outcome === "suspended") return;
  events.push({
    id: `run:${a.id}:${last.runId}`,
    at: Date.parse(last.completedAt),
    kind: last.outcome === "success" ? "done" : "error",
    from: a.name,
    to: a.parent ?? a.name,
    label: last.outcome,
  });
}

function localSignals(a: Agent, edges: Edge[], events: SceneEvent[]) {
  const wait = a.t.select_wait;
  const self = { from: a.name, to: a.name };
  for (const to of wait?.agents ?? []) edges.push({ from: a.name, to, kind: "wait" });
  if (wait?.armed_at)
    events.push({
      ...self,
      kind: "wait",
      id: `wait:${a.id}:${wait.armed_at}`,
      at: Date.parse(wait.armed_at),
      label: "awaiting events",
    });
  for (const c of a.commands)
    events.push({
      ...self,
      kind: "tool",
      id: `cmd:${c.id}`,
      at: Date.parse(c.started_at ?? c.queued_at),
      label: c.background ? "pipe" : "bash",
    });
}

function appendLive(live: SceneEvent[], joined: Map<string, number>, events: SceneEvent[], edges: Edge[]) {
  const routes = new Set<string>();
  for (const event of live) {
    // Do not attach a retired agent’s recent packets to its namesake.
    if (event.at < (joined.get(event.from) ?? Infinity) || event.at < (joined.get(event.to) ?? Infinity)) continue;
    events.push(event);
    if (event.kind !== "message" || event.from === event.to) continue;
    const route = JSON.stringify([event.from, event.to]);
    if (routes.has(route)) continue;
    routes.add(route);
    edges.push({ from: event.from, to: event.to, kind: "message", at: event.at });
  }
}

function explainGroups(groups: AgentGroup[], focus: Agent, ties: NonNullable<Scene["ties"]>) {
  for (const g of groups)
    for (const a of g.members) if (a !== focus && !ties.has(a.id)) ties.set(a.id, { rank: 2, reason: g.label });
}

export function project(
  all: Agent[],
  focus: Agent,
  lens: Lens,
  live: SceneEvent[],
  records: Consultation[] = [],
  expanded: string | null = null,
  context: OrbitContext = { now: Date.now() },
  page = 0,
  previous?: Seating,
): Scene {
  // Keep an explicitly opened record and the full search index. Leave removes
  // satellites before ranking or grouping, even if mail or a task still ties them.
  const available = all.filter((a) => !a.onLeave || a === focus);
  const { candidates, dependencies, ties } =
    lens === "orbit" ? orbit(available, focus, context) : ranked(available, focus, lens);
  const {
    agents,
    groups,
    window,
    seating,
    expanded: opened,
  } = population(available, focus, lens, candidates, dependencies, records, expanded, page, previous);
  if (ties) explainGroups(groups, focus, ties);
  const joined = new Map(agents.map((a) => [a.name, Date.parse(a.t.created_at)]));
  const edges: Edge[] = [];
  const events: SceneEvent[] = [];
  for (const a of agents) {
    lineage(a, edges, events);
    completion(a, events);
    localSignals(a, edges, events);
  }
  appendLive(live, joined, events, edges);
  const contacts = workspaceEdges(agents, edges, context, available);
  const connected = ({ from, to }: Edge) => joined.has(from) && joined.has(to);
  return {
    focus,
    ...(ties ? { ties } : { systems: systems(agents, groups, opened) }),
    groups,
    window,
    seating,
    expanded: opened,
    agents,
    all,
    contacts,
    edges: edges.filter(connected),
    events: events.sort((a, b) => b.at - a.at).slice(0, 64),
  };
}
