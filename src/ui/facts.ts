// Plain words built from host facts, shared by every area that prints them.
import { createContext, useContext, useSyncExternalStore } from "react";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { now, onTick, when } from "./shell.tsx";

// Whether the host answers. Nothing ticks while it does not.
export const Live = createContext(true);

const still = () => () => {};
export const useNow = () => useSyncExternalStore(useContext(Live) ? onTick : still, () => now);

export function elapsed(from: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

export function age(from: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}

const STEPS: [number, string][] = [
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "k"],
];
export const tokens = (n: number) => {
  const [size, unit] = STEPS.find(([size]) => n >= size) ?? [1, ""];
  return size === 1 ? String(n) : `${(n / size).toFixed(1)}${unit}`;
};
export const dollars = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n > 0 && n < 0.01 ? 4 : 2, maximumFractionDigits: n > 0 && n < 0.01 ? 4 : 2 })}`;

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const NOTHING_RUNS = "nothing is running";

// What Stop all ends, from the state the page has.
export function stopsAll(state: HostState) {
  const runs = state.trajectories.filter((t) => t.state === "running").length;
  const background = state.commands.filter((c) => c.background).length;
  const parts = [
    runs && counted(runs, "working agent", "working agents"),
    state.commands.length - background && counted(state.commands.length - background, "command", "commands"),
    background && counted(background, "background command", "background commands"),
  ].filter(Boolean);
  return parts.length ? `stops ${parts.slice(0, -1).join(", ")}${parts.length > 1 ? " and " : ""}${parts.at(-1)}` : NOTHING_RUNS;
}

// The context estimate the host printed in an inference's readings; earlier hosts wrote "context about".
export function contextOf(readings: string) {
  const match = /context (?:about )?(\d+) of (\d+) tokens/.exec(readings);
  return match ? { used: Number(match[1]), window: Number(match[2]) } : null;
}

export type Ring = "inferring" | "waiting" | "settled" | null;

// What a trajectory is doing, in host facts: one short word, the words that follow it, the ring around its mark and
// whether it waits for the human. Every place that names a trajectory's state takes its word from here.
export function activity(state: HostState, t: TrajectoryInfo, now: number) {
  const { requests, steps, commandsOf } = indexOf(state);
  const request = requests.get(t.name);
  const step = steps.get(t.name);
  const commands = commandsOf.get(t.name) ?? [];
  const foreground = commands.find((c) => !c.background);
  const watcher = commands.find((c) => c.background && c.steer_lines && c.state === "running");
  const background = commands.find((c) => c.background && c.state === "running");
  const inference = t.inference && t.inference.stop_reason === null ? t.inference : null;
  const failed = t.state !== "running" && t.inference?.stop_reason === "error";
  const needs = Boolean(request || step);
  let word: string;
  let detail = "";
  let ring: Ring = null;
  if (t.state === "running" && foreground?.state === "queued") {
    word = "waits for Bash";
    detail = `needs ${foreground.load}, ${Math.max(0, state.bash.total - state.bash.reserved)} free`;
    ring = "waiting";
  } else if (t.state === "running" && foreground) {
    word = "bash";
    detail = `${elapsed(foreground.started_at ?? foreground.queued_at, now)} · ${foreground.command}`;
  } else if (t.state === "running" && inference) {
    word = "inferring";
    detail = `inference ${inference.id} · ${elapsed(inference.created_at, now)}`;
    ring = "inferring";
  } else if (t.state === "running") word = "running";
  else if (request) {
    word = "waits for you";
    detail = `request ${request.id}`;
  } else if (step) {
    word = "waits for you";
    detail = "private step";
  } else if (watcher) {
    word = "waits for a line";
    detail = `stdout of command ${watcher.id}`;
    ring = "waiting";
  } else if (t.interrupted) {
    word = "interrupted";
    detail = "cut off by a host restart";
    ring = "settled";
  } else if (failed) {
    word = "failed";
    detail = `inference ${t.inference!.id}${t.inference!.error ? ` · ${t.inference!.error}` : ""}`;
    ring = "settled";
  } else if (t.last_entry_at) {
    word = "settled";
    detail = background ? `command ${background.id} runs in the background` : when(t.last_entry_at, now);
    ring = "settled";
  } else {
    word = "no entries yet";
    ring = "settled";
  }
  const words = `${word}${detail ? ` · ${detail}` : ""}`;
  return { word, detail, words, ring, needs, failed, request, step, foreground, watcher, background, inference };
}

// The state's facts by agent name and the agent tree, built once per state.
const indexes = new WeakMap<HostState, ReturnType<typeof buildIndex>>();
export const indexOf = (state: HostState) => indexes.get(state) ?? (indexes.set(state, buildIndex(state)), indexes.get(state)!);

function buildIndex(state: HostState) {
  const byName = new Map(state.trajectories.map((t) => [t.name, t]));
  const kids = new Map<string | null, TrajectoryInfo[]>();
  for (const t of state.trajectories) {
    const up = originOf(t);
    const key = up !== null && byName.has(up) ? up : null;
    kids.set(key, [...(kids.get(key) ?? []), t]);
  }
  const roster: { t: TrajectoryInfo; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => kids.get(parent)?.forEach((t) => (roster.push({ t, depth }), walk(t.name, depth + 1)));
  walk(null, 0);
  const requests = new Map<string | null, HostState["requests"][number]>();
  for (const r of state.requests) if (!requests.has(r.sender)) requests.set(r.sender, r);
  const steps = new Map<string, HostState["terminals"][number]>();
  for (const term of state.terminals) if (term.private_requested && !term.private && !steps.has(term.private_requested.by)) steps.set(term.private_requested.by, term);
  const commandsOf = new Map<string, HostState["commands"]>();
  for (const c of state.commands) commandsOf.set(c.trajectory, [...(commandsOf.get(c.trajectory) ?? []), c]);
  return { byName, kids, roster, order: new Map(roster.map(({ t }, i) => [t.name, i])), requests, steps, commandsOf };
}

// Every agent under one, in roster order.
export function below(state: HostState, name: string): TrajectoryInfo[] {
  const { kids } = indexOf(state);
  return (kids.get(name) ?? []).flatMap((t) => [t, ...below(state, t.name)]);
}

// An agent is quiet when it is settled, asks nothing and the human has seen everything it wrote; every other agent
// is active. An agent without entries is active: it waits for its first message.
export function quiet(state: HostState, t: TrajectoryInfo, unseen: number) {
  const doing = activity(state, t, 0);
  return (doing.word === "settled" || doing.word === "failed") && !doing.background && t.pending === 0 && unseen === 0;
}

// The floor's order of need: what asks the human, what failed, what was cut off, what works, then the rest.
export function needOf(state: HostState, t: TrajectoryInfo) {
  const doing = activity(state, t, 0);
  return doing.needs ? 0 : doing.failed ? 1 : t.interrupted ? 2 : t.state === "running" || doing.watcher || doing.background ? 3 : 4;
}

// The agent a trajectory sits under: the one it was forked from, else the one that started it.
export const originOf = (t: TrajectoryInfo) => t.parent ?? t.started_by;

// The top-level agent above a trajectory, or null when it is top level itself.
export function topOf(state: HostState, t: TrajectoryInfo) {
  const { byName } = indexOf(state);
  let top: TrajectoryInfo | null = null;
  for (let up = byName.get(originOf(t) ?? ""); up; up = byName.get(originOf(up) ?? "")) top = up;
  return top;
}

// Who made a trajectory, from host facts; null for a fork, which names its parent instead.
export function origin(state: HostState, t: TrajectoryInfo) {
  if (t.parent) return null;
  if (t.started_by) return `started by ${t.started_by}`;
  const host = state.trajectories.find((x) => !x.started_by && !x.parent);
  return host?.id === t.id ? "started by the host" : "started by you";
}

// What a Stop of this trajectory ends, said before it is pressed.
export function stops(state: HostState, name: string) {
  const commands = state.commands.filter((c) => c.trajectory === name);
  const background = commands.filter((c) => c.background).length;
  const foreground = commands.length - background;
  const parts = [foreground && `${foreground} command${foreground > 1 ? "s" : ""}`, background && `${background} background command${background > 1 ? "s" : ""}`].filter(Boolean);
  return `stops ${name}${parts.length ? ` and ${parts.join(" and ")}` : ""}`;
}

// A form or control reads busy while the host answers its request.
export async function busy<T>(element: Element, work: Promise<T>) {
  element.setAttribute("aria-busy", "true");
  try {
    return await work;
  } finally {
    element.removeAttribute("aria-busy");
  }
}

export const focusOf = (state: HostState, name: string) => state.tasks.find((task) => task.participants.some((p) => p.name === name && p.focused));
