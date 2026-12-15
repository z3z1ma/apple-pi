import type { Command, DeliveryDetails, HostEvent, TaskInfo, TrajectoryInfo } from "../api.ts";

export type Lens = "orbit" | "gravity" | "constellation";
export type Status = "running" | "thinking" | "tool" | "waiting" | "needs" | "held" | "idle" | "error" | "done";
export type Agent = {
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
  pulseAt: number;
};
export type Edge = { from: string; to: string; kind: "spawn" | "fork" | "wait" | "message" };
export type SceneEvent = Omit<Edge, "kind"> & {
  id: string;
  at: number;
  kind: Edge["kind"] | "tool" | "done" | "error" | "needs";
  label: string;
};
export type Scene = { focus: Agent; agents: Agent[]; all: Agent[]; edges: Edge[]; events: SceneEvent[] };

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

const active = (a: Agent) =>
  Boolean(a.needs || a.commands.length || a.t.state === "running" || a.t.select_wait || a.t.pending);
const recent = (a: Agent) => a.t.last_entry_at ?? a.t.created_at;
const priority = (a: Agent, b: Agent) => Number(active(b)) - Number(active(a)) || recent(b).localeCompare(recent(a));

// Prefer a working agent's root so opening Nucleus starts with its crew in view.
export function defaultFocus(all: Agent[]) {
  const working = all.filter((a) => a.t.state === "running");
  const candidate =
    working.find((a) => !a.parent) ?? working[0] ?? all.find((a) => a.needs) ?? [...all].sort(priority)[0];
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

function visible(all: Agent[], focus: Agent, lens: Lens) {
  const others = all.filter((a) => a !== focus);
  if (lens === "orbit") {
    const distance = distances(all, focus);
    const relatives = others.filter((a) => distance.has(a.name));
    if (relatives.length)
      return relatives.sort((a, b) => distance.get(a.name)! - distance.get(b.name)! || priority(a, b)).slice(0, 12);
  }
  if (lens === "gravity") {
    const targets = new Set(focus.t.select_wait?.agents);
    const near = (a: Agent) => Number(targets.has(a.name) || a.t.select_wait?.agents?.includes(focus.name) || false);
    return others.sort((a, b) => near(b) - near(a) || priority(a, b)).slice(0, 12);
  }
  return others.sort(priority).slice(0, lens === "constellation" ? 36 : 12);
}

function lineage(a: Agent, edges: Edge[], events: SceneEvent[]) {
  if (!a.parent) return;
  const kind = a.fork ? "fork" : "spawn";
  const edge = { from: a.parent, to: a.name, kind } as const;
  edges.push(edge);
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
      label: c.background ? "monitor" : "bash",
    });
}

export function project(all: Agent[], focus: Agent, lens: Lens, live: SceneEvent[]): Scene {
  const agents = [focus, ...visible(all, focus, lens)];
  const joined = new Map(agents.map((a) => [a.name, Date.parse(a.t.created_at)]));
  const routes = new Set<string>();
  const edges: Edge[] = [];
  const events: SceneEvent[] = [];
  for (const a of agents) {
    lineage(a, edges, events);
    completion(a, events);
    localSignals(a, edges, events);
  }
  for (const event of live) {
    // Do not attach a retired agent’s recent packets to its namesake.
    if (event.at < (joined.get(event.from) ?? Infinity) || event.at < (joined.get(event.to) ?? Infinity)) continue;
    events.push(event);
    if (event.kind !== "message" || event.from === event.to) continue;
    const route = JSON.stringify([event.from, event.to]);
    if (routes.has(route)) continue;
    routes.add(route);
    edges.push({ from: event.from, to: event.to, kind: "message" });
  }
  const connected = ({ from, to }: Edge) => joined.has(from) && joined.has(to);
  return {
    focus,
    agents,
    all,
    edges: edges.filter(connected),
    events: events.sort((a, b) => b.at - a.at).slice(0, 64),
  };
}
