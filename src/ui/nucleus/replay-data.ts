import { systems } from "./workspace-map.ts";
import type { Score } from "../api.ts";
import type { Agent, Scene } from "./model.ts";

export function replaySpan(scene: Scene, to: number) {
  return { from: Math.max(to - 3_600_000, Date.parse(scene.focus.t.created_at)), to };
}

// A frame summarizes a short interval ending at `at`, not a snapshot of host state.
const heat = { idle: 0, running: 0.5, thinking: 0.83, tool: 1, error: 0.08 };
type Activity = keyof typeof heat;
export type Frame = { at: number; activity: Map<string, Activity> };

// Score lanes are names. Discard records from before a current agent's birth,
// including runs from a retired namesake which overlap the new agent's lifetime.
export function frames(scene: Scene, score: Pick<Score, "from" | "to" | "runs" | "entries" | "marks">) {
  if (score.to <= score.from) return [];
  const born = new Map(scene.agents.map((a) => [a.name, Date.parse(a.t.created_at)]));
  const span = score.to - score.from;
  // About one second per frame, with more detail for very young groups.
  const width = Math.ceil(Math.max(span / 480, Math.min(1000, span / 10)));
  const bins: Frame[] = Array.from({ length: Math.ceil((score.to - score.from) / width) }, (_, i) => ({
    at: Math.min(score.to, score.from + (i + 1) * width),
    activity: new Map(),
  }));
  const index = (at: number) => Math.max(0, Math.ceil((at - score.from) / width) - 1);
  // Insertion order sets priority: failure > command > inference > entry.
  function add(name: string, kind: Activity, start: number, end = start) {
    if (start < (born.get(name) ?? Infinity) || end < score.from || start > score.to) return;
    const last = index(Math.min(end, score.to));
    for (let i = index(start); i <= last; i++) bins[i]!.activity.set(name, kind);
  }
  score.entries.forEach((e) => add(e.lane, "running", e.at));
  // Open runs end at Infinity, serialized as null over HTTP.
  for (const r of score.runs) if (r.kind === "work") add(r.lane, "thinking", r.from, r.to ?? score.to);
  for (const r of score.runs)
    if (r.kind === "command" || r.kind === "background") add(r.lane, "tool", r.from, r.to ?? score.to);
  score.marks.forEach((m) => {
    if (m.kind === "fail" && m.lane) add(m.lane, "error", m.at);
  });
  return bins.filter((b, i) => b.activity.size || bins[i - 1]?.activity.size || bins[i + 1]?.activity.size);
}

function historical(a: Agent, frame: Frame): Agent {
  const status = frame.activity.get(a.name) ?? "idle";
  return {
    ...a,
    status,
    activity: status,
    heat: heat[status],
    commands: [],
    task: null,
    needs: 0,
    pulseAt: 0,
    recession: 0,
    t: { ...a.t, inference: null, select_wait: null },
  };
}

export function replayScene(scene: Scene, frame: Frame): Scene {
  const agents = scene.agents
    .filter((a) => !a.network && Date.parse(a.t.created_at) <= frame.at)
    .map((a) => historical(a, frame));
  const present = new Set(agents.map((a) => a.name));
  const edges = scene.edges.filter(
    (e) => (e.kind === "spawn" || e.kind === "fork") && present.has(e.from) && present.has(e.to),
  );
  return {
    focus: agents[0]!,
    agents,
    all: agents,
    edges,
    events: [],
    ...(scene.systems && { systems: systems(agents, [], null) }),
  };
}
