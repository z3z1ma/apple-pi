import { Component, createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Source } from "../../instruments/validate.ts";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import * as api from "../api.ts";
import type { HostState, TaskFile } from "../api.ts";
import { agentStyle, Mark } from "../marks.tsx";

export type Draft = { task: number; path: string; revision: string; text: string };

// Host-owned navigation, selection and drafting, available to every view.
export type Partials = Record<string, AgentSessionEvent | null>;
// writeTo puts the cursor in the task's composer, addressed to those on the task.
export const Workspace = createContext<{ open: (ref: string) => void; pick: (ref: string) => void; draft: (draft: Draft) => void; writeTo: (task: number) => void; state?: HostState; partials: Partials }>({
  open() {},
  pick() {},
  draft() {},
  writeTo() {},
  partials: {},
});

// The workspace as the page holds it, and the reads a host-drawn live component may make; none of them writes.
export const reads = { entries: api.entries, commands: api.commands, timeline: api.timeline, taskMessages: api.taskMessages, openChoices: api.openChoices, instruments: api.instruments, sql: api.workspaceSql };
export type Live = { state?: HostState; partials: Partials; read: typeof reads };

// What a view component may ask of the host: nothing else reaches the workspace. report tells the view's author that
// it failed on this page.
export type ViewHost = { dir: string; theme: "light" | "dark"; attach: (ref: string) => void; draft: (text: string) => void; open: (ref: string) => void; report: (message: string) => void; live: Live };
export const ViewContext = createContext<ViewHost>({ dir: "", theme: "light", attach() {}, draft() {}, open() {}, report() {}, live: { partials: {}, read: reads } });
export const useView = () => useContext(ViewContext);

// A path a view names: absolute as written, otherwise relative to the task directory. The host serves only files in
// the working directory or a task directory.
export const within = (dir: string, path: string) => (path.startsWith("/") ? path : `${dir}/${path}`);

// An agent's identity as the interface draws it, for a label in a view that names an agent: its hue (as --a) and its
// mark. Any other label gets null.
export function useAgents() {
  const state = useContext(ViewContext).live.state;
  return (label: unknown) =>
    typeof label === "string" && state?.trajectories.some((t) => t.name === label) ? { style: agentStyle(state, label), mark: <Mark state={state} name={label} size="xs" /> } : null;
}

export class Contained extends Component<{ fallback: (error: Error) => ReactNode; children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children;
  }
}

// A read made now and again at every host change, one at a time; the value changes only when what was read changed.
export function useLive<T>(read: (() => Promise<T>) | null, key: string): T | undefined {
  const [value, setValue] = useState<{ key: string; text: string; value: T }>();
  useEffect(() => {
    if (!read) return;
    let alive = true;
    let running = false;
    let again = false;
    const run = async () => {
      if (running) return void (again = true);
      running = true;
      do {
        again = false;
        const next = await read();
        const text = JSON.stringify(next);
        if (alive) setValue((last) => (last?.key === key && last.text === text ? last : { key, text, value: next }));
      } while (again && alive);
      running = false;
    };
    run();
    const unwatch = api.onHostEvent((event) => event.type !== "partial" && run());
    return () => {
      alive = false;
      unwatch();
    };
  }, [key]);
  return value?.key === key ? value.value : undefined;
}

// A task file by its absolute path, with the revision the host read.
export const useViewFile = (path: string): TaskFile | undefined => useLive(() => api.taskFile(path), path);

export type Loaded = { values: Record<string, unknown>; errors: Record<string, string> };

async function load(source: Source, dir: string): Promise<{ value: unknown } | { error: string }> {
  if ("sql" in source) {
    const result = await api.workspaceSql(source.sql);
    if ("error" in result) return result;
    return { value: result.rows.map((row) => Object.fromEntries(result.columns.map((column, i) => [column, row[i]]))) };
  }
  const file = await api.taskFile(within(dir, source.file));
  if (!file.ok) return { error: file.text };
  if (!source.file.endsWith(".json")) return { value: file.text };
  try {
    return { value: JSON.parse(file.text) };
  } catch (error) {
    return { error: `${source.file}: ${(error as Error).message}` };
  }
}

// Every data source of a view, loaded and kept current; undefined until each has loaded once.
export function useData(sources: Record<string, Source> | undefined, dir: string): Loaded | undefined {
  const entries = Object.entries(sources ?? {});
  const read = async () => {
    const results = await Promise.all(entries.map(async ([name, source]) => [name, await load(source, dir)] as const));
    const loaded: Loaded = { values: {}, errors: {} };
    for (const [name, result] of results) {
      if ("error" in result) loaded.errors[name] = result.error;
      loaded.values[name] = "value" in result ? result.value : null;
    }
    return loaded;
  };
  const live = useLive(entries.length ? read : null, JSON.stringify([dir, sources]));
  return entries.length ? live : { values: {}, errors: {} };
}

const darkNow = () => document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);

export function useTheme(): "light" | "dark" {
  const [dark, setDark] = useState(darkNow);
  useEffect(() => {
    const update = () => setDark(darkNow());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const media = matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", update);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", update);
    };
  }, []);
  return dark ? "dark" : "light";
}

const verbs: Record<string, string> = { choose: "records your choice", draft: "drafts a message for you to send", open: "opens", setState: "changes this view", pushState: "changes this view", removeState: "changes this view" };

// What an event of an element does, in the host's words, printed beside the control the agent drew.
export function does(element: { on?: Record<string, unknown> }, event: string) {
  const bound = element.on?.[event];
  return [bound ?? []].flat().map((b) => verbs[(b as { action: string }).action]).join(", ");
}
