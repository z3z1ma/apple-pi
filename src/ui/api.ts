import type { AppSettings, AppMetadata, WorkerTarget, WorkerResult, WorkerAction } from "../core/page-api.d.ts";
import type { ApiResults } from "../core/api-results.d.ts";
import { createApi } from "../core/api.ts";
import { operationPath } from "../core/operation-names.ts";
import { networkPath, networkPeer, scopedPath } from "./network-scope.ts";
import { bindViewer, session } from "./identity.ts";
// The page's one connection to its host: the human's token, every request, the event streams, and the shapes
// of what the host sends.
import { connectPreferences } from "./preferences.ts";
import type { McpChange, McpConnection, McpSettings } from "../core/mcp.ts";
import type { LoginAction, LoginState, ProviderOption } from "../core/provider-login.ts";
import type { AppPreview } from "../core/app-preview.ts";
import type { DesktopPreferences } from "../core/desktop-preferences.ts";
import type { UsageGroup, UsagePeriod } from "../core/usage-history.ts";
import type { Message } from "@earendil-works/pi-ai";
import type { Attachment } from "../core/attachments.ts";
import type { BashDetails } from "../bash.ts";
import { applyBrowserChanges, applyChanges } from "../changes.ts";
import type { readReplies } from "../transcript-read.ts";
import type { panelReads } from "../panel-read.ts";
import type { Host } from "../host.ts";
import type {
  DecisionAnchor,
  DecisionDetail,
  DecisionHistoryFilter,
  DecisionHistoryPage,
  DecisionType,
  EntryMention,
  HostEvent,
  HostState,
  HostStreamEvent,
  ModelSettings,
  ReferenceRules,
  Inference,
  PromptTemplate,
  PromptContent,
  Skill,
  Supervision,
  SupervisorInbox,
  SupervisorReview,
  SupervisorSettings,
  StoredEntry,
  ViewerEvent,
} from "../browser-contract.ts";
export type {
  DecisionAnchor,
  DecisionDetail,
  DecisionHistoryFilter,
  DecisionHistoryPage,
  DecisionHistoryRow,
  DecisionType,
  Command,
  HostEvent,
  HostState,
  Inference,
  Supervision,
  StoredEntry,
  TaskInfo,
  TerminalInfo,
  TrajectoryInfo,
  ViewerEvent,
} from "../browser-contract.ts";
import type { Result } from "../operations.ts";
import type {
  ChangeSource,
  GitMutationRequest,
  GitMutationResult,
  RevisionPair,
  WorkspacePatch,
} from "../core/workspace-changes.ts";
import type { CodebaseFile, CodebaseSave } from "../core/codebase.ts";
import type { Store } from "../store.ts";
import type { DeliveryDetails } from "../tasks.ts";

export type { BashDetails, DeliveryDetails, Message, Result };
export type TaskMessage = ReturnType<Store["taskMessages"]>[number];
export type TaskLinks = ReturnType<Store["taskLinks"]>;
export type ScriptCall = ReturnType<Store["scriptCalls"]>[number];
export type Mentions = ReturnType<Store["mentions"]>;
export type CommandRecord = ReturnType<Store["commands"]>[number];
export type App = AppMetadata & { name: string; path: string; revision: string };
export type TaskSummary = ReturnType<typeof import("../apps/files.ts").taskSummary>;
export type TaskFiles = Awaited<ReturnType<typeof import("../apps/files.ts").taskFiles>>;
export type MessageRecord = NonNullable<ReturnType<Store["message"]>>;
export type TaskFile = { revision: string; text: string; ok: boolean };
type Timeline = ReturnType<Store["timeline"]>;
export type Score = ReturnType<Store["score"]>;
export type StackEdit = ReturnType<Store["stackEdits"]>[number];
export type TerminalRecord = ReturnType<Host["terminals"]["record"]>;

// The same reads as HTML apps, with full host types for the native workspace.
interface NativeResults extends ApiResults<HostState, Skill> {
  models: Host["models"];
  decisionHistory: DecisionHistoryPage;
  decisionDetail: DecisionDetail;
  attachmentMetadata: Attachment;
  agentRecord: AgentRecord;
  mentionEntries: EntryMention[];
  entries: StoredEntry[];
  decisionAnchors: DecisionAnchor[];
  stackEdits: StackEdit[];
  score: Score;
  inferences: Inference[];
  commands: CommandRecord[];
  commandTail: { rows: CommandRecord[]; views: number[] };
  scriptCalls: ScriptCall[];
  workReturn: WorkResult;
  timeline: Timeline;
  exchange: ReturnType<typeof panelReads.exchange>;
  compare: ReturnType<typeof panelReads.compare>;
  stack: Message[];
  entryOwner: NonNullable<ReturnType<Store["entryOwner"]>>;
  mentions: Mentions;
  taskSummary: TaskSummary;
  observations: Observation[];
  observation: Observation;
  messageWork: MessageWork;
  message: MessageRecord;
  taskMessages: TaskMessage[];
  taskMailPage: TaskMailPage;
  taskFiles: TaskFiles;
  taskLinks: TaskLinks;
  taskViews: Record<number, App[]>;
  apps: App[];
  viewNamed: ReturnType<typeof import("../apps/files.ts").viewNamed>;
  viewChoices: ReturnType<typeof import("../apps/files.ts").viewChoices>;
  terminalRecord: TerminalRecord;
}
const { api: reads, path: apiPath } = createApi<NativeResults>(request);
export { apiPath };

