import { Component, createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { resolvePropValue, type StateModel } from "@json-render/core";
import { globBase } from "../../instruments/parse.ts";
import type { Source } from "../../instruments/validate.ts";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import * as api from "../api.ts";
import type { HostState, TaskFile } from "../api.ts";
import { activity } from "../facts.ts";
import { agentStyle, Mark } from "../marks.tsx";

// A draft from a view: from a task's view (task) or an agent's own view (null), addressed to the agents the view names in
// to, if any.
export type Draft = { task: number | null; to?: string[]; path: string; revision: string; text: string; refs?: string[] };
// An act a view proposes: one call of a host operation by the human, done only when the human commits it.
export type Proposal = { task: number | null; path: string; revision: string; operation: string; params: Record<string, unknown> };

// Host-owned navigation, selection and drafting, available to every view.
export type Partials = Record<string, AgentSessionEvent | null>;
// writeTo puts the cursor in the task's composer, addressed to those on the task.
export const Workspace = createContext<{ open: (ref: string) => void; pick: (ref: string) => void; draft: (draft: Draft) => void; propose: (act: Proposal) => void; writeTo: (task: number) => void; state?: HostState; partials: Partials }>({
  open() {},
  pick() {},
  draft() {},
  propose() {},
  writeTo() {},
  partials: {},
});

// The workspace as the page holds it, and the reads a host-drawn live component may make; none of them writes.
export const reads = { entries: api.entries, commands: api.commands, timeline: api.timeline, taskMessages: api.taskMessages, openChoices: api.openChoices, instruments: api.instruments, sql: api.workspaceSql };
export type Live = { state?: HostState; partials: Partials; read: typeof reads };

// A message the human sent that cites the view's revision shown, with the exact references in it, oldest first.
export type SentMessage = { id: number; body: string; refs: string[]; at: string };

// What a view component may ask of the host: nothing else reaches the workspace. report tells the view's author that
// it failed on this page.
export type ViewHost = { dir: string; theme: "light" | "dark"; attach: (ref: string) => void; draft: (text: string, refs?: string[]) => void; open: (ref: string) => void; report: (message: string) => void; sent: SentMessage[]; live: Live };
export const ViewContext = createContext<ViewHost>({ dir: "", theme: "light", attach() {}, draft() {}, open() {}, report() {}, sent: [], live: { partials: {}, read: reads } });
export const useView = () => useContext(ViewContext);

// A path a view names: absolute as written, otherwise relative to the task directory. The host serves only files in
// the working directory or a task directory.
export const within = (dir: string, path: string) => (path.startsWith("/") ? path : `${dir}/${path}`);

// An agent's identity as the interface draws it, for a label in a view that names an agent: its hue (as --a) and its
// mark with its live state ring. Any other label gets null.
export function useAgents() {
  const state = useContext(ViewContext).live.state;
  return (label: unknown) => {
    const t = typeof label === "string" ? state?.trajectories.find((t) => t.name === label) : undefined;
    if (!t || !state) return null;
    const doing = activity(state, t, Date.now());
    return { style: agentStyle(state, t.name), mark: <Mark state={state} name={t.name} size="xs" ring={doing.ring} needs={doing.needs} /> };
  };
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

const hostChanges = (changed: () => void) => api.onHostEvent((event) => event.type !== "partial" && changed());

// A read made now and again at every change subscribe reports (by default every host change), and when poke changes, one
// at a time: a change while a read runs makes exactly one more read, of the latest. The value changes only when what was
// read changed.
export function useLive<T>(read: (() => Promise<T>) | null, key: string, poke?: string, subscribe: (changed: () => void) => () => void = hostChanges): T | undefined {
  const [value, setValue] = useState<{ key: string; text: string; value: T }>();
  const latest = useRef(read);
  latest.current = read;
  const again = useRef<() => void>(undefined);
  const poked = useRef(poke);
  useEffect(() => {
    if (!read) return;
    let alive = true;
    let running = false;
    let more = false;
    const run = async () => {
      if (running) return void (more = true);
      running = true;
      do {
        more = false;
        const next = await latest.current!();
        const text = JSON.stringify(next);
        if (alive) setValue((last) => (last?.key === key && last.text === text ? last : { key, text, value: next }));
      } while (more && alive);
      running = false;
    };
    again.current = run;
    run();
    const unwatch = subscribe(run);
    return () => {
      alive = false;
      unwatch();
    };
  }, [key]);
  useEffect(() => {
    if (poked.current === poke) return;
    poked.current = poke;
    again.current?.();
  }, [poke]);
  return value?.key === key ? value.value : undefined;
}

// A task file by its absolute path, with the revision the host read.
export const useViewFile = (path: string): TaskFile | undefined => useLive(() => api.taskFile(path), path);

export type Loaded = { values: Record<string, unknown>; errors: Record<string, string> };
type Bound = { sql: string; params: unknown[] } | { file: unknown; as?: string } | { files: unknown; as?: string } | { run: string; args: unknown[]; every?: number; as?: string };
// The view a source belongs to: its file, the task the page shows it on, and the directory that holds instruments/.
export type SourceView = { path: string; task?: number; dir: string };

// Each source with the view state its params, path or args name read now.
export const bindSources = (sources: Record<string, Source>, state: StateModel) =>
  Object.fromEntries(
    Object.entries(sources).map(([name, source]) => [name, resolvePropValue("sql" in source ? { params: [], ...source } : "run" in source ? { args: [], ...source } : source, { stateModel: state }) as Bound]),
  );

async function load(name: string, source: Bound, view: SourceView): Promise<{ value: unknown } | { error: string }> {
  if (!("sql" in source)) return api.readViewSource({ path: view.path, task: view.task, name, source });
  const result = await api.workspaceSql(source.sql, undefined, source.params.map((value) => value ?? null));
  if ("error" in result) return result;
  return { value: result.rows.map((row) => Object.fromEntries(result.columns.map((column, i) => [column, row[i]]))) };
}

// What makes a source read again: a host change for SQL, a change in the directory of a file or under a glob's
// directory, and for a command only its own every.
function changes(source: Bound, dir: string): { key: string; subscribe?: (changed: () => void) => () => void } {
  if ("sql" in source) return { key: "host" };
  if ("run" in source) {
    const every = source.every;
    return { key: `every ${every}`, subscribe: (changed) => (every ? ((timer) => () => clearInterval(timer))(setInterval(changed, every * 1000)) : () => {}) };
  }
  const at = watchedPath(source, dir);
  if (!at) return { key: "none", subscribe: () => () => {} };
  return { key: `${at.deep} ${at.path}`, subscribe: (changed) => api.watchPath(at.path, at.deep, changed) };
}

// The directory a file or files source reads in, and whether everything under it counts.
export function watchedPath(source: { file?: unknown; files?: unknown }, dir: string) {
  const path = "file" in source ? source.file : source.files;
  if (typeof path !== "string" || !path) return null;
  const { base, deep } = "file" in source ? { base: path.replace(/\/?[^/]*$/, "") || ".", deep: false } : globBase(path);
  return { path: within(dir, base), deep };
}

function useSource(name: string, source: Bound, view: SourceView) {
  const { key, subscribe } = changes(source, view.dir);
  return useLive(() => load(name, source, view), JSON.stringify([view.path, name, key]), JSON.stringify(source), subscribe);
}

const none: Loaded = { values: {}, errors: {} };

// Every data source of a view, each loaded and kept current on its own; undefined until each has loaded once. A source
// is read again when the view state it is bound to changes. The sources of a view are fixed for its revision.
export function useData(sources: Record<string, Bound> | undefined, view: SourceView): Loaded | undefined {
  const results = Object.entries(sources ?? {}).map(([name, source]) => [name, useSource(name, source, view)] as const);
  return useMemo(() => {
    if (!results.length) return none;
    if (results.some(([, result]) => result === undefined)) return undefined;
    const loaded: Loaded = { values: {}, errors: {} };
    for (const [name, result] of results) {
      if ("error" in result!) loaded.errors[name] = result.error;
      loaded.values[name] = "value" in result! ? result.value : null;
    }
    return loaded;
  }, results.flat());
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

const verbs: Record<string, string> = { choose: "records your choice", draft: "drafts a message for you to send", propose: "proposes an act for you to commit", open: "opens", setState: "changes this view", pushState: "changes this view", removeState: "changes this view" };

// What an event of an element does, in the host's words, printed beside the control the agent drew.
export function does(element: { on?: Record<string, unknown> }, event: string) {
  const bound = element.on?.[event];
  return [bound ?? []].flat().map((b) => verbs[(b as { action: string }).action]).join(", ");
}
