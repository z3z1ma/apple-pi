// Plain words built from host facts, shared by every area that prints them.
import { createContext, useContext, useEffect, useState } from "react";
import type { HostState, TrajectoryInfo } from "./api.ts";

// Whether the host answers. Nothing ticks while it does not.
export const Live = createContext(true);

export function useNow() {
  const live = useContext(Live);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  return now;
}

export function elapsed(from: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

export function age(from: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}

export const tokens = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);
export const dollars = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;

// The context estimate the host printed in an inference's readings.
export function contextOf(readings: string) {
  const match = /context about (\d+) of (\d+) tokens/.exec(readings);
  return match ? { used: Number(match[1]), window: Number(match[2]) } : null;
}

export type Ring = "inferring" | "waiting" | "settled" | null;

// What a trajectory is doing, in host facts: the words, the ring around its mark and whether it waits for the human.
export function activity(state: HostState, t: TrajectoryInfo, now: number) {
  const request = state.requests.find((r) => r.sender === t.name);
  const step = state.terminals.find((term) => term.private_requested?.by === t.name && !term.private);
  const commands = state.commands.filter((c) => c.trajectory === t.name);
  const foreground = commands.find((c) => !c.background);
  const watcher = commands.find((c) => c.background && c.steer_lines && c.state === "running");
  const background = commands.find((c) => c.background && c.state === "running");
  const inference = t.inference && t.inference.stop_reason === null ? t.inference : null;
  const needs = Boolean(request || step);
  let words: string;
  let ring: Ring = null;
  if (t.state === "running" && foreground?.state === "queued") {
    words = `waits for Bash: needs ${foreground.load}, ${Math.max(0, state.bash.total - state.bash.reserved)} free`;
    ring = "waiting";
  } else if (t.state === "running" && foreground) words = `bash ${elapsed(foreground.started_at ?? foreground.queued_at, now)} · ${foreground.command}`;
  else if (t.state === "running" && inference) {
    words = `inferring · inference ${inference.id} · ${elapsed(inference.created_at, now)}`;
    ring = "inferring";
  } else if (t.state === "running") words = "running";
  else if (request) words = `waits for you · request ${request.id}`;
  else if (step) words = "waits for you · private step";
  else if (watcher) {
    words = `waits for a stdout line of command ${watcher.id}`;
    ring = "waiting";
  } else if (background) words = `settled · command ${background.id} runs in the background`;
  else {
    words = t.last_entry_at ? `settled ${new Date(t.last_entry_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}` : "no entries yet";
    ring = "settled";
  }
  if (t.interrupted) words = `interrupted · ${words}`;
  return { words, ring, needs, request, step, foreground, watcher, inference };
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