// The launcher opens the page with a single-use code in the fragment. It is exchanged once for the human's
// token, which only this tab keeps (sessionStorage is per origin, port included).
const TOKEN = "apple-pi-token";
let token = sessionStorage.getItem(TOKEN);
// Back/Forward may restore a document from before a new launch in this tab.
// Do not operate the old UI with a different tab credential.
if (typeof window !== "undefined")
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && token !== sessionStorage.getItem(TOKEN)) location.reload();
  });

type Refuse = (message: string, form?: HTMLFormElement) => void;
let refuse: Refuse = (message) => alert(message);
let signedOut = () => {};

// The workspace shows host refusals in one place and a lost identity as its own screen; it installs both here.
export const showRefusal: Refuse = (message, form) => refuse(message, form);

export function onRefusal(handler: Refuse) {
  refuse = handler;
}
export function onSignedOut(handler: () => void) {
  signedOut = handler;
}

async function sendPreferences(patch: DesktopPreferences) {
  const body = JSON.stringify(patch);
  const response = await request("/api/desktop-preferences", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    keepalive: body.length < 65536,
  });
  if (!response.ok) throw new Error(`The host answered ${response.status}.`);
}
// A split pane already has the shell's viewer.
if (session()) connectPreferences(undefined, sendPreferences);

export async function signIn(restored: () => void) {
  const code = networkPeer ? null : new URLSearchParams(location.hash.slice(1)).get("code");
  if (code !== null) {
    history.replaceState(null, "", location.pathname + location.search);
    // An expired or mistyped link must not silently use the previous identity.
    token = null;
    sessionStorage.removeItem(TOKEN);
  } else if (!token) return false;
  const signal = AbortSignal.timeout(15000);
  try {
    const response =
      code === null
        ? await request("/api/session", { signal, cache: "no-store" })
        : await fetch("/api/session", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ code }),
            signal,
          });
    if (response.status === 401) return false;
    if (!response.ok) return { retry: !!token, detail: sessionIssue(response.status) };
    await restoreSession(response, code !== null, restored);
    return true;
  } catch (error) {
    // A launch link may already have been consumed. Only retry with a tab credential.
    const detail = signal.aborted
      ? "The host did not respond within 15 seconds."
      : error instanceof TypeError
        ? "Could not reach the host."
        : "Could not read the session from the host.";
    return { retry: !!token, detail };
  }
}

function sessionIssue(status: number) {
  if (networkPeer) {
    if (status === 503) return "The selected machine is offline. Retry when it reconnects.";
    if (status === 403) return "Only the owner can open this workspace.";
  }
  return `The host answered HTTP ${status}.`;
}

async function restoreSession(response: Response, launch: boolean, restored: () => void) {
  const result = await response.json();
  if (!result?.person?.id || !Array.isArray(result.people) || !result.sessionId || typeof result.cwd !== "string")
    throw new Error("Invalid session.");
  if (launch) {
    if (typeof result.token !== "string" || !result.token) throw new Error("Missing session token.");
    sessionStorage.setItem(TOKEN, result.token);
    token = result.token;
  }
  bindViewer(result);
  connectPreferences(result.preferences, sendPreferences, result.favoriteFolders);
  restored();
}

export function request(path: string, init: RequestInit = {}) {
  return authenticated(networkPath(path), init);
}

// Only the machine switcher looks out through the originating browser session.
// This fixed read is not an alternate transport for workspace actions.
export function launchDirectory(signal: AbortSignal) {
  return authenticated("/api/network", { signal });
}

async function authenticated(path: string, init: RequestInit) {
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

// Explicit host-scoped actions are only issued from the owner shell. A bad
// destination must never be interpreted as a local operation or a second hop.
async function requestPeer(peer: string, path: string, init: RequestInit = {}) {
  if (networkPeer) throw new Error("Cannot forward through another workspace.");
  return request(scopedPath(peer, path), init);
}
export async function peerOperation(peer: string, name: string, params: Record<string, unknown>): Promise<Result> {
  const response = await requestPeer(peer, operationPath(name), {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(params),
  });
  if (!response.ok)
    throw new Error((await response.json().catch(() => ({}))).error ?? `${peer} answered ${response.status}.`);
  return response.json();
}

async function get<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await request(path, init);
  if (response.status === 404 && path.startsWith("/api/supervisor"))
    throw new Error("Restart the host to use Supervisor reports.");
  if (networkPeer && response.status === 404 && path.startsWith("/api/timeline/"))
    throw new Error(`Update ${networkPeer} to view this panel.`);
  if (!response.ok)
    throw new Error((await response.json().catch(() => ({}))).error ?? `The host answered ${response.status}.`);
  return response.json();
}

