import { crystal } from "./crystal.ts";
import { sql as routes } from "../handoff-sample.ts";
import { useOwners } from "../owner-snapshots.tsx";
import { useDirectory } from "../remote-directory.tsx";
import { networkNodes } from "./constellation.ts";
import { useEffect, useMemo, useState } from "react";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { Contact } from "./orbit.ts";
import { introspect, onHostEvent, type HostState, type TaskInfo, type TrajectoryInfo } from "../api.ts";
import { activity, elapsed, indexOf, useNow } from "../facts.ts";
import { useTiers, isArchived, type Tiers, type Need } from "../attention.ts";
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
export const heat: Record<Status, number> = {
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

export function mood(t: TrajectoryInfo, doing: Doing): Status {
  if (t.held) return "held";
  if (doing.needs) return "needs";
  if (doing.ring === "waiting") return "waiting";
  if (doing.foreground) return "tool";
  if (doing.ring === "inferring") return "thinking";
  if (t.state === "running") return "running";
  if (doing.failed || t.interrupted) return "error";
  return doing.word === "finished" ? "done" : "idle";
}

function headline(t: TrajectoryInfo, doing: Doing, now: number) {
  if (t.held) return "On hold";
  const cmd = doing.foreground;
  if (cmd?.state === "running") return `Running a command · ${elapsed(cmd.started_at ?? cmd.queued_at, now)}`;
  if (doing.inference && t.state === "running") return `Thinking · ${elapsed(doing.inference.created_at, now)}`;
  if (doing.word === "waits for you") return "Waiting for you";
  return doing.words[0]!.toUpperCase() + doing.words.slice(1);
}

function roster(state: HostState, now: number, needs: Need[], tiers: Tiers) {
  const { commandsOf, roster, creationById } = indexOf(state);
  const tasks = new Map<string, TaskInfo>();
  for (const task of state.tasks) for (const p of task.participants) if (p.focused) tasks.set(p.id, task);
  const asks: SceneEvent[] = [];
  for (const { who, at, key } of needs) {
    if (who) asks.push({ from: who, to: who, at: Date.parse(at), kind: "needs", label: "needs you", id: key });
  }
  const counts = new Map<string, number>();
  for (const ask of asks) counts.set(ask.from, (counts.get(ask.from) ?? 0) + 1);
  const ancestors: string[] = [];
  const agents = roster.map(({ t, depth }): Agent => {
    ancestors[depth] = t.name;
    const doing = activity(state, t, now);
    const status = counts.has(t.name) && !t.held ? "needs" : mood(t, doing);
    const agent: Agent = {
      name: t.name,
      onLeave: isArchived(tiers, t),
      id: t.id,
      crystal: crystal(t.id, creationById.get(t.id)),
      t,
      status,
      activity: headline(t, doing, now),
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

function useContacts() {
  const [contacts, set] = useState<Contact[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;
    let version = 0;
    function load() {
      const current = ++version;
      timer = 0;
      const end = Date.now();
      void introspect(routes, controller.signal, [new Date(end - 86400000).toISOString(), new Date(end).toISOString()])
        .then((result) => {
          if ("rows" in result && current === version && !controller.signal.aborted)
            set(
              result.rows
                .filter((row) => row[0] !== null)
                .map(([, sender, recipient, at, delivered, entry]) => ({
                  delivery: { entry: String(entry), at: Date.parse(String(delivered)) },
                  sender: String(sender),
                  recipient: String(recipient),
                  at: Date.parse(String(at)),
                })),
            );
        })
        .catch(() => {});
    }
    const stop = onHostEvent((event) => {
      if (event.type === "entry" && event.entry.source === "peer" && !timer) timer = window.setTimeout(load, 200);
    });
    load();
    return () => {
      stop();
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  return contacts;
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
export function phaseOf(event: AgentSessionEvent | null) {
  if (event?.type === "tool_execution_update") return "tool";
  if (event?.type === "message_update") return "thinking";
  return null;
}
function phaseKey(partials: Partials) {
  return JSON.stringify(
    Object.entries(partials).flatMap(([name, event]) => {
      const phase = phaseOf(event);
      return phase ? [[name, phase]] : [];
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
  needs: Need[],
  expanded: string | null = null,
  page = 0,
): Scene | null {
  const now = useNow();
  const tiers = useTiers(state, needs)!;
  const { agents, asks } = useMemo(() => roster(state, now, needs, tiers), [state, now, needs, tiers]);
  const { signals, pulses } = useSignals();
  const contacts = useContacts();
  const { data, error } = useDirectory();
  const directory = lens === "constellation" && !error ? data : undefined;
  const owners = useOwners();
  const network = useMemo(
    () =>
      networkNodes(directory, (host) => {
        const owner = owners.get(host);
        return owner && indexOf(owner.state).creationById;
      }),
    [directory, owners],
  );
  const phases = phaseKey(partials);
  const all = useMemo(() => streamed(agents, phases, pulses), [agents, phases, pulses]);
  const [initial, setInitial] = useState(() => defaultFocus(agents)?.id);
  const focus =
    all.find((a) => a.name === focusName) ?? all.find((a) => a.id === initial) ?? defaultFocus(all) ?? network[0];
  useEffect(() => {
    if (focus && !focus.network && !focusName) setInitial(focus.id);
  }, [focus, focusName]);
  const [seating, setSeating] = useState<Scene["seating"]>();
  const scene = useMemo(
    () =>
      focus
        ? project(
            network.length ? all.concat(network) : all,
            focus,
            lens,
            [...signals, ...asks],
            state.consultations,
            expanded,
            {
              now,
              tasks: state.tasks,
              contacts: directory?.contacts ? contacts.concat(directory.contacts) : contacts,
            },
            page,
            seating,
          )
        : null,
    [
      all,
      network,
      directory,
      focus,
      lens,
      signals,
      asks,
      state.consultations,
      expanded,
      page,
      now,
      state.tasks,
      contacts,
      seating,
    ],
  );
  const next = scene?.seating;
  if (next !== seating) setSeating(next);
  return scene;
}
