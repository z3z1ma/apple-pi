import { actions } from "../../instruments/catalog.ts";
import {
  Component,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { getByPath, type StateModel, type UIElement } from "@json-render/core";
import { globBase } from "../../instruments/parse.ts";
import { statePointers, type View } from "../../instruments/validate.ts";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import * as api from "../api.ts";
import type { HostState, TaskFile } from "../api.ts";
import { activity, indexOf } from "../facts.ts";
import { agentStyle, Mark } from "../marks.tsx";

// A view's reference: a file at a revision, or the entry or message a view is written in (path), which has no revision.
export const viewRef = (path: string, revision: string) => (revision ? `file:${path}@${revision}` : path);

// A draft from a view: from a task's view (task) or an agent's own view (null), addressed to the agents the view names in
// to, if any.
// source is a view written in a message, which has no file to read it from.
export type Draft = {
  task: number | null;
  to?: string[];
  path: string;
  revision: string;
  text: string;
  refs?: string[];
  source?: string;
};
// An act a view proposes: one call of a host operation by the human, done only when the human commits it, or at once when
// the human lets this revision act directly. element and event name the component and the value its event carried.
export type Proposal = {
  task: number | null;
  path: string;
  revision: string;
  operation: string;
  params: Record<string, unknown>;
  element?: string;
  event?: unknown;
  direct?: boolean;
};
// An act on this page: pending until the human commits it, then recorded with the record it made, or refused with the host's words.
export type Act = Proposal & {
  id: string;
  status: "pending" | "recorded" | "refused";
  record?: string;
  refusal?: string;
};

// Host-owned navigation, selection and drafting, available to every view.
export type Partials = Record<string, AgentSessionEvent | null>;
// writeTo puts the cursor in the task's composer, addressed to those on the task.
// propose answers the act's id, or nothing when the act cannot wait on this page; withdraw takes a pending act back.
export const Workspace = createContext<{
  open: (ref: string, from?: string) => void;
  pick: (ref: string) => boolean | void;
  annotate?: (text: string, refs: string[]) => boolean;
  focusComposer?: () => void;
  draft: (draft: Draft) => void;
  propose: (act: Proposal) => string | undefined;
  withdraw: (id: string) => void;
  acts: Act[];
  writeTo: (task: number) => void;
  state?: HostState;
  partials: Partials;
}>({
  open() {},
  pick() {},
  draft() {},
  propose: () => undefined,
  withdraw() {},
  acts: [],
  writeTo() {},
  partials: {},
});

// The workspace as the page holds it, and the reads a host-drawn live component may make; none of them writes.
export const reads = {
  entries: api.entries,
  commands: api.commands,
  timeline: api.timeline,
  taskMessages: api.taskMessages,
  mentions: api.mentions,
  instruments: api.instruments,
  sql: api.introspect,
};
type Live = { state?: HostState; partials: Partials; read: typeof reads };

// A message the human sent that cites the view's revision shown, with the exact references in it, oldest first.
export type SentMessage = { id: number; body: string; refs: string[]; at: string };

// What a view component may ask of the host: nothing else reaches the workspace. report tells the view's author that
// it failed on this page. actsOf gives the acts an element's events proposed on this page; emitting is set by a component
// as its event fires, so the act it proposes names it and the value the event carried.
export type Emitting = { current: { element: UIElement; event?: unknown } | null };
export type ViewHost = {
  dir: string;
  reviewScope?: string;
  // Shared evidence can be cited in a message to any agent, not just on the current task.
  reviewReferences?: string;
  theme: "light" | "dark";
  attach: (ref: string) => void;
  draft: (text: string, refs?: string[]) => void;
  open: (ref: string) => void;
  report: (message: string) => void;
  sent: SentMessage[];
  live: Live;
  actsOf: (element: UIElement) => Act[];
  withdraw: (id: string) => void;
  emitting: Emitting;
};
export const ViewContext = createContext<ViewHost>({
  dir: "",
  theme: "light",
  attach() {},
  draft() {},
  open() {},
  report() {},
  sent: [],
  live: { partials: {}, read: reads },
  actsOf: () => [],
  withdraw() {},
  emitting: { current: null },
});
export const useView = () => useContext(ViewContext);

// A path a view names: absolute as written, otherwise relative to the task directory. The host serves only files in
// the working directory or a task directory.
export const within = (dir: string, path: string) => (path.startsWith("/") ? path : `${dir}/${path}`);
// A relative file is in the task directory; the host reads a view reference from where it was written.
export const absolute = (ref: string, dir: string) => ref.replace(/^file:(?!\/)/, `file:${dir}/`);

// An agent's identity as the interface draws it, for a label in a view that names an agent: its hue (as --a) and its
// mark with its live state ring. Any other label gets null.
export function useAgents() {
  const state = useContext(ViewContext).live.state;
  return (label: unknown) => {
    const t = state && typeof label === "string" ? indexOf(state).byName.get(label) : undefined;
    if (!t || !state) return null;
    const doing = activity(state, t, Date.now());
    return {
      style: agentStyle(state, t.name),
      mark: <Mark state={state} name={t.name} size="xs" ring={doing.ring} needs={doing.needs} />,
    };
  };
}

type BoundaryProps = { fallback: (error: Error) => ReactNode; children: ReactNode; input?: unknown };
type BoundaryState = { error: Error | null; input?: unknown };

export class Contained extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: null };
  // A bad live reading must not retire a widget. Compare by value only
  // after a failure: resolution allocates fresh props even on unrelated updates.
  static getDerivedStateFromProps({ input }: BoundaryProps, state: BoundaryState) {
    if (input === state.input || (state.error && JSON.stringify(input) === JSON.stringify(state.input))) return null;
    return { input, error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children;
  }
}