export async function desktopPreviews(input?: Omit<AppPreview, "at">, path?: string): Promise<AppPreview[]> {
  if (networkPeer) return [];
  const query = path === undefined ? "" : `?path=${encodeURIComponent(path)}`;
  return get(
    `/api/desktop-previews${query}`,
    input && {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
}

// A refused write is shown through the refusal handler and resolves to null.
export async function post<T>(path: string, body: unknown = {}): Promise<T | null> {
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
export async function stream<T>(path: string, onEvent: (event: T) => void, signal: AbortSignal) {
  const response = await request(path, { signal });
  return readEvents(response, onEvent, signal);
}

export async function readEvents<T>(response: Response, onEvent: (event: T) => void, signal: AbortSignal) {
  if (!response.ok) throw new Error(`The host answered ${response.status}.`);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  // A large initial state can arrive in hundreds of pieces. Scan only the new
  // chunk and join a fragmented line once, when its delimiter arrives.
  const fragments: string[] = [];
  function consume(value: string) {
    let start = 0;
    for (let end = value.indexOf("\n"); end !== -1; end = value.indexOf("\n", start)) {
      if (signal.aborted) return;
      let line = value.slice(start, end);
      if (fragments.length) {
        fragments.push(line);
        line = fragments.join("");
        fragments.length = 0;
      }
      onEvent(JSON.parse(line));
      start = end + 1;
    }
    if (start < value.length) fragments.push(value.slice(start));
  }
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) return;
      consume(value);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// Only subscriptions retry: a lost connection or clean EOF starts a fresh subscription after a short delay.
// Aborting the subscription also cancels that delay; a refused identity ends the loop.
export async function subscribe(signal: AbortSignal, connect: () => Promise<void>) {
  while (!signal.aborted && token) {
    await connect().catch(() => {});
    if (signal.aborted || !token) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, 1000);
      signal.addEventListener("abort", done, { once: true });
    });
  }
}

const enc = encodeURIComponent;

const hostListeners = new Set<(event: HostEvent) => void>();

export function publishHostEvent(event: HostEvent) {
  hostListeners.forEach((listener) => listener(event));
}

// Every host event that watchHost receives also reaches these listeners; returns the unsubscribe.
export function onHostEvent(listener: (event: HostEvent) => void) {
  hostListeners.add(listener);
  return () => void hostListeners.delete(listener);
}

// A mobile connection can go silent without closing while a separate POST
// still succeeds. Expect activity after a send; never retry the write itself.
type HostStream = { connection: AbortController; received: number };
let hostStream: HostStream | undefined;
function expectUpdate(stream: HostStream, before: number) {
  setTimeout(() => {
    if (hostStream === stream && stream.received === before) stream.connection.abort();
  }, 1200);
}

// Host events for as long as the signal allows, reconnecting after a lost connection while the token is valid. A
// stream's first state event is whole and each later one carries only changes, which are merged here into the whole state.
export async function watchHost(
  onEvent: (event: HostEvent) => void,
  onLive: (live: boolean, issue?: string) => void,
  signal: AbortSignal,
) {
  await subscribe(signal, async () => {
    const connection = new AbortController();
    const active = { connection, received: 0 };
    hostStream = active;
    const current = AbortSignal.any([signal, connection.signal]);
    let lastEvent = Date.now();
    const resume = () => {
      if (!document.hidden && Date.now() - lastEvent > 15000) connection.abort();
    };
    document.addEventListener("visibilitychange", resume, { signal: current });
    window.addEventListener("online", resume, { signal: current });
    let state: HostState;
    const receive = (received: HostStreamEvent) => {
      const event: HostEvent =
        "changes" in received
          ? { type: "state", state: (state = applyBrowserChanges(state, received.changes)) }
          : received;
      if (event.type === "state") state = event.state;
      active.received++;
      lastEvent = Date.now();
      onLive(true);
      onEvent(event);
      publishHostEvent(event);
    };
    let issue = "The host closed the update stream.";
    try {
      const response = await request(apiPath("events", {}), { signal: current, headers: { "apple-pi-roster": "1" } });
      if (!response.ok) issue = `The host answered HTTP ${response.status}.`;
      else await readEvents(response, receive, current);
    } catch (error) {
      issue =
        error instanceof SyntaxError ? "Could not read the host’s updates." : "Could not connect to live updates.";
    } finally {
      connection.abort();
      if (hostStream === active) hostStream = undefined;
      onLive(false, issue);
    }
  });
}

type OwnerChange = { peer: string } & (
  | { state: HostState }
  | { changes: import("../changes.ts").StateChanges }
  | { offline: true }
  | { degraded: true }
);
// A single subscription regardless of the machine count. Never publish these
// events to the local record listeners: agent names and sequences can collide.
export function watchOwners(
  query: string,
  update: (id: string, state: HostState | undefined, issue?: import("./machine-health.ts").StreamIssue) => void,
  signal: AbortSignal,
) {
  return subscribe(signal, async () => {
    const states = new Map<string, HostState>();
    try {
      await stream<OwnerChange>(
        `/api/network/owners?${new URLSearchParams(query).size > 64 ? "mine=1" : query}`,
        (event) => {
          const id = event.peer;
          if ("offline" in event || "degraded" in event) {
            states.delete(id);
            update(id, undefined, "offline" in event ? "offline" : "degraded");
            return;
          }
          const state = "state" in event ? event.state : applyChanges(states.get(id)!, event.changes);
          states.set(id, state);
          update(id, state);
        },
        signal,
      );
    } finally {
      if (!signal.aborted)
        for (const id of new URLSearchParams(query).getAll("peer")) update(id, undefined, "degraded");
    }
  });
}

export const watchTerminal = (id: string, view: string, onEvent: (event: ViewerEvent) => void, signal: AbortSignal) =>
  stream<ViewerEvent>(apiPath("terminalStream", { id, view }), onEvent, signal).catch(() => {});

