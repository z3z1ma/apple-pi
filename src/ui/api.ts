// The page's one connection to its host: the human's token, every request, the event streams, and the shapes
// of what the host sends.
import type { Message } from "@earendil-works/pi-ai";
import type { BashDetails } from "../bash.ts";
import { applyChanges, type StateChanges } from "../changes.ts";
import type { Host, HostEvent, HostState } from "../host.ts";
import type { Result } from "../operations.ts";
import type { TerminalInfo, ViewerEvent } from "../pty.ts";
import type { Store, StoredEntry } from "../store.ts";
import type { DeliveryDetails } from "../tasks.ts";

export type {
  BashDetails,
  DeliveryDetails,
  HostEvent,
  HostState,
  Message,
  Result,
  StoredEntry,
  TerminalInfo,
  ViewerEvent,
};
export type TrajectoryInfo = HostState["trajectories"][number];
export type TaskInfo = HostState["tasks"][number];
export type Command = HostState["commands"][number];
export type TaskMessage = ReturnType<Store["taskMessages"]>[number];
export type TaskLinks = ReturnType<Store["taskLinks"]>;
export type Inference = ReturnType<Store["inferences"]>[number];
export type ScriptCall = ReturnType<Store["scriptCalls"]>[number];
export type Mentions = ReturnType<Store["mentions"]>;
export type CommandRecord = ReturnType<Store["commands"]>[number];
export type OpenChoice = Awaited<ReturnType<typeof import("../instruments/files.ts").openChoices>>[number];
export type HumanRequest = HostState["requests"][number];
export type Instrument = { name: string; path: string; revision: string };
export type TaskSummary = ReturnType<typeof import("../instruments/files.ts").taskSummary>;
export type TaskFiles = Awaited<ReturnType<typeof import("../instruments/files.ts").taskFiles>>;
export type MessageRecord = NonNullable<ReturnType<Store["message"]>>;
export type TaskFile = { revision: string; text: string; ok: boolean };
export type Timeline = ReturnType<Store["timeline"]>;
export type Score = ReturnType<Store["score"]>;
export type StackEdit = ReturnType<Store["stackEdits"]>[number];
export type TerminalRecord = ReturnType<Host["terminals"]["record"]>;
export type Checkpoint = {
  id: string;
  dir: string;
  restore: string;
  dependencies: { task: number; path: string; target: string; reason: string }[];
};

// The launcher opens the page with a single-use code in the fragment. It is exchanged once for the human's
// token, which only this tab keeps (sessionStorage is per origin, port included).
const TOKEN = "apple-pi-token";
let token = sessionStorage.getItem(TOKEN);

let refuse = (message: string) => alert(message);
let signedOut = () => {};

// The workspace shows host refusals in one place and a lost identity as its own screen; it installs both here.
export function onRefusal(handler: (message: string) => void) {
  refuse = handler;
}
export function onSignedOut(handler: () => void) {
  signedOut = handler;
}

// Reads a launch code from the fragment, on load and whenever a fresh sign-in link is pasted into the tab.
export async function signIn() {
  const code = new URLSearchParams(location.hash.slice(1)).get("code");
  if (code !== null) {
    history.replaceState(null, "", location.pathname + location.search);
    const response = await fetch("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
    if (response.ok) {
      token = (await response.json()).token as string;
      sessionStorage.setItem(TOKEN, token);
    }
  }
  return token !== null;
}

export async function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(path, { ...init, headers });
  if (response.status === 401) {
    token = null;
    sessionStorage.removeItem(TOKEN);
    signedOut();
  }
  return response;
}

async function get<T>(path: string): Promise<T> {
  const response = await request(path);
  if (!response.ok)
    throw new Error((await response.json().catch(() => ({}))).error ?? `The host answered ${response.status}.`);
  return response.json();
}

// A refused write is shown through the refusal handler and resolves to null.
async function post<T>(path: string, body: unknown = {}): Promise<T | null> {
  const response = await request(path, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (response.ok) return result;
  refuse(result.error ?? `The host answered ${response.status}.`);
  return null;
}

// Calls the stream's handler with each event until the stream ends; rejects when it cannot open or is aborted.
async function stream<T>(path: string, onEvent: (event: T) => void, signal: AbortSignal) {
  const response = await request(path, { signal });
  if (!response.ok) throw new Error(`The host answered ${response.status}.`);
  return readEvents(response, onEvent);
}

async function readEvents<T>(response: Response, onEvent: (event: T) => void) {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const lines = (buffer + value).split("\n");
    buffer = lines.pop()!;
    for (const line of lines) onEvent(JSON.parse(line));
  }
}