const hostChanges = (changed: () => void) => api.onHostEvent((event) => event.type !== "partial" && changed());

// A read made now and again at every change subscribe reports (by default every host change), and when poke changes, one
// at a time: a change while a read runs makes exactly one more read, of the latest. The value changes only when what was
// read changed.
export function useLive<T>(
  read: (() => Promise<T>) | null,
  key: string,
  poke?: string,
  subscribe: (changed: () => void) => () => void = hostChanges,
): T | undefined {
  const [value, setValue] = useState<{ key: string; text: string; value: T }>();
  const enabled = !!read;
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
        if (!latest.current || !alive) break;
        try {
          const next = await latest.current();
          const text = JSON.stringify(next);
          if (alive) setValue((last) => (last?.key === key && last.text === text ? last : { key, text, value: next }));
        } catch {
          // A failed read must not latch running forever or expose stale contents.
          // Readers with a specific unavailable state can return it themselves.
          if (alive) setValue(undefined);
        }
      } while (more && alive);
      running = false;
    };
    again.current = run;
    run();
    const unwatch = subscribe(run);
    return () => {
      alive = false;
      again.current = undefined;
      unwatch();
    };
  }, [key, enabled]);
  useEffect(() => {
    if (poked.current === poke) return;
    poked.current = poke;
    again.current?.();
  }, [poke]);
  return enabled && value?.key === key ? value.value : undefined;
}

// A task file by its absolute path, with the revision the host read.
export const useViewFile = (path: string): TaskFile | undefined => useLive(() => api.taskFile(path), path);

export type Loaded = { values: Record<string, unknown>; errors: Record<string, string>; stopped: string[] };
// The view a source belongs to: its file, the task the page shows it on, and the directory that holds instruments/.
export type SourceView = { path: string; task?: number; dir: string };

// The directory a file or files source reads in, and whether everything under it counts.
export function watchedPath(source: { file?: unknown; files?: unknown }, dir: string) {
  const path = "file" in source ? source.file : source.files;
  if (typeof path !== "string" || !path) return null;
  const { base, deep } =
    "file" in source ? { base: path.replace(/\/?[^/]*$/, "") || ".", deep: false } : globBase(path);
  return { path: within(dir, base), deep };
}

// Every data source of a view, which the host reads and keeps current, each on its own; undefined until each has given a
// value once. The page tells the host the values of the view state the sources read; a change of one makes the host read
// only the sources that read it, and the last values stay until the new ones arrive.
export function useData(spec: View, view: SourceView & { revision: string }, state: StateModel): Loaded | undefined {
  const names = Object.keys(spec.data ?? {});
  const pointers = useMemo(() => [...new Set(statePointers(spec.data ?? {}))], [spec]);
  const key = JSON.stringify({
    path: view.path,
    task: view.task,
    revision: view.revision,
    state: Object.fromEntries(pointers.map((p) => [p, getByPath(state, p) ?? null])),
  });
  const [outcomes, setOutcomes] = useState<Record<string, api.SourceOutcome>>({});
  useEffect(
    () =>
      names.length
        ? api.showView(key, ({ view: _view, name, ...outcome }) =>
            setOutcomes((last) => ({ ...last, [name]: outcome })),
          )
        : undefined,
    [key],
  );
  return useMemo(() => {
    const loaded: Loaded = { values: {}, errors: {}, stopped: [] };
    for (const name of names) {
      const outcome = outcomes[name];
      if (!outcome) return undefined;
      loaded.values[name] = "value" in outcome ? outcome.value : null;
      if ("error" in outcome) loaded.errors[name] = outcome.error;
      if ("stopped" in outcome && !loaded.stopped.includes(outcome.stopped)) loaded.stopped.push(outcome.stopped);
    }
    return loaded;
  }, [outcomes, spec]);
}

const darkNow = () =>
  document.documentElement.dataset.theme === "dark" ||
  (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);

function watchAppearance(update: () => void) {
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme", "data-palette"] });
  const media = matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", update);
  return () => {
    observer.disconnect();
    media.removeEventListener("change", update);
  };
}

export function useTheme(): "light" | "dark" {
  return useSyncExternalStore(watchAppearance, darkNow) ? "dark" : "light";
}

export function useColorPalette() {
  return useSyncExternalStore(watchAppearance, () => document.documentElement.dataset.palette ?? "apple-pi");
}

const verbs: Record<string, string> = Object.fromEntries(
  Object.entries(actions).map(([name, { verb }]) => [name, verb]),
);

// What an event of an element does, in the host's words, printed beside the control the agent drew.
export function does(element: { on?: Record<string, unknown> }, event: string) {
  const bound = element.on?.[event];
  return [bound ?? []]
    .flat()
    .map((b) => verbs[(b as { action: string }).action])
    .join(", ");
}