// The directories the page's views read, watched over one stream for the whole page, opened again when the set changes;
// a change calls the listeners of its directory. Returns the unsubscribe.
type WatchListener = (reason: "connected" | "changed") => void;
const watched = new Map<string, { path: string; deep: boolean; root?: string; listeners: Set<WatchListener> }>();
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
    const signal = watching.signal;
    const paths = [...watched.keys()];
    const root = [...watched.values()].find((item) => item.root)?.root;
    const deep: string[] = [];
    const flat: string[] = [];
    for (const item of watched.values()) (item.deep ? deep : flat).push(item.path);
    const notify = (path?: string) => {
      const listeners = new Set<WatchListener>();
      for (const key of paths) {
        const w = watched.get(key);
        if (w && (path === undefined || path === w.path)) w.listeners.forEach((listener) => listeners.add(listener));
      }
      listeners.forEach((listener) => listener(path === undefined ? "connected" : "changed"));
    };
    void subscribe(signal, async () => {
      const response = await reads.watch({ flat, deep, root }, { signal });
      // No change events are retained during a disconnect (or while the set is replaced). Read again once
      // the server has installed the watches so the next notification cannot leave an unseen gap.
      if (response.ok && !signal.aborted) notify();
      await readEvents<{ path: string }>(response, ({ path }) => notify(path), signal);
    });
  });
}
export function watchPath(path: string, deep: boolean, listener: WatchListener, root?: string) {
  const key = `${deep ? "deep" : "flat"}:${path}`;
  if (!watched.has(key)) {
    watched.set(key, { path, deep, ...(root ? { root } : {}), listeners: new Set() });
    watchAgain();
  }
  const w = watched.get(key)!;
  w.listeners.add(listener);
  return () => {
    if (watched.get(key) !== w) return;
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
const shown = new Map<
  string,
  {
    listeners: Set<(event: SourceEvent) => void>;
    outcomes: Map<string, { event: SourceEvent; text: string }>;
  }
>();
let showing: AbortController | undefined;
let active: AbortController | undefined;
let reshow = false;
function showAgain() {
  if (reshow) return;
  reshow = true;
  queueMicrotask(() => {
    reshow = false;
    // Keep the established stream's sources held, but stop a superseded attempt to open its replacement.
    if (showing !== active) showing?.abort();
    showing = shown.size ? new AbortController() : undefined;
    if (!showing) {
      active?.abort();
      active = undefined;
      return;
    }
    const current = showing;
    const held = new Map(shown);
    const body = JSON.stringify({ views: [...held.keys()] });
    void subscribe(current.signal, async () => {
      try {
        const response = await request("/api/views/data", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body,
          signal: current.signal,
        });
        if (showing === current && response.ok && !current.signal.aborted) {
          if (active !== current) active?.abort();
          active = current;
        }
        await readEvents<SourceEvent>(
          response,
          (event) => {
            if (active !== current) return;
            const view = held.get(event.view);
            if (!view || shown.get(event.view) !== view) return;
            const text = JSON.stringify(event);
            if (view.outcomes.get(event.name)?.text === text) return;
            view.outcomes.set(event.name, { event, text });
            view.listeners.forEach((listener) => listener(event));
          },
          current.signal,
        );
      } finally {
        if (active === current) active = undefined;
        // A failed replacement leaves the established stream serving its still-held views. The old stream
        // must not reconnect once it ends, and an identity refusal closes it as well.
        if (showing !== current) current.abort();
        if (!token) {
          active?.abort();
          active = undefined;
        }
      }
    });
  });
}
export function showView(view: string, listener: (event: SourceEvent) => void) {
  if (!shown.has(view)) {
    shown.set(view, { listeners: new Set(), outcomes: new Map() });
    showAgain();
  }
  const held = shown.get(view)!;
  if (!held.listeners.has(listener)) {
    held.listeners.add(listener);
    held.outcomes.forEach(({ event }) => listener(event));
  }
  return () => {
    if (shown.get(view) !== held) return;
    held.listeners.delete(listener);
    if (!held.listeners.size) {
      shown.delete(view);
      showAgain();
    }
  };
}

export const entries = (name: string) => reads.entries({ name });
export const mentionEntries = (name: string, query: string, signal: AbortSignal) =>
  reads.mentionEntries({ name, q: query }, { signal });
export const replies = (id: string, before?: number) =>
  get<ReturnType<typeof readReplies>>(
    `/api/trajectories/${enc(id)}/replies${before === undefined ? "" : `?before=${before}`}`,
  );
// A window of a record: the entries after a seq, or a page of them before a seq, around an entry or at the end.
type WindowAt = { after?: number; before?: number; around?: string; at?: number };
export const entriesWindow = (name: string, at: WindowAt = {}, count = PAGE, signal?: AbortSignal) =>
  reads.entries({ name, count, ...at }, { signal });
export async function entriesPreview(id: string, at: WindowAt, signal: AbortSignal) {
  if (!networkPeer) return;
  const response = await request(apiPath("entries", { name: id, count: PAGE, ...at }), {
    signal,
    headers: { "x-apple-pi-preview": "1" },
  });
  const stamp = response.headers.get("x-apple-pi-as-of");
  if (response.status !== 200 || !stamp) return;
  return { id, stamp, rows: (await response.json()) as StoredEntry[] };
}
export const stackEdits = (name: string) => reads.stackEdits({ name });
// The score of a span, reduced by the host to `buckets` columns, its marks merged within `pitch` of them.
export const score = ({ from, to }: { from?: number; to?: number }, buckets: number, pitch: number) =>
  reads.score({
    buckets,
    pitch,
    from: from === undefined ? undefined : Math.round(from),
    to: to === undefined ? undefined : Math.round(to),
  });
export type InferenceScope = { from?: number; through?: number; include?: number[] };
export const inferences = (name: string, after = 0, scope: InferenceScope = {}) =>
  reads.inferences({ name, after: after || scope.from !== undefined ? after : undefined, ...scope });
export const commands = (name: string) => reads.commands({ name });
export const commandTail = (
  name: string,
  after: number,
  pending: number[],
): Promise<NativeResults["commandTail"] | CommandRecord[]> =>
  reads.commands({ name, after, pending: pending.length ? pending : undefined });
export const viewChoices = (view: string) => reads.viewChoices({ view });
export const scriptCalls = (name: string, after = 0) => reads.scriptCalls({ name, after: after || undefined });
export type WorkPage = ReturnType<Store["workReturns"]>;
export type WorkResult = NonNullable<ReturnType<Store["workReturn"]>>;
export const catchUpSummary = (at: number, id: number, signal: AbortSignal) =>
  get<ReturnType<Store["catchUpSummary"]>>(`/api/returns/summary?at=${at}&id=${id}`, { signal });
export const workReturns = (before?: number, at = 0, id = 0, unreadOnly = false) =>
  get<WorkPage>(`/api/returns?at=${at}&id=${id}${before ? `&before=${before}` : ""}${unreadOnly ? "&unread=1" : ""}`);
export const readReturns = (receipt: { runId: number; all: boolean } | { trajectory: string; entries: string[] }) =>
  get<{ changed?: boolean }>("/api/returns/read", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(receipt),
  });
