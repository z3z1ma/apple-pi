import { useEffect, useMemo, useState } from "react";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { onHostEvent, type HostState, type TaskInfo, type TrajectoryInfo } from "../api.ts";
import { activity, indexOf, useNow } from "../facts.ts";
import { forMe } from "../identity.ts";
import {
  defaultFocus,
  entrySignal,
  project,
  recession,
  type Agent,
  type Lens,
  type Scene,
  type SceneEvent,
  type Status,
} from "./model-data.ts";
export type { Agent, AgentGroup, Edge, Lens, Scene, SceneEvent, Status } from "./model-data.ts";

type Doing = ReturnType<typeof activity>;
type Partials = Record<string, AgentSessionEvent | null>;
const heat: Record<Status, number> = {
  thinking: 0.83,
  running: 0.68,
  tool: 1,
  waiting: 0.14,
  needs: 0.22,
  idle: 0,
  held: 0,
  error: 0.08,
  done: 0.04,
};

function mood(t: TrajectoryInfo, doing: Doing): Status {
  if (t.held) return "held";
  if (doing.needs) return "needs";
  if (doing.ring === "waiting") return "waiting";
  if (doing.foreground) return "tool";
  if (doing.ring === "inferring") return "thinking";
  if (t.state === "running") return "running";
  if (doing.failed || t.interrupted) return "error";
  return doing.word === "finished" ? "done" : "idle";
}

function requests(state: HostState) {
  const { elicitations, decisions } = indexOf(state);
  const events: SceneEvent[] = [];
  function ask(name: string | null, at: string, id: string) {
    if (name) events.push({ from: name, to: name, at: Date.parse(at), kind: "needs", label: "needs you", id });
  }
  for (const r of state.requests) if (forMe(r.responder_person_id)) ask(r.sender, r.created_at, `request:${r.id}`);
  for (const e of elicitations) ask(e.requester, e.createdAt, `elicitation:${e.id}`);
  for (const c of decisions) ask(c.requester, c.createdAt, `consultation:${c.id}`);
  return events;
}

function roster(state: HostState, now: number) {
  const { commandsOf, roster } = indexOf(state);
  const tasks = new Map<string, TaskInfo>();
  for (const task of state.tasks) for (const p of task.participants) if (p.focused) tasks.set(p.id, task);
  const asks = requests(state);
  const counts = new Map<string, number>();
  for (const ask of asks) counts.set(ask.from, (counts.get(ask.from) ?? 0) + 1);
  const ancestors: string[] = [];
  const agents = roster.map(({ t, depth }): Agent => {
    ancestors[depth] = t.name;
    const doing = activity(state, t, now);
    const status = mood(t, doing);
    const agent: Agent = {
      name: t.name,
      id: t.id,
      t,
      status,
      activity: t.held ? "held" : doing.words,
      heat: heat[status],
      parent: ancestors[depth - 1] ?? null,
      depth,
      fork: Boolean(t.parent),
      commands: commandsOf.get(t.name) ?? [],
      needs: counts.get(t.name) ?? 0,
      task: tasks.get(t.id) ?? null,
      pulseAt: 0,
    };
    agent.recession = recession(agent, now);
    return agent;
  });
  return { agents, asks };
}

function useSignals() {
  const [signals, setSignals] = useState<SceneEvent[]>([]);
  const [pulses, setPulses] = useState(() => new Map<string, number>());
  useEffect(
    () =>
      onHostEvent((event) => {
        if (event.type === "entry") {
          const signal = entrySignal(event);
          if (signal)
            setSignals((previous) => [signal, ...previous.filter((item) => item.id !== signal.id).slice(0, 95)]);
        }
        if (event.type !== "partial") return;
        if (!event.event)
          setPulses((previous) => {
            if (!previous.has(event.trajectory)) return previous;
            const remaining = new Map(previous);
            remaining.delete(event.trajectory);
            return remaining;
          });
        if (event.event?.type === "tool_execution_update") {
          const now = Date.now();
          setPulses((previous) =>
            now - (previous.get(event.trajectory) ?? 0) < 180 ? previous : new Map(previous).set(event.trajectory, now),
          );
        }
      }),
    [],
  );
  return { signals, pulses };
}

// Key on *phase*, not output. Thousands of token deltas in one response should
// not rebuild the scene or invalidate the animator's layout cache.
function phaseKey(partials: Partials) {
  return JSON.stringify(
    Object.entries(partials).flatMap(([name, event]) => {
      if (event?.type === "tool_execution_update") return [[name, "tool"]];
      if (event?.type === "message_update") return [[name, "thinking"]];
      return [];
    }),
  );
}
function streamed(agents: Agent[], key: string, pulses: Map<string, number>) {
  const phases = new Map(JSON.parse(key) as [string, Status][]);
  return agents.map((a) => {
    const status = phases.get(a.name);
    if (!status || a.t.state !== "running" || a.needs || a.t.held) return a;
    return { ...a, status, heat: heat[status], pulseAt: pulses.get(a.name) ?? 0 };
  });
}

export function useScene(
  state: HostState,
  focusName: string | null,
  lens: Lens,
  partials: Partials,
  expanded: string | null = null,
): Scene | null {
  const now = useNow();
  const { agents, asks } = useMemo(() => roster(state, now), [state, now]);
  const { signals, pulses } = useSignals();
  const phases = phaseKey(partials);
  const all = useMemo(() => streamed(agents, phases, pulses), [agents, phases, pulses]);
  const [initial, setInitial] = useState(() => defaultFocus(agents)?.id);
  const focus = all.find((a) => a.name === focusName) ?? all.find((a) => a.id === initial) ?? defaultFocus(all);
  useEffect(() => {
    if (focus && !focusName) setInitial(focus.id);
  }, [focus, focusName]);
  return useMemo(
    () => (focus ? project(all, focus, lens, [...signals, ...asks], state.consultations, expanded) : null),
    [all, focus, lens, signals, asks, state.consultations, expanded],
  );
}