const enc = encodeURIComponent;

const hostListeners = new Set<(event: HostEvent) => void>();

// Every host event that watchHost receives also reaches these listeners; returns the unsubscribe.
export function onHostEvent(listener: (event: HostEvent) => void) {
  hostListeners.add(listener);
  return () => void hostListeners.delete(listener);
}

// Host events for as long as the signal allows, reconnecting after a lost connection while the token is valid. A
// stream's first state event is whole and each later one carries only changes, which are merged here into the whole state.
export async function watchHost(
  onEvent: (event: HostEvent) => void,
  onLive: (live: boolean) => void,
  signal: AbortSignal,
) {
  while (!signal.aborted && token) {
    let state: HostState;
    const receive = (received: HostEvent | { type: "state"; changes: StateChanges }) => {
      const event: HostEvent =
        "changes" in received ? { type: "state", state: (state = applyChanges(state, received.changes)) } : received;
      if (event.type === "state") state = event.state;
      onLive(true);
      onEvent(event);
      hostListeners.forEach((listener) => listener(event));
    };
    await stream("/api/events", receive, signal).catch(() => {});
    onLive(false);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

export const watchTerminal = (id: string, view: string, onEvent: (event: ViewerEvent) => void, signal: AbortSignal) =>
  stream<ViewerEvent>(`/api/terminals/${enc(id)}/stream?view=${enc(view)}`, onEvent, signal).catch(() => {});

// The directories the page's views read, watched over one stream for the whole page, opened again when the set changes;
// a change calls the listeners of its directory. Returns the unsubscribe.
const watched = new Map<string, { path: string; listeners: Set<() => void> }>();
let watching: AbortController | undefined;
let rewatch = false;
function watchAgain() {
  if (rewatch) return;
  rewatch = true;
  queueMicrotask(() => {
    rewatch = false;
    watching?.abort();
    watching = watched.size ? new AbortController() : undefined;
    if (!watching) return;
    const changed = ({ path }: { path: string }) =>
      watched.forEach((w) => w.path === path && w.listeners.forEach((listener) => listener()));
    stream(`/api/watch?${[...watched.keys()].join("&")}`, changed, watching.signal).catch(() => {});
  });
}
export function watchPath(path: string, deep: boolean, listener: () => void) {
  const key = `${deep ? "deep" : "flat"}=${enc(path)}`;
  if (!watched.has(key)) {
    watched.set(key, { path, listeners: new Set() });
    watchAgain();
  }
  watched.get(key)!.listeners.add(listener);
  return () => {
    const w = watched.get(key)!;
    w.listeners.delete(listener);
    if (!w.listeners.size) {
      watched.delete(key);
      watchAgain();
    }
  };
}

// What a view's data source gives the page: its value, the error the view prints, or the words saying its owner is stopped.
export type SourceOutcome = { value: unknown } | { error: string } | { stopped: string };
type SourceEvent = SourceOutcome & { view: string; name: string };

// The views the page shows, each as {path, task?, revision, state}, read by the host over one stream for the whole page.
// When the set changes the page opens a new stream and closes the old one once the new one is open, so the host goes on
// with each source both share instead of reading it again. Returns the unsubscribe.
const shown = new Map<string, Set<(event: SourceEvent) => void>>();
let showing: AbortController | undefined;
let reshow = false;
function showAgain() {
  if (reshow) return;
  reshow = true;
  queueMicrotask(() => {
    reshow = false;
    const previous = showing;
    showing = shown.size ? new AbortController() : undefined;
    if (!showing) return previous?.abort();
    const body = JSON.stringify({ views: [...shown.keys()] });
    request("/api/views/data", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body,
      signal: showing.signal,
    })
      .then((response) => {
        previous?.abort();
        if (response.ok)
          return readEvents<SourceEvent>(response, (event) =>
            shown.get(event.view)?.forEach((listener) => listener(event)),
          );
        return undefined;
      })
      .catch(() => previous?.abort());
  });
}
export function showView(view: string, listener: (event: SourceEvent) => void) {
  if (!shown.has(view)) {
    shown.set(view, new Set());
    showAgain();
  }
  shown.get(view)!.add(listener);
  return () => {
    const listeners = shown.get(view)!;
    listeners.delete(listener);
    if (!listeners.size) {
      shown.delete(view);
      showAgain();
    }
  };
}

export const entries = (name: string) => get<StoredEntry[]>(`/api/trajectories/${enc(name)}/entries`);
// A window of a record: the entries after a seq, or a page of them before a seq, around an entry or at the end.
export const entriesWindow = (
  name: string,
  at: { after?: number; before?: number; around?: string; at?: number } = {},
) =>
  get<StoredEntry[]>(
    `/api/trajectories/${enc(name)}/entries?${new URLSearchParams({ count: String(PAGE), ...Object.fromEntries(Object.entries(at).map(([k, v]) => [k, String(v)])) })}`,
  );
export const stackEdits = (name: string) => get<StackEdit[]>(`/api/trajectories/${enc(name)}/edits`);
// The score of a span, reduced by the host to `buckets` columns, its marks merged within `pitch` of them.
export const score = (span: { from?: number; to?: number }, buckets: number, pitch: number) =>
  get<Score>(
    `/api/score?${new URLSearchParams({ buckets: String(buckets), pitch: String(pitch), ...Object.fromEntries(Object.entries(span).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(Math.round(v))]]))) })}`,
  );
export const inferences = (name: string) => get<Inference[]>(`/api/trajectories/${enc(name)}/inferences`);
export const commands = (name: string) => get<CommandRecord[]>(`/api/trajectories/${enc(name)}/commands`);
export const openChoices = () => get<OpenChoice[]>("/api/choices/open");
export const viewChoices = (view: string) =>
  get<{ option: string | null; item?: string; id: number; created_at: string }[]>(
    `/api/choices?${new URLSearchParams({ view })}`,
  );
export const scriptCalls = (name: string) => get<ScriptCall[]>(`/api/trajectories/${enc(name)}/script-calls`);
export const timeline = () => get<Timeline>("/api/timeline");
export const stack = (inference: number) => get<Message[]>(`/api/inferences/${inference}/stack`);
export const viewNamed = (ref: string, from?: string) =>
  get<ReturnType<typeof import("../instruments/files.ts").viewNamed>>(
    `/api/view?ref=${enc(ref)}${from ? `&from=${enc(from)}` : ""}`,
  );
export const entryOwner = (id: string) => get<NonNullable<ReturnType<Store["entryOwner"]>>>(`/api/entries/${enc(id)}`);
export const mentions = (text: string) => get<Mentions>(`/api/mentions?text=${enc(text)}`);
export const taskMessages = (task: number) => get<TaskMessage[]>(`/api/tasks/${task}/messages`);
export const taskLinks = (task: number, count: number) => get<TaskLinks>(`/api/tasks/${task}/links?count=${count}`);
export const taskFiles = (task: number, path: string, count: number) =>
  get<TaskFiles>(`/api/tasks/${task}/files?${new URLSearchParams({ path, count: String(count) })}`);
export const terminalRecord = (id: string) => get<TerminalRecord>(`/api/terminals/${enc(id)}`);
export const instruments = (task: number) => get<Instrument[]>(`/api/tasks/${task}/instruments`);
export const taskSummary = (task: number) => get<TaskSummary>(`/api/tasks/${task}`);
export type Observation = ReturnType<Store["observations"]>[number];
export const observations = (before?: number) =>
  get<Observation[]>(`/api/observations${before === undefined ? "" : `?before=${before}`}`);
export const observation = (id: number) => get<Observation>(`/api/observations/${id}`);
export const message = (id: number) => get<MessageRecord>(`/api/messages/${id}`);
export const models = () => get<Host["models"]>("/api/models");
export const pathAt = (path: string) =>
  get<{ entries?: { name: string; dir: boolean }[]; revision?: string }>(`/api/path?path=${enc(path)}`);

const fileUrl = (path: string) => `/api/file?path=${enc(path)}`;

export async function taskFile(path: string): Promise<TaskFile> {
  const response = await request(fileUrl(path));
  if (!response.ok) return { revision: "", text: `cannot load ${path}: ${(await response.json()).error}`, ok: false };
  return { revision: response.headers.get("x-revision")!, text: await response.text(), ok: true };
}

// An object URL for a task file's bytes, for an <img>; the caller revokes it.
export async function taskFileUrl(path: string) {
  const response = await request(fileUrl(path));
  return response.ok ? URL.createObjectURL(await response.blob()) : "";
}

// The model-facing operations, called as the human.
export const operation = (name: string, params: Record<string, unknown>) => post<Result>(`/api/ops/${name}`, params);

// An act a view proposed, committed by the human: the host's result, or its refusal for the act's own line.
export async function commitAct(
  name: string,
  params: Record<string, unknown>,
  proposedBy: string,
): Promise<{ error: string } | { error?: undefined; text: string; ref?: string }> {
  const response = await request(`/api/ops/${encodeURIComponent(name)}?proposed_by=${encodeURIComponent(proposedBy)}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(params),
  });
  const result = await response.json().catch(() => ({}));
  return response.ok ? result : { error: result.error ?? `The host answered ${response.status}.` };
}

// How many rows a paged read asks for at a time; each "show more" asks for one page more.
export const PAGE = 50;

// What an HTML page reads with the sources' rules: a file, the files of a glob, or a command run as the view's owner;
// the value, or the error the page gets.
export async function readViewSource(read: {
  path: string;
  task?: number;
  source: unknown;
}): Promise<{ value: unknown } | { error: string }> {
  try {
    const response = await request("/api/views/read", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(read),
    });
    const result = await response.json().catch(() => ({}));
    return response.ok ? result : { error: result.error ?? `The host answered ${response.status}.` };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

// The read an agent-made page asks for: the same introspect every agent has. Its refusal goes back to the page, not
// to the human. JSON callers receive the complete rows.
export async function introspect(
  query: string,
  signal?: AbortSignal,
  params: unknown[] = [],
): Promise<{ columns: string[]; rows: unknown[][] } | { error: string }> {
  const response = await request("/api/ops/introspect", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query, params }),
    ...(signal ? { signal } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) return { error: result.error ?? `The host answered ${response.status}.` };
  if (Array.isArray(result.columns) && Array.isArray(result.rows))
    return { columns: result.columns, rows: result.rows };
  return { error: "The host did not return columns and rows." };
}

// Each Stop is announced with whom it stops (null: everything) and the request, so the chrome prints one receipt for
// every place that stops.
const stopping = (name: string | null, request: Promise<unknown>) => (
  dispatchEvent(new CustomEvent("stop", { detail: { name, request } })),
  request
);
export const stopTrajectory = (name: string) => stopping(name, post("/api/ops/stop", { names: [name] }));
export const retire = (name: string) => post<Result>("/api/ops/retire", { names: [name] });
export type AgentRecord = NonNullable<ReturnType<Store["record"]>>;
export const agentRecord = (key: string) => get<AgentRecord>(`/api/trajectories/${enc(key)}`);
export const setModel = (name: string, choice: { model: string; effort: string }) =>
  post(`/api/trajectories/${enc(name)}/model`, choice);
export const setBashBudget = (total: number) => post<HostState["bash"]>("/api/bash/budget", { total });
export const cancelCommand = (id: number) => post(`/api/commands/${id}/cancel`);
export const checkpoint = (dir: string) => post<Checkpoint>("/api/checkpoint", { dir });
export const stopHost = () => post("/api/host/stop");
export const stopAll = () => stopping(null, post("/api/stop"));
export const answerServices = (start: boolean) => post<Result>("/api/services", { start });
export const choose = (choice: {
  task?: number;
  path: string;
  revision: string;
  option: string;
  item?: string;
  note?: string;
}) => post<Result>("/api/choices", choice);

// A view's failure on this page goes to the host once per view revision and error; the host tells the agents on the task,
// or the agent whose own view it is.
// The human already sees the failure in place, so a refusal of the report is not shown again.
const reported = new Set<string>();
export function reportViewError(failure: { task?: number; path: string; revision: string; message: string }) {
  const key = JSON.stringify(failure);
  if ((!failure.revision && !/^(entry|message):/.test(failure.path)) || reported.has(key)) return;
  reported.add(key);
  request("/api/views/errors", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(failure),
  }).catch(() => {});
}
export const openTerminal = (view: string) => post<{ id: string }>("/api/terminals", { view });
export const terminalAction = (id: string, view: string, action: string, body: Record<string, unknown> = {}) =>
  post(`/api/terminals/${enc(id)}/${action}`, { view, ...body });

export function bytes(size: number) {
  return size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export function clock(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}