export const workReturn = (id: number) => reads.workReturn({ id });
export const timeline = () => reads.timeline();
export const exchange = (value: string, signal: AbortSignal) =>
  get<NativeResults["exchange"]>(apiPath("exchange", { thread: value }), { signal });
export const compare = (before: number, after: number) =>
  get<NativeResults["compare"]>(apiPath("compare", { before, after }));
export const stack = (inference: number) => reads.stack({ inference });
export const viewNamed = (ref: string, from?: string) => reads.viewNamed({ ref, from: from || undefined });
export const entryOwner = (id: string) => reads.entryOwner({ id });
export const mentions = (text: string) => reads.mentions({ text });
export const decisionHistory = (filter: DecisionHistoryFilter, signal?: AbortSignal) =>
  reads.decisionHistory(filter, { signal });
export const decisionAnchors = (name: string, from: number, through: number, signal?: AbortSignal) =>
  reads.decisionAnchors({ name, from, through }, { signal });
export const decisionDetail = (type: DecisionType, id: number, signal?: AbortSignal) =>
  reads.decisionDetail({ type, id }, { signal });
export type TaskMailPage = { rows: TaskMessage[]; more: boolean };
export function taskMailPage(
  task: number,
  query: string,
  limit: number,
  before?: number,
  signal?: AbortSignal,
): Promise<TaskMailPage | TaskMessage[]> {
  return reads.taskMessages({ task, limit, q: query || undefined, before }, { signal });
}
export const taskMessages = (task: number) => reads.taskMessages({ task });
function ruleWrite(next: ReferenceRules, signal?: AbortSignal): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(next),
    signal: signal ?? null,
  };
}
export const saveReferenceRules = (next: ReferenceRules) =>
  get<ReferenceRules>("/api/reference-rules", ruleWrite(next));
export const previewReferenceRules = (next: ReferenceRules, signal?: AbortSignal) =>
  get<ReturnType<typeof import("../reference-rule-store.ts").previewReferenceRules>>(
    "/api/reference-rules/preview",
    ruleWrite(next, signal),
  );
export type TaskWork = ReturnType<Store["workObjects"]>[number];
export type WorkSource = TaskWork["sources"][number];
export const taskWork = (task: number, signal?: AbortSignal) =>
  get<TaskWork[]>(`/api/tasks/${task}/work`, { signal: signal ?? null });
export const relatedWork = (id: string, signal?: AbortSignal) =>
  get<TaskWork[]>(`/api/related-work?id=${enc(id)}`, { signal: signal ?? null });
export const taskLinks = (task: number, count: number) => reads.taskLinks({ task, count });
export const taskPreview = (task: number, path: string) =>
  get<ReturnType<typeof import("../codebase-files.ts").taskPreview>>(`/api/tasks/${task}/file?path=${enc(path)}`);
export const taskFiles = (task: number, path: string, count: number) => reads.taskFiles({ task, path, count });
export const terminalRecord = (id: string) => reads.terminalRecord({ id });
export type LibraryApp = import("../apps/library.ts").LibraryApp;
export type AppChange = import("../apps/library.ts").AppChange;
export const appLibrary = (signal: AbortSignal) => get<LibraryApp[]>("/api/apps/library", { signal });
export const changeApp = (input: AppChange | import("../apps/library.ts").AppSync) =>
  get<LibraryApp[]>("/api/apps/library", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
export const appSettings = (
  { appId, path, revision, task }: WorkerTarget,
  save?: { expected: number; values: AppSettings["values"]; schedule?: AppSettings["schedule"] },
) =>
  get<AppSettings>("/api/apps/settings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ appId, path, revision, task, save }),
  });
export const appWorker = (
  { appId, path, revision, task }: WorkerTarget,
  action: WorkerAction,
  expectedSettings?: number,
) =>
  get<WorkerResult>("/api/apps/worker", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ appId, path, revision, task, action, expectedSettings }),
  });
export type AppEdit = import("../apps/improve.ts").AppEdit;
export const editApp = (view: AppEdit["view"], action: AppEdit["action"]) =>
  get<Awaited<ReturnType<typeof import("../apps/improve.ts").editApp>>>("/api/apps/change", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ view, action }),
  });
export const appTrust = () => get<ReturnType<Store["appTrust"]["list"]>>("/api/apps/trust", { cache: "no-store" });
export const changeTrust = (input: import("../apps/trust.ts").TrustDecision) =>
  get<Awaited<ReturnType<typeof import("../apps/trust.ts").changeTrust>>>("/api/apps/trust", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
export const deletedApps = () => get<ReturnType<typeof import("../apps/trash.ts").deletedApps>>("/api/apps/deleted");
export const deleteApp = ({ path, revision, agent }: Pick<HostState["views"][number], "path" | "revision" | "agent">) =>
  get<ReturnType<typeof import("../apps/trash.ts").deleteApp>>("/api/apps/delete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path, revision, agent }),
  });
export const restoreApp = (undo: string) =>
  get<ReturnType<typeof import("../apps/trash.ts").restoreApp>>("/api/apps/restore", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ undo }),
  });
export const taskViews = (ids: number[], signal: AbortSignal) => reads.taskViews({ ids }, { signal });
export const apps = (task: number, signal?: AbortSignal) => reads.apps({ task }, { signal });
export async function taskCompletions(id: number) {
  const result = await operation("task", { id, action: "results" });
  if (!Array.isArray(result?.completions)) throw new Error("Unavailable task history.");
  return result.completions as NonNullable<TaskSummary["completion"]>[];
}
export const taskSummary = (task: number) => reads.taskSummary({ task });
export type Observation = ReturnType<Store["observations"]>[number];
export const observations = (before?: number) => reads.observations({ before });
export const observation = (id: number) => reads.observation({ id });
export type MessageWork = NonNullable<ReturnType<Store["messageWork"]>>;
export const messageWork = (id: number, signal: AbortSignal) => reads.messageWork({ id }, { signal });
export const message = (id: number) => reads.message({ id });
export const skills = async (root: string) => (await reads.skills({ root })).skills;
export const prompts = (root: string) => get<PromptTemplate[]>(`/api/prompts?root=${enc(root)}`);
export const prompt = (id: string, root: string) => get<PromptContent>(`/api/prompts/${enc(id)}?root=${enc(root)}`);
export const directories = (path: string, signal: AbortSignal, project = false) =>
  get<{ path: string; parent: string | null; directories: string[] }>(
    `/api/directories?path=${enc(path)}${project ? "&project=1" : ""}`,
    { signal },
  );
export const modelSettings = (change?: Omit<ModelSettings, "models">) =>
  get<ModelSettings>(
    "/api/model-settings",
    change
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(change),
        }
      : { cache: "no-store" },
  );
export const providers = () => get<ProviderOption[]>("/api/providers");
export function mcpSettings(change?: McpChange) {
  return get<McpSettings>(
    "/api/mcp-settings",
    change
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(change),
          signal: AbortSignal.timeout(60000),
        }
      : { cache: "no-store", signal: AbortSignal.timeout(15000) },
  );
}

export async function inspectMcp(
  { name, revision }: McpConnection,
  action: "tools" | "resources" | "templates" | "prompts",
  signal: AbortSignal,
) {
  const data = await get<Record<string, Record<string, unknown>[]>>(`/api/mcp/${enc(name)}?revision=${enc(revision)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action }),
    signal,
  });
  return data[action === "templates" ? "resourceTemplates" : action] ?? [];
}

export async function providerLogin(action: LoginAction): Promise<LoginState> {
  const response = await request("/api/provider-login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(action),
    keepalive: action.action === "cancel",
  });
  // A browser callback may have resolved the prompt before the manual answer arrived.
  if (response.status === 409 && action.action === "answer") return providerLogin({ action: "poll", id: action.id });
  if (!response.ok)
    throw new Error((await response.json().catch(() => ({}))).error ?? "Sign-in unavailable. Try again.");
  return response.json();
}
export const models = () => reads.models();
export type PerformanceSnapshot = ReturnType<
  ReturnType<typeof import("../host-performance.ts").hostPerformance>["snapshot"]
>;
export const performanceSnapshot = (signal: AbortSignal) =>
  get<PerformanceSnapshot>("/api/diagnostics/performance", { signal });
export const usageHistory = (period: UsagePeriod, group: UsageGroup, signal: AbortSignal) =>
  reads.usageHistory({ period, group }, { signal });
export const workspaceAttribution = (
  root: string,
  revision: string,
  lines?: { side: "old" | "new"; from: number; to: number },
  signal?: AbortSignal,
) => reads.workspaceAttribution({ root, revision, side: lines?.side, from: lines?.from, to: lines?.to }, { signal });
export const workspaceHistory = (root: string, ref?: string) => reads.workspaceHistory({ root, ref });
export const workspaceChanges = (root: string, source: ChangeSource, revisions?: RevisionPair) =>
  reads.workspaceChanges({ root, source, ...revisions });
export const mutateWorkspaceGit = (root: string, action: GitMutationRequest): Promise<GitMutationResult> =>
  get<GitMutationResult>(`/api/workspace/git/mutate?root=${enc(root)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(action),
  });
export async function captureWorkspaceChange(
  root: string,
  source: ChangeSource,
  file: string,
  revisions?: RevisionPair,
) {
  const response = await request(
    `/api/workspace/changes/patch?${new URLSearchParams({ root, source, file, ...revisions })}`,
    {
      method: "POST",
    },
  );
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `The host answered ${response.status}.`);
  return result as WorkspacePatch;
}

export const codebaseEntries = (root: string, path: string, count = 500, offset = 0) =>
  reads.codebaseEntries({ root, path, count, offset });
export const codebaseSearch = (root: string, query: string, signal?: AbortSignal) =>
  reads.codebaseSearch({ root, q: query }, { signal });
export const codebaseGrep = (root: string, query: string, regex: boolean, signal?: AbortSignal) =>
  reads.codebaseGrep({ root, q: query, regex: regex || undefined }, { signal });
// A remote split can close while its dirty buffer stays in the outer shell.
// In that case the shell pins I/O to the original machine, not the active tab.
function codebaseFilePath(path: string, peer?: string) {
  if (peer === undefined) return path;
  if (networkPeer) throw new Error("Cannot forward through another workspace.");
  return scopedPath(peer, path);
}
export const codebaseFile = (root: string, path: string, signal?: AbortSignal, peer?: string) =>
  peer === undefined
    ? reads.codebaseFile({ root, path }, { signal })
    : get<CodebaseFile>(codebaseFilePath(apiPath("codebaseFile", { root, path }), peer), { signal: signal ?? null });
export async function saveCodebaseFile(
  root: string,
  path: string,
  text: string,
  revision: string,
  identity: string | undefined,
  peer?: string,
): Promise<CodebaseSave> {
  const response = await request(codebaseFilePath(`/api/codebase/file?root=${enc(root)}`, peer), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path, text, revision, identity }),
  });
  const result = await response.json();
  if (response.ok || (response.status === 409 && result.conflict === true)) return result;
  throw new Error(result.error ?? `The host answered ${response.status}.`);
}

export const pathAt = (path: string, root: string) => reads.pathAt({ path, root });

export async function taskFile(path: string): Promise<TaskFile> {
  const response = await reads.file({ path });
  if (!response.ok) return { revision: "", text: `cannot load ${path}: ${(await response.json()).error}`, ok: false };
  return { revision: response.headers.get("x-revision")!, text: await response.text(), ok: true };
}

// An object URL for a task file's bytes, for an <img>; the caller revokes it.
export async function taskFileImage(path: string) {
  const response = await reads.file({ path });
  return response.ok
    ? { url: URL.createObjectURL(await response.blob()), revision: response.headers.get("x-revision")! }
    : null;
}

export async function taskFileUrl(path: string) {
  return (await taskFileImage(path))?.url ?? "";
}

export async function uploadAttachment(name: string, mimeType: string, data: string): Promise<Attachment> {
  const response = await request("/api/attachments", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ name, mimeType, data }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? `The host answered ${response.status}.`);
  return result;
}
export const attachmentMetadata = (id: string) => reads.attachmentMetadata({ id });
export async function attachmentBlob(id: string): Promise<Blob> {
  const response = await reads.attachment({ id });
  if (!response.ok) throw new Error(`Attachment unavailable (${response.status}).`);
  return response.blob();
}

// Tools and controls called as the human.
export async function operation(name: string, params: Record<string, unknown>) {
  const stream = hostStream;
  const before = stream?.received ?? 0;
  const result = await post<Result>(operationPath(name), params);
  if (name === "send" && stream && (result?.status === "accepted" || result?.status === "queued"))
    expectUpdate(stream, before);
  return result;
}

// Distinguish a host error message from an unreadable receipt. Neither guarantees rollback.
function actRefusal(status: number, result: Record<string, unknown> | null) {
  if (
    status >= 400 &&
    status < 500 &&
    typeof result?.error === "string" &&
    result.error.trim() &&
    result.ref === undefined &&
    result.text === undefined
  )
    return { error: result.error };
  return null;
}

// An act a view proposed, committed by the human: the host's result, or its refusal for the act's own line.
export async function commitAct(
  name: string,
  params: Record<string, unknown>,
  proposedBy: string,
): Promise<{ error: string } | { error?: undefined; text: string; ref?: string }> {
  const result = await postReceipt(`${operationPath(name)}?proposed_by=${encodeURIComponent(proposedBy)}`, params);
  // A stale pin is a successful comparison, not a committed proposal.
  if ((name === "task" || name === "record") && result.error === undefined && result.applied === false)
    return { error: result.text };
  return result;
}

export async function postReceipt(
  path: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ error: string } | (Result & { error?: undefined })> {
  const response = await request(path, {
    signal: signal ?? null,
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(params),
  });
  const result = await response.json();
  const refusal = actRefusal(response.status, result);
  if (refusal) return refusal;
  if (
    response.status === 200 &&
    typeof result?.text === "string" &&
    result.error === undefined &&
    (result.ref === undefined || (typeof result.ref === "string" && result.ref.trim()))
  )
    return result;
  throw new Error("Unconfirmed action.");
}

// How many rows a paged read asks for at a time; each "show more" asks for one page more.
export const PAGE = 50;

// The read an agent-made page asks for: the same introspect every agent has. Its refusal goes back to the page, not
// to the human. JSON callers receive the complete rows.
export async function introspect(
  query: string,
  signal?: AbortSignal,
  params: unknown[] = [],
): Promise<{ columns: string[]; rows: unknown[][] } | { error: string }> {
  const response = await request(operationPath("introspect"), {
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
// Address the reviewed agent by UUID when known; keep its name in the shell receipt.
// A lost response must not announce a successful Stop.
async function stopAgent(name: string, id?: string) {
  const result = await operation("agent_control", { action: "stop", names: [id ?? name] }).catch(() => undefined);
  if (result === null) return null; // The host refusal was already shown.
  if (
    Array.isArray(result?.agents) &&
    result.agents.some((agent) => (id ? agent?.id === id : agent?.name === name || agent?.id === name))
  )
    return result;
  showRefusal(`Couldn’t confirm Stop for ${name}. Check its activity before trying again.`);
  return null;
}
export const stopTrajectory = (name: string, id?: string) => stopping(name, stopAgent(name, id));
export function retire(name: string, expected_ids: string[], peer?: string) {
  const params = { action: "retire", names: [name], expected_ids };
  return peer === undefined ? operation("agent_control", params) : peerOperation(peer, "agent_control", params);
}
export async function retireBatch(
  batch: { ids: string[] } & ({ lead: string } | { hours: number; includeIdleStates: boolean }),
  peer?: string,
) {
  const path = "/api/retire-batch";
  try {
    if (peer !== undefined && networkPeer) throw new Error("Cannot forward through another workspace.");
    await post<Result>(peer === undefined ? path : scopedPath(peer, path), batch);
  } catch (error) {
    showRefusal(`Could not confirm retirement. Check Retired before retrying. ${String(error)}`);
  }
}
export type AgentRecord = NonNullable<ReturnType<Store["record"]>>;
export const agentRecord = (key: string) => reads.agentRecord({ name: key });
export const setModel = (name: string, choice: { model: string; effort: string }) =>
  post(`/api/trajectories/${enc(name)}/model`, choice);
export type BudgetChange =
  | { total: number }
  | (({ task: number } | { agent: { id: string; name: string } }) & { budget: Record<string, number> });

function sameTargets(expected: Record<string, number>, actual: unknown) {
  if (!actual || typeof actual !== "object" || Array.isArray(actual)) return false;
  const received = Object.entries(actual);
  return received.length === Object.keys(expected).length && received.every(([key, value]) => value === expected[key]);
}

// An agent name can be reused after retirement. Address the immutable ID,
// then verify both the subject and limits echoed by the budget operation.
async function setTargets(change: Exclude<BudgetChange, { total: number }>) {
  const target = "task" in change ? { task: change.task } : { name: change.agent.id };
  const receipt = await postReceipt(operationPath("budget"), { ...target, budget: change.budget });
  if (receipt.error !== undefined) return receipt;
  const matches = "task" in change ? receipt.task === change.task : receipt.id === change.agent.id;
  if (!matches || !sameTargets(change.budget, receipt.budget)) throw new Error("Unconfirmed targets.");
  return receipt;
}
export async function changeBudget(change: BudgetChange) {
  if (!("total" in change)) return setTargets(change);
  const response = await request("/api/bash/budget", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(change),
  });
  const reading = await response.json();
  const refusal = actRefusal(response.status, reading);
  if (refusal) return refusal;
  if (response.status !== 200 || reading?.total !== change.total || reading.error !== undefined)
    throw new Error("Unconfirmed capacity.");
  return { error: undefined };
}
export const cancelCommand = (id: number, generation: string) =>
  post<{ requested: true }>(`/api/commands/${id}/cancel-generation`, { generation });
export const retry = (trajectory: string, runId: string) =>
  post<Record<string, never>>("/api/retry", { trajectory, runId });
export const rewind = (trajectory: string, entry: string) =>
  post<Record<string, never>>("/api/rewind", { trajectory, entry });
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
export const openTerminal = (view: string, root: string) =>
  post<{ id: string }>(`/api/terminals?root=${enc(root)}`, { view });
export const terminalAction = (id: string, view: string, action: string, body: Record<string, unknown> = {}) =>
  post(`/api/terminals/${enc(id)}/${action}`, { view, ...body });

export function bytes(size: number) {
  return size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

const clockFormat = new Intl.DateTimeFormat([], {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
export function clock(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? date.toString() : clockFormat.format(date);
}

export const saveSupervisorSettings = (expected: SupervisorSettings, settings: SupervisorSettings) =>
  get<SupervisorSettings>("/api/supervisor/settings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ expected, settings }),
  });

export const dismissReview = (id: string) =>
  get("/api/supervisor/dismiss", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });

export const reviewWork = (id?: string) =>
  get(`/api/supervisor${id ? `/${enc(id)}` : ""}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });

export function supervision(signal?: AbortSignal, agent?: string, id?: string, before?: string) {
  const query = new URLSearchParams();
  if (agent) query.set("agent", agent);
  if (id) query.set("id", id);
  if (before) query.set("before", before);
  return get<Supervision>(`/api/supervisor${query.size ? `?${query}` : ""}`, signal ? { signal } : undefined);
}

const restartSupervisor = "Restart the host and reload to use the updated Supervisor history.";
export async function reviewInbox(signal: AbortSignal, q: string, scope: string, before?: string) {
  const { locale, timeZone: zone } = Intl.DateTimeFormat().resolvedOptions();
  const query = new URLSearchParams({ view: "inbox", q, scope, locale, zone });
  if (before) query.set("before", before);
  const inbox = await get<SupervisorInbox>(`/api/supervisor?${query}`, { signal });
  // Older hosts ignore view and return the full-record archive instead.
  if (!Array.isArray(inbox.activity)) throw new Error(restartSupervisor);
  return inbox;
}
export async function reviewDetail(signal: AbortSignal, id: string) {
  const row = await get<SupervisorReview | null>(`/api/supervisor?view=review&id=${enc(id)}`, { signal });
  if (row && row.id !== id) throw new Error(restartSupervisor);
  return row;
}
