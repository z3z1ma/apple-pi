import { switchMachine } from "./machine-switch.tsx";
import { ReferenceWorkspace } from "./reference-inspection.tsx";
import { useMobileShell } from "./mobile-shell.ts";
import { focusDraft, revealReadingComposer } from "./reading-composer.ts";
import { useNetworkDrop } from "./network-drop.ts";
import { OwnerSnapshots, useOwners } from "./owner-snapshots.tsx";
import { useNetworkKeys, mainWorkspace, useArrival } from "./network-keys.ts";
import { useAllNeeds, useNeedRouting } from "./network-needs.ts";
import { ModelSetup, Settings } from "./settings.tsx";
import { localOwner, session } from "./identity.ts";
import { ViewRoot, rootFor } from "./view-root.ts";
import { namesView } from "../apps/validate.ts";
import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import "./tokens.css";
import "./base.css";
import "./component-styles.ts";
import "./palette.css";
import "./evidence.css";
import "./panel.css";
import "./sheet.css";
import "./nucleus/nucleus.css";
import "./frame.css";
import "./desktop-material.css";
import "./startup.css";
import { LAUNCH } from "./drafts.ts";
import { DraftDock } from "./draft-dock.tsx";
import { AnnotationProvider } from "./annotations.tsx";
import { InlineRenderer, ViewRegistry } from "./render-context.ts";
import { registry } from "./views/registry.tsx";
import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { isSideThreadName } from "../core/trajectory-name.ts";
import * as api from "./api.ts";
import type { HostState } from "./api.ts";
import { importLegacyPins, needsOf, openNeeds, useNotifications, useTabSignals } from "./attention.ts";
import { PresentationUndo } from "./presentation-undo.tsx";
import { SnoozeDialog } from "./snooze-dialog.tsx";
import { trackAttention } from "./notification-events.ts";
import { installSoundUnlock, playNotificationSound } from "./notification-sounds.ts";
import { AgentCard } from "./card.tsx";
import { CodebaseComposerFloat } from "./codebase-composer-float.tsx";
import { revealCodebaseComposer } from "./codebase-compose-events.ts";
import { OrbitScope } from "./orbit-room.tsx";
import { OwnerLiveChat } from "./live-chat.tsx";
import { releaseComposer, useComposerAnchor, type ComposerAnchor } from "./composer-anchor.tsx";
import { Composer, type Addressee, type ComposerHandle } from "./composer.tsx";
import { Live, primaryAgents, indexOf } from "./facts.ts";
import { CatchUpSummary, useCatchUpSummary } from "./catch-up-mark.ts";
import { CatchUp, OpenReply, resultId, useResult, NotificationBell } from "./catch-up.tsx";
import { useDesktopDriver } from "./desktop-driver.ts";
import { useQuickPanel } from "./quick-panel.ts";
import { Nucleus } from "./nucleus/index.tsx";

import { GitWorkspace } from "./git-workspace.tsx";
import { AppGallery } from "./places.tsx";
import { InlineView, AgentPlace, openPlace, Workspace, type Act, type Draft, type Proposal } from "./apps.tsx";
import { KeySheet, typing } from "./keys.tsx";
import { Layout, loadLayout } from "./layout.tsx";
import { Palette, useActivityStrip } from "./palette.tsx";
import { NetworkSurface, NetworkFrame, RemoteApp } from "./network-window.tsx";
import { networkPeer } from "./network-scope.ts";
import { nextPaneFrame } from "./pane-effects.ts";
import {
  SharedHost,
  networkFrame,
  networkNew,
  networkSplit,
  paneGeneration,
  activatePane,
  paneSlot,
  pane,
  type PaneFrame,
  type HostSnapshot,
} from "./pane.ts";
import { Panel } from "./panel.tsx";
import { AgentBrowser } from "./agent-browser.tsx";
import { MobileAgentSwitcher } from "./mobile-switcher.tsx";
import { Rail, LiveCommands } from "./rail.tsx";
import { NeedsSheet } from "./sheet.tsx";
import {
  bindNetworkRoutes,
  workspaceHref,
  isAgentId,
  canvasTarget,
  directionDraft,
  codebaseAgent,
  codebaseOnly,
  mainCovered,
  sideCovered,
  revealMain,
  go,
  paths,
  referencePath,
  setParam,
  useRoute,
  type Place,
} from "./route.ts";
import { applyTheme, Glyph, HostBar, LostBanner, Refusal, SignedOut, StopReceipt, type Stopped } from "./shell.tsx";
import { TasksPage, TaskView } from "./tasks.tsx";
import { RemoteThread } from "./remote-thread.tsx";
import { RemoteDirectory } from "./remote-directory.tsx";
import { MachineDialog } from "./remote-start.tsx";
import { BrowserView } from "./browser.tsx";
import { SessionIndex } from "./session-index.tsx";
import { TerminalView } from "./terminal.tsx";
import { Direction } from "./direction.tsx";
import { Ideas } from "./ideas.tsx";
import { DecisionsPage } from "./decision-history.tsx";
import { Supervisor } from "./supervisor.tsx";
import { ObservationDetail } from "./observations.tsx";
import { Score, TimelineView } from "./timeline.tsx";
import { TrajectoryView, type ChosenEntry } from "./trajectory.tsx";
import { provideGit } from "./views/git.tsx";
import { GitNative } from "./views/git-native.tsx";
import AgentPanel from "./views/agent-panel.tsx";
import AttachmentPanel from "./views/attachment-panel.tsx";
import PatchPanel from "./views/patch-panel.tsx";
import GitPanel from "./views/git-panel.tsx";
import TerminalPanel from "./views/terminal-panel.tsx";
import { providePanels } from "./views/app-panel.tsx";
import { provideLibraries } from "./views/drawing.tsx";
import { Contained } from "./views/host.tsx";

const CanvasPane = lazy(async () => ({ default: (await import("./canvas.tsx")).CanvasPane }));
const Codebase = lazy(() => import("./codebase.tsx"));

// Mobile browsers may resize only the visual viewport when their keyboard opens.
// Keep the application shell inside that visible rectangle, not under browser chrome.
const visual = window.visualViewport;
function fitViewport() {
  const root = document.documentElement;
  if (visual && visual.scale === 1) {
    root.style.setProperty("--app-height", `${visual.height}px`);
    root.style.setProperty("--app-top", `${visual.offsetTop}px`);
  } else {
    root.style.removeProperty("--app-height");
    root.style.removeProperty("--app-top");
  }
}
visual?.addEventListener("resize", fitViewport);
visual?.addEventListener("scroll", fitViewport);
window.addEventListener("resize", fitViewport);
fitViewport();

applyTheme();
addEventListener("storage", applyTheme);
provideGit(GitNative);
providePanels({
  agent: AgentPanel,
  attachment: AttachmentPanel,
  patch: PatchPanel,
  git: GitPanel,
  terminal: TerminalPanel,
});
provideLibraries({
  mermaid: () => import("./drawing/mermaid.ts"),
  plot: () => import("./drawing/plot.ts"),
  math: () => import("./drawing/math.ts"),
});

// While the host does not answer, no key reaches the page but Tab and Escape; the banner takes focus instead.
addEventListener(
  "keydown",
  (event) => {
    const shell = pane ? window.parent.document : document;
    const banner = shell.querySelector<HTMLElement>(".downbar");
    if (!banner || event.key === "Tab" || event.key === "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    banner.focus();
  },
  true,
);

// from is where the reference was written: a view's path, or the record that holds it.
async function openReference(place: Place, setRefusal: (message: string) => void, ref: string, from?: string) {
  const generation = paneGeneration();
  const view = namesView(ref) ? await api.viewNamed(ref, from).catch((error: Error) => error) : null;
  if (generation !== paneGeneration()) return;
  if (view instanceof Error && /^view:/i.test(ref)) return setRefusal(view.message);
  if (view && !(view instanceof Error)) {
    if (view.agent !== null) return openPlace(view.agent, view.path);
    return place.view === "trajectory" ? setParam("panel", `view:${view.path}`) : go(paths.task(view.task!, view.path));
  }
  return openNonView(ref, setRefusal);
}

function openNonView(ref: string, setRefusal: (message: string) => void) {
  const destination = referencePath(ref);
  if (destination) return go(destination);
  if (/^(state|task|run):/.test(ref)) return setRefusal(`Cannot open local reference: ${ref}`);
  if (/^(file|message):/.test(ref) || /^entry:.*#image=/.test(ref)) return setParam("panel", ref);
  if (ref.startsWith("agent:")) return go(paths.trajectory(ref.slice("agent:".length)));
  return openEntry(ref, setRefusal);
}

async function openEntry(ref: string, setRefusal: (message: string) => void) {
  const address = ref.slice("entry:".length).replace(/#.*$/, "");
  const generation = paneGeneration();
  const owner = await api.entryOwner(address).catch(() => null);
  if (generation !== paneGeneration()) return;
  if (!owner) return setRefusal(`Cannot open ${ref}: no such entry.`);
  go(
    paths.trajectory(
      owner.retired_at || isSideThreadName(owner.trajectory) ? owner.id : owner.trajectory,
      address.slice(address.lastIndexOf("/") + 1),
    ),
  );
}

function paletteKey(event: KeyboardEvent) {
  return (
    (event.metaKey || event.ctrlKey) &&
    event.key === "k" &&
    !(event.target instanceof HTMLElement && event.target.closest(".xterm"))
  );
}
function stopKey(event: KeyboardEvent) {
  return event.altKey && event.code === "Period" && !mainCovered() && session()?.person.role === "owner";
}
function needsKey(event: KeyboardEvent, waiting: number) {
  return event.key === "n" && !event.metaKey && !event.ctrlKey && !event.altKey && waiting;
}
function focusWriting(input: RefObject<HTMLTextAreaElement | null>) {
  revealMain();
  if (revealCodebaseComposer(true)) return;
  const visible = mainWorkspace();
  const field =
    input.current ??
    (visible?.contentDocument ?? document).querySelector<HTMLTextAreaElement>("form.composer textarea");
  focusDraft(field, { preventScroll: true });
}

// Only the document that owns the draft can reveal it. Keep this synchronous:
// a late mount or a pending route must never take focus from another tab.
function useSplitWriting(composer: RefObject<HTMLTextAreaElement | null>, connected: boolean) {
  // Returning from phone Main can expose the existing editor before its next render.
  // The same slot and exact rendered path are safe; a sibling is not.
  const slot = paneSlot();
  const rendered = location.pathname + location.search;
  useLayoutEffect(() => {
    if (!(pane || networkSplit) || !connected) return;
    const frame = window.frameElement as PaneFrame;
    const matches = (expected: string) =>
      slot === paneSlot() &&
      frame.contentDocument === document &&
      rendered === workspaceHref(expected) &&
      rendered === location.pathname + location.search;
    frame.focusWriting = (expected) => {
      if (!matches(expected)) return false;
      if (mainCovered() || document.querySelector("dialog[open], :popover-open, .downbar")) return false;
      const field = composer.current;
      if (!field?.isConnected || field.matches(":disabled, [readonly], [inert] *")) return false;
      flushSync(() => focusWriting(composer));
      return document.activeElement === field && document.hasFocus();
    };
    return () => {
      delete frame.focusWriting;
    };
  }, [composer, connected, slot, rendered]);
}

function useShortcuts(
  current: string,
  connected: boolean,
  waiting: number,
  composer: RefObject<HTMLTextAreaElement | null>,
  togglePalette: () => void,
) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      if (paletteKey(event)) {
        event.preventDefault();
        togglePalette();
        return;
      }
      // Text fields and the terminal receive every key, so no shortcut can take one from typing.
      if (typing(event.target)) return;
      if (stopKey(event)) {
        event.preventDefault();
        if (current && connected) api.stopTrajectory(current);
      } else if (event.key === "/") {
        event.preventDefault();
        focusWriting(composer);
      } else if (needsKey(event, waiting)) {
        event.preventDefault();
        openNeeds();
      }
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
}

type PlaceViewProps = {
  place: Place;
  state: HostState | undefined;
  needs: ReturnType<typeof needsOf>;
  task: HostState["tasks"][number] | undefined;
  app: string | null;
  current: string;
  retired: { id: string; retired_at: string } | undefined;
  record: api.AgentRecord | null;
  partials: Record<string, AgentSessionEvent | null>;
  entry: string | null;
  panel: string | null;
  onRecipient: (name: string | null) => void;
  setChosen: (chosen: ChosenEntry | null) => void;
  handle: RefObject<ComposerHandle | null>;
};
function parentTitleProps(state: HostState | undefined, task: HostState["tasks"][number]) {
  const parentTitle = state?.tasks.find((t) => t.id === task.parent_id)?.title;
  return parentTitle === undefined ? {} : { parentTitle };
}
function renderTask(state: HostState | undefined, task: PlaceViewProps["task"], id: number, app: string | null) {
  return task ? (
    <TaskView
      key={task.id}
      task={task}
      {...(state === undefined ? {} : { version: state })}
      {...parentTitleProps(state, task)}
      app={app}
    />
  ) : (
    state && <p className="empty">No task {id}.</p>
  );
}
function renderTrajectory({
  current,
  retired,
  record,
  state,
  needs,
  partials,
  entry,
  panel,
  setChosen,
  handle,
}: Omit<PlaceViewProps, "place" | "task" | "app" | "onRecipient">) {
  return (
    <TrajectoryView
      key={retired ? `retired:${retired.id}` : current}
      name={retired ? record!.name : current}
      {...(retired ? { retired } : {})}
      {...(state ? { state } : {})}
      needs={needs}
      partial={partials[current] ?? null}
      highlight={entry}
      panel={panel}
      onChoose={setChosen}
      onWrite={(text) => handle.current?.insert(text)}
      onQuote={(words, reference) => handle.current?.quote(words, reference)}
    />
  );
}
function CanvasView({ place, state }: { place: Extract<Place, { view: "canvas" }>; state: HostState }) {
  const search = location.search;
  const target = useMemo(() => canvasTarget(place.id, new URLSearchParams(search)), [place.id, search]);
  if (!target)
    return (
      <p className="view-error" role="alert">
        Invalid canvas link.{" "}
        <button className="btn" onClick={() => go(paths.canvas())}>
          Browse canvases
        </button>
      </p>
    );
  return (
    <Contained
      fallback={(error) => (
        <p className="view-error" role="alert">
          Canvas: {error.message}
        </p>
      )}
    >
      <Suspense fallback={<p className="empty">Opening canvas…</p>}>
        <CanvasPane {...target} state={state} />
      </Suspense>
    </Contained>
  );
}
function renderSharedPlace(
  place: Place,
  state: HostState,
  needs: PlaceViewProps["needs"],
  partials: PlaceViewProps["partials"],
  onRecipient: PlaceViewProps["onRecipient"],
) {
  if (place.view === "catchUp") return <CatchUp state={state} needs={needs} />;
  if (place.view === "commands") return <LiveCommands state={state} />;
  if (place.view === "terminals" || place.view === "browsers")
    return <SessionIndex key={place.view} kind={place.view} state={state} />;
  if (networkNew())
    return (
      <section className="network-welcome">
        <h1>New agent on {networkPeer}</h1>
        <p>Use the composer below to choose a folder, model and name. Files and commands stay on {networkPeer}.</p>
      </section>
    );
  if (place.view === "nucleus")
    return <Nucleus needs={needs} state={state} partials={partials} {...place} onRecipient={onRecipient} />;
  if (place.view === "canvas") return <CanvasView place={place} state={state} />;
  if (place.view === "changes") return <GitWorkspace key={rootFor(place, state)} state={state} />;
  if (place.view === "codebase")
    return (
      <Contained
        fallback={(error) => (
          <p className="view-error" role="alert">
            Codebase: {error.message}
          </p>
        )}
      >
        <Suspense fallback={<p className="empty">Opening codebase…</p>}>
          <Codebase key={rootFor(place, state)} state={state} />
        </Suspense>
      </Contained>
    );
  return renderWorkspaceRecords(place, state, needs);
}

type OwnerRecord = Extract<Place, { view: "ideas" | "direction" | "supervisor" }>;
function isOwnerRecord(place: Place): place is OwnerRecord {
  return place.view === "ideas" || place.view === "direction" || place.view === "supervisor";
}
function ownerRecord(place: OwnerRecord, state: HostState) {
  if (!localOwner()) return <p className="empty">Only local workspace owners can open this page.</p>;
  if (place.view === "direction") {
    const draft = place.address ? undefined : directionDraft(new URLSearchParams(location.search));
    return <Direction address={place.address} draft={draft} />;
  }
  return place.view === "ideas" ? <Ideas place={place} state={state} /> : <Supervisor state={state} id={place.id} />;
}

function renderWorkspaceRecords(place: Place, state: HostState, needs: PlaceViewProps["needs"]) {
  if (place.view === "network" && place.address) return <RemoteThread key={place.address} address={place.address} />;
  if (place.view === "decisions") return <DecisionsPage state={state} decision={place.decision} />;
  if (isOwnerRecord(place)) return ownerRecord(place, state);
  if (place.view === "timeline") return <TimelineView state={state} />;
  if (place.view === "agents") return <AgentBrowser state={state} needs={needs} />;
  if (place.view === "tasks") return <TasksPage state={state} needs={needs} />;
  if (place.view === "apps") return <AppGallery />;
  if (place.view === "place") return <AgentPlace state={state} agent={place.agent} name={place.name} />;
  return null;
}

function renderPlace({
  place,
  state,
  needs,
  task,
  app,
  current,
  retired,
  record,
  partials,
  entry,
  panel,
  setChosen,
  handle,
  onRecipient,
}: PlaceViewProps) {
  function quoteTerminal(to: string | null, text: string) {
    go(to ? paths.trajectory(to) : paths.tasks);
    nextPaneFrame(() => handle.current?.insert(text));
  }

  if (place.view === "observation") return <ObservationDetail key={place.id} state={state} id={place.id} />;
  if (place.view === "browser") return <BrowserView key={place.id} id={place.id} onClose={() => go(paths.browsers)} />;
  if (place.view === "terminal")
    return <TerminalView key={place.id} id={place.id} onClose={() => go(paths.terminals)} onQuote={quoteTerminal} />;
  if (place.view === "task") return renderTask(state, task, place.id, app);
  if (place.view === "trajectory")
    return renderTrajectory({ current, retired, record, state, needs, partials, entry, panel, setChosen, handle });
  return state ? renderSharedPlace(place, state, needs, partials, onRecipient) : null;
}

function placeOwner(place: Place, state: HostState | undefined, current: string) {
  if (place.view === "place") return state?.trajectories.some((t) => t.name === place.agent) ? place.agent : null;
  if (place.view === "codebase") {
    const selected = state && indexOf(state).byId.get(codebaseAgent());
    return selected && !selected.sideThread ? selected.name : null;
  }
  return current;
}

function addressee(
  place: Place,
  state: HostState | undefined,
  current: string,
  task: PlaceViewProps["task"],
  retired: PlaceViewProps["retired"],
  nucleusId: string | null,
  reply: ReturnType<typeof useResult>,
) {
  if (place.view === "nucleus") return agentAddressee(state, nucleusId);
  if (place.view === "catchUp" && resultId()) return agentAddressee(state, reply?.row?.trajectory_id ?? null);
  return defaultAddressee(place, state, current, task, retired);
}
function defaultAddressee(
  place: Place,
  state: HostState | undefined,
  current: string,
  task: PlaceViewProps["task"],
  retired: PlaceViewProps["retired"],
) {
  // An agent's own view writes to the owner; Codebase can select a collaborating agent.
  const owner = placeOwner(place, state, current);
  const agents = !task && !retired && !owner ? primaryAgents(state) : [];
  const to: Addressee | null = task
    ? { kind: "task", id: task.id, title: task.title }
    : retired
      ? null
      : owner
        ? { kind: "trajectory", name: owner }
        : !["place", "apps", "agents", "codebase"].includes(place.view) && agents.length === 1
          ? { kind: "trajectory", name: agents[0]!.name }
          : null;

  return { owner, to };
}

type StartupIssue = { retry: boolean; detail: string };
function useSession(attempt: number) {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [issue, setIssue] = useState<StartupIssue>();
  useEffect(() => {
    if (signedIn !== undefined) return;
    let active = true;
    void api
      .signIn(() => {
        applyTheme();
        loadLayout();
      })
      .then((result) => {
        if (!active) return;
        if (typeof result === "boolean") setSignedIn(result);
        else if (networkFrame) setSignedIn(false); // RemoteApp has its own reconnect control.
        else setIssue(result);
      });
    return () => {
      active = false;
    };
  }, [attempt, signedIn]);
  return { signedIn, setSignedIn, issue, setIssue };
}

function useHost() {
  const [attempt, setAttempt] = useState(0);
  const { signedIn, setSignedIn, issue, setIssue } = useSession(attempt);
  const [state, setState] = useState<HostState>();
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState("");
  const [partials, setPartials] = useState<Record<string, AgentSessionEvent | null>>({});
  useEffect(installSoundUnlock, []);
  useEffect(() => {
    // A 401 can arrive on the very first stream, before WorkspaceApp mounts.
    api.onSignedOut(() => setSignedIn(false));
    // Never reuse the previous viewer’s component state or pending operations.
    const relaunch = () => {
      if (new URLSearchParams(location.hash.slice(1)).has("code")) location.reload();
    };
    addEventListener("hashchange", relaunch);
    return () => removeEventListener("hashchange", relaunch);
  }, []);

  useEffect(() => {
    if (!signedIn) {
      if (signedIn === false) {
        setState(undefined);
        setConnected(false);
        setLastEvent("");
        setPartials({});
      }
      return;
    }
    const abort = new AbortController();
    const attention = trackAttention(() => {
      if (!networkFrame) void playNotificationSound();
    });
    let imported = false;
    api.watchHost(
      (event) => {
        setLastEvent(new Date().toISOString());
        if (event.type === "state") {
          if (!imported) {
            imported = true;
            void importLegacyPins(event.state).catch(() => {});
          }
          attention(event.state);
          setState(event.state);
        } else if (event.type === "entry") setPartials((p) => ({ ...p, [event.trajectory]: null }));
        else setPartials((p) => ({ ...p, [event.trajectory]: event.event }));
      },
      (live, detail) => {
        if (abort.signal.aborted) return;
        if (!imported && detail) setIssue({ retry: true, detail });
        setConnected(live);
        // The next stream replays active previews, not clears for ones that finished while away.
        if (!live) setPartials({});
      },
      abort.signal,
    );
    return () => abort.abort();
  }, [signedIn, attempt, setIssue]);

  function retry() {
    setIssue(undefined);
    setAttempt((value) => value + 1);
  }
  // Hide the previous snapshot immediately, before the stream effect cleans up.
  const host: HostSnapshot = signedIn
    ? { signedIn, state, connected, lastEvent, partials, setSignedIn }
    : { signedIn, state: undefined, connected: false, lastEvent: "", partials: {}, setSignedIn };
  return { host, issue, retry, attempt };
}

function stateProps(state: HostState | undefined) {
  return state ? { state } : {};
}

function useRetired(current: string, state: HostState | undefined) {
  // A record the address names that no agent in the state holds: a retired agent's, by its id.
  const [record, setRecord] = useState<api.AgentRecord | null>(null);
  const unheld = Boolean(current && state && !state.trajectories.some((t) => t.name === current));
  useEffect(() => {
    setRecord(null);
    if (unheld)
      api.agentRecord(current).then(
        (found) => setRecord(found.retired_at ? found : null),
        () => {},
      );
  }, [current, unheld]);
  const retired =
    record?.id === current && record.retired_at ? { id: record.id, retired_at: record.retired_at } : undefined;
  return { record, retired };
}

type AppRenderProps = {
  connected: boolean;
  workspace: React.ContextType<typeof Workspace>;
  lost: boolean;
  state: HostState | undefined;
  lastEvent: string;
  needs: PlaceViewProps["needs"];
  bell: React.ReactNode;
  waiting: number;
  setPalette: (open: boolean) => void;
  stopped: Stopped | null;
  current: string;
  entry: string | null;
  place: Place;
  panel: string | null;
  view: React.ReactNode;
  refusal: React.ReactNode;
  anchor: ComposerAnchor | null;
  to: Addressee | null;
  task: PlaceViewProps["task"];
  owner: string | null;
  composer: RefObject<HTMLTextAreaElement | null>;
  handle: RefObject<ComposerHandle | null>;
  setActs: (acts: Act[]) => void;
  chosen: ChosenEntry | null;
  palette: boolean;
  split: boolean;
  generation: number;
};
function ActivityStrip(props: { state: HostState; focus: string | null; entry: string | null }) {
  return useActivityStrip() ? <Score {...props} /> : null;
}
function renderStatus(
  stopped: Stopped | null,
  state: HostState | undefined,
  current: string,
  entry: string | null,
  place: Place,
) {
  return (
    <>
      {" "}
      {stopped && <StopReceipt stopped={stopped} />}
      {state && place.view !== "timeline" && <ActivityStrip state={state} focus={current || null} entry={entry} />}
    </>
  );
}
const hasComposer = (place: Place) =>
  ![
    "canvas",
    "decisions",
    "supervisor",
    "terminal",
    "browser",
    "terminals",
    "browsers",
    "commands",
    "network",
  ].includes(place.view);

function codebaseDraftAgent(owner: string | null) {
  const selected = codebaseAgent();
  return owner || selected === "new" ? selected : "";
}

function draftContext(place: Place, task: AppRenderProps["task"], owner: string | null, state: HostState | undefined) {
  if (networkNew()) return "network:new";
  if (task) return `task:${task.id}`;
  if (place.view === "nucleus" && !owner) return "nucleus:unaddressed";
  if (place.view === "codebase" || place.view === "changes") {
    const query = new URLSearchParams({ root: rootFor(place, state) });
    if (place.view === "codebase") query.set("agent", codebaseDraftAgent(owner));
    return `${place.view}:${query}`;
  }
  return owner ? `agent:${owner}` : "floor";
}

function advanceInCodebase(state: HostState, name: string, input: RefObject<HTMLTextAreaElement | null>) {
  const agent = primaryAgents(state).find((item) => item.name === name);
  if (!agent) return;
  setParam("agent", agent.id);
  nextPaneFrame(() => input.current?.focus({ preventScroll: true }));
}

function liveConversation(place: Place, owner: string | null, state: HostState | undefined) {
  if (!state?.network || (place.view !== "trajectory" && place.view !== "nucleus")) return null;
  return <OwnerLiveChat name={owner} orbit={place.view === "nucleus"} />;
}
// Only delivery and draft ownership follow the anchor. The page, shared chat,
// project browser and agent controls still belong to the place being read.
function composerTarget({ place, task, owner, state, anchor, to }: AppRenderProps) {
  if (
    !anchor &&
    !networkNew() &&
    place.view !== "codebase" &&
    new URLSearchParams(location.search).get("compose") === "new"
  )
    return { to: null, context: LAUNCH, anchor, away: false, unavailable: null };
  if (!anchor) return { to, context: draftContext(place, task, owner, state), anchor, away: false, unavailable: null };
  return {
    anchor,
    context: anchor.context,
    to: { kind: "trajectory" as const, name: anchor.name },
    away: place.view !== "trajectory" || place.name !== anchor.name,
    unavailable: state?.trajectories.some((t) => t.id === anchor.id && t.name === anchor.name) ? null : anchor.name,
  };
}
// Switching results shows the quick reply, even if the last reader had
// opened the workspace composer. Keep that composer mounted for draft actions.
function dockPlace(place: Place) {
  return place.view === "catchUp" ? `catchUp:${resultId()}` : place.view;
}
// A narrow Codebase keeps its floating composer available above the side view.
const hideMain = (place: Place) => place.view !== "codebase" && mainCovered();
function renderMain({
  state,
  view,
  place,
  target,
  owner,
  composer,
  handle,
  connected,
  setActs,
}: Pick<AppRenderProps, "state" | "view" | "place" | "owner" | "composer" | "handle" | "connected" | "setActs"> & {
  target: ReturnType<typeof composerTarget>;
}) {
  const composeDock = (
    <>
      {liveConversation(place, owner, state)}
      {hasComposer(place) &&
        state &&
        (target.unavailable ? (
          <p role="alert">
            {target.unavailable} is no longer available.{" "}
            <button className="btn" onClick={releaseComposer}>
              Unanchor composer
            </button>
          </p>
        ) : (
          <Composer
            state={state}
            to={target.to}
            context={target.context}
            anchor={target.anchor}
            away={target.away}
            input={composer}
            handle={handle}
            live={connected}
            onActs={setActs}
            codebase={place.view === "codebase"}
            {...(place.view === "codebase"
              ? { onAdvance: (name: string) => advanceInCodebase(state, name, composer) }
              : {})}
          />
        ))}
    </>
  );
  const codebase = place.view === "codebase";
  return (
    <main className="main" inert={hideMain(place)} id="main" tabIndex={-1} data-place={place.view}>
      <div className="view">
        <NetworkSurface place={place}>{view}</NetworkSurface>
      </div>
      {codebase ? (
        <CodebaseComposerFloat unavailable={target.unavailable}>{composeDock}</CodebaseComposerFloat>
      ) : (
        <DraftDock place={dockPlace(place)} ready={!!state}>
          {composeDock}
        </DraftDock>
      )}
    </main>
  );
}
function renderHeader({
  bell,
  state,
  connected,
  lastEvent,
  waiting,
  setPalette,
  stopped,
  current,
  entry,
  place,
}: AppRenderProps) {
  if (pane || compact(place)) return null;
  return (
    <>
      <HostBar
        bell={bell}
        {...stateProps(state)}
        connected={connected}
        lastEvent={lastEvent}
        waiting={waiting}
        onPalette={() => setPalette(true)}
      />
      {state && !state.model && <ModelSetup />}
      {renderStatus(stopped, state, current, entry, place)}
    </>
  );
}
const compact = (place: Place) => networkFrame && (place.view === "trajectory" || networkNew());
const noChrome = (place: Place) => pane || compact(place);
function bodyFor(place: Place, panel: string | null) {
  if (!compact(place)) return bodyClass(panel);
  return panel ? "body with-panel network-compact" : "body embedded";
}
const notificationsEnabled = (state: HostState | undefined) => !networkFrame && !pane && Boolean(state);
const bodyClass = (panel: string | null) => (pane ? "body embedded" : panel ? "body with-panel" : "body");
const codeOnly = (place: Place) => (place.view === "codebase" && codebaseOnly()) || undefined;
function connectionBanner(state: HostState | undefined, lastEvent: string, lost: boolean) {
  return !pane && state && <LostBanner state={state} lastEvent={lastEvent} lost={lost} />;
}
// Compact owned records omit HostBar but still have Settings in the machine bar.
function workspaceSettings(state: HostState | undefined) {
  if (pane || !state) return null;
  return <Settings references={state.referenceRules} model={state.model} modelRevision={state.modelRevision} />;
}
function mobileSwitcher({ state, needs, place }: AppRenderProps) {
  return !pane && !networkFrame && state && <MobileAgentSwitcher state={state} needs={needs} place={place} />;
}
function renderApp(props: AppRenderProps) {
  const target = composerTarget(props);
  const {
    connected,
    workspace,
    lost,
    state,
    lastEvent,
    needs,
    setPalette,
    place,
    panel,
    view,
    refusal,
    owner,
    composer,
    handle,
    setActs,
    chosen,
    palette,
    split,
  } = props;
  return (
    <Live.Provider value={connected}>
      <InlineRenderer.Provider value={InlineView}>
        <ViewRegistry.Provider value={registry}>
          <ReferenceWorkspace value={workspace}>
            <AnnotationProvider
              context={target.context}
              live={connected && Boolean(state) && hasComposer(place)}
              onSave={(text, ref) => {
                const accepted = handle.current?.annotate(text, ref);
                if (accepted) revealCodebaseComposer(true);
                return accepted;
              }}
            >
              <div className={`app${lost ? " lost" : ""}`}>
                <a
                  className="skip btn"
                  href="#main"
                  onClick={(e) => (e.preventDefault(), revealMain(), document.getElementById("main")?.focus())}
                >
                  Skip to the main view
                </a>
                {renderHeader(props)}
                {mobileSwitcher(props)}
                {workspaceSettings(state)}
                {connectionBanner(state, lastEvent, lost)}
                {refusal}
                <div
                  className={bodyFor(place, panel)}
                  data-place={place.view}
                  data-code-only={codeOnly(place)}
                  data-main-only={(place.view !== "codebase" && sideCovered()) || undefined}
                >
                  {!noChrome(place) && <Rail {...stateProps(state)} place={place} needs={needs} />}
                  {renderMain({
                    state,
                    view,
                    place,
                    target,
                    owner,
                    composer,
                    handle,
                    connected,
                    setActs,
                  })}
                  {panel && (
                    <Panel
                      panel={panel}
                      place={place}
                      {...stateProps(state)}
                      onQuoteTerminal={(to, text) => {
                        go(to ? paths.trajectory(to) : paths.tasks);
                        nextPaneFrame(() => handle.current?.insert(text));
                      }}
                    />
                  )}
                  {!pane && <Layout panel={Boolean(panel)} noRail={compact(place)} />}
                  <Fragment key={props.generation}>
                    {state && <NeedsSheet state={state} needs={needs} />}
                    <Palette
                      {...stateProps(state)}
                      place={place}
                      chosen={chosen}
                      open={palette}
                      split={split}
                      onClose={() => setPalette(false)}
                      waiting={props.waiting}
                      needs={needs}
                    />
                    <KeySheet />
                    <PresentationUndo />
                    <SnoozeDialog state={state} needs={needs} />
                    <AgentCard {...stateProps(state)} needs={needs} />
                  </Fragment>
                </div>
              </div>
            </AnnotationProvider>
          </ReferenceWorkspace>
        </ViewRegistry.Provider>
      </InlineRenderer.Provider>
    </Live.Provider>
  );
}

function resolvePlace(address: Place, state: HostState | undefined): Place {
  if (address.view !== "trajectory" && address.view !== "nucleus") return address;
  const byId = state && address.name && indexOf(state).byId.get(address.name);
  return byId ? { ...address, name: byId.name } : address;
}
function App({ host }: { host: HostSnapshot }) {
  const summary = useCatchUpSummary(host.signedIn && host.connected ? host.state : undefined);
  return (
    <SharedHost.Provider value={host}>
      <RemoteDirectory enabled={Boolean(host.signedIn && host.state?.network && host.connected)}>
        <OwnerSnapshots>
          <CatchUpSummary.Provider value={summary}>
            <WorkspaceApp host={host} />
          </CatchUpSummary.Provider>
        </OwnerSnapshots>
      </RemoteDirectory>
    </SharedHost.Provider>
  );
}
function missingAgent(state: HostState | undefined, address: Place, retired: PlaceViewProps["retired"]) {
  return (
    networkPeer &&
    state &&
    address.view === "trajectory" &&
    !retired &&
    !state.trajectories.some((t) => t.id === address.name || (!isAgentId(address.name) && t.name === address.name))
  );
}
function useRemoteStatus(state: HostState | undefined, current: string, connected: boolean) {
  const agent = networkPeer ? state?.trajectories.find((t) => t.name === current) : undefined;
  useNetworkDrop(agent, connected);
  useArrival(agent && `${networkPeer}/${agent.id}`);
  return [...useOwners()].flatMap(([id, snapshot]) => (snapshot.live ? [id] : []));
}
// Nucleus can focus an agent within a group. Bind that selection to an immutable
// identity, never to the single-agent fallback or a reused display name.
function useNucleusRecipient(stateRef: RefObject<HostState | undefined>) {
  const [id, setId] = useState<string | null>(null);
  const onRecipient = useCallback(
    (name: string | null) => {
      setId(stateRef.current?.trajectories.find((t) => t.name === name)?.id ?? null);
    },
    [stateRef],
  );
  return { id, onRecipient };
}
function agentAddressee(state: HostState | undefined, id: string | null) {
  const owner = state && id ? (indexOf(state).byId.get(id)?.name ?? null) : null;
  const to: Addressee | null = owner ? { kind: "trajectory", name: owner } : null;
  return { owner, to };
}
function composerRoot(place: Place, owner: string | null, state: HostState | undefined) {
  // Resolve files in the selected agent's project, just as in their record.
  return rootFor(
    (place.view === "nucleus" || place.view === "catchUp") && owner ? { view: "trajectory", name: owner } : place,
    state,
  );
}
function useOpenReply(place: Place, host: HostSnapshot) {
  return useResult(host.signedIn && host.state && place.view === "catchUp" ? resultId() : 0);
}
function placeTask(place: Place, state: HostState | undefined) {
  return place.view === "task" ? state?.tasks.find((t) => t.id === place.id) : undefined;
}
function WorkspaceApp({ host }: { host: HostSnapshot }) {
  const { signedIn, state, connected, lastEvent, partials, setSignedIn } = host;
  useLayoutEffect(() => {
    if (!networkPeer || networkFrame || pane || !state) return;
    return bindNetworkRoutes(state);
  }, [state]);
  const [refusal, setRefusal] = useState<{ message: string; slot: Element | null; budget: string | undefined } | null>(
    null,
  );
  const [chosen, setChosen] = useState<ChosenEntry | null>(null);
  const [palette, setPalette] = useState<"main" | "split" | null>(null);
  useEffect(() => {
    const choose = () => setPalette("split");
    const fromApp = () => setPalette("main");
    addEventListener("app-palette", fromApp);
    addEventListener("split-palette", choose);
    return () => {
      removeEventListener("split-palette", choose);
      removeEventListener("app-palette", fromApp);
    };
  }, []);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  // Reset only shell overlays. Keep the page and composer mounted so changing
  // tabs cannot discard unfinished forms, uploads or an anchored draft.
  const [generation, activate] = useState(paneGeneration);
  useLayoutEffect(() => {
    function reset() {
      activate(paneGeneration());
      setPalette(null);
      setChosen(null);
      setRefusal(null);
      setStopped(null);
    }
    addEventListener("paneactivate", reset);
    return () => removeEventListener("paneactivate", reset);
  }, []);
  const [acts, setActs] = useState<Act[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const nucleus = useNucleusRecipient(stateRef);
  const anchor = useComposerAnchor();
  const composer = useRef<HTMLTextAreaElement>(null);
  const handle = useRef<ComposerHandle>(null);
  const { place: address, panel, entry, app } = useRoute();
  // A record link can stay immutable, while the existing live record uses its current name.
  const place = resolvePlace(address, state);
  useLayoutEffect(() => {
    if (location.pathname !== "/floor") return;
    const q = new URLSearchParams(location.search),
      team = q.get("team");
    const dest = team ? paths.nucleus(team) : q.get("density") === "runs" ? paths.timeline() : paths.home;
    q.delete("density");
    q.delete("team");
    go(dest + (q.size ? `?${q}` : ""), true);
  }, [address]);
  const current = place.view === "trajectory" ? place.name : "";
  const reply = useOpenReply(place, host);
  const { record, retired } = useRetired(current, state);
  api.onRefusal((message, form) => {
    const slot = form ? form.querySelector(".refusals") : document.querySelector("dialog:modal .refusals");
    const budget = form?.dataset.budget;
    if (message) setRefusal({ message, slot, budget });
    else if (budget) setRefusal((old) => (old?.budget === budget ? null : old));
  });
  api.onSignedOut(() => setSignedIn(false));

  // At narrow widths the rail is a drawer, and going anywhere closes it.
  useEffect(() => {
    const drawer = document.getElementById("drawer");
    if (drawer?.matches(":popover-open")) drawer.hidePopover();
  }, [location.pathname, location.search]);

  useEffect(() => setStopped(null), [location.pathname, location.search]);

  // What a Stop ends, read from the state before it, printed once the host took it.
  useEffect(() => {
    function onStop(event: Event) {
      const { name, request } = (event as CustomEvent<{ name: string | null; request: Promise<unknown> }>).detail;
      const before = stateRef.current;
      if (!before) return;
      const agents = name ? [name] : before.trajectories.filter((t) => t.state === "running").map((t) => t.name);
      const commands = before.commands.filter((c) => name === null || c.trajectory === name).length;
      const generation = paneGeneration();
      request.then((done) => {
        if (done && generation === paneGeneration()) setStopped({ agents, commands, at: new Date().toISOString() });
      });
    }
    addEventListener("stop", onStop);
    return () => removeEventListener("stop", onStop);
  }, []);

  const lost = Boolean(state) && !connected;
  const task = placeTask(place, state);

  const openRef = (ref: string, from?: string) => openReference(place, api.showRefusal, ref, from);
  function writeTo(task: number) {
    releaseComposer();
    if (place.view !== "task" || place.id !== task) go(paths.task(task));
    else revealMain();
    nextPaneFrame(() => handle.current?.toParticipants(task));
  }
  const workspace = {
    open: openRef,
    annotate: (text: string, refs: string[]) => handle.current?.annotate(text, refs) ?? false,
    pick: (ref: string) => {
      if (!handle.current?.pick(ref)) return false;
      revealReadingComposer(composer.current);
      revealCodebaseComposer();
      return true;
    },
    // A panel may outlive a change of anchor or split. Never redirect a pending attachment.
    captureAttachment() {
      const key = handle.current?.attachment.key;
      if (!key) return undefined;
      return async (file: File) => {
        const target = handle.current?.attachment;
        if (target?.key !== key) throw new Error("The composer changed. Reopen the attachment from the app.");
        await target.add(file);
        if (handle.current?.attachment.key !== key) return;
        revealReadingComposer(composer.current);
        revealCodebaseComposer();
      };
    },
    focusComposer: () => focusWriting(composer),
    draft: (draft: Draft) => {
      handle.current?.draft(draft);
      revealReadingComposer(composer.current);
      revealCodebaseComposer();
    },
    propose: (act: Proposal) => {
      const id = handle.current?.propose(act);
      if (id) {
        revealReadingComposer(composer.current);
        revealCodebaseComposer();
      }
      return id;
    },
    withdraw: (id: string) => handle.current?.withdraw(id),
    acts,
    writeTo,
    ...(state ? { state } : {}),
    partials,
  };

  const needs = useMemo(() => (state ? needsOf(state) : []), [state]);
  const allNeeds = useAllNeeds(needs);
  useNeedRouting(allNeeds, needs);
  useDesktopDriver(connected && Boolean(state));
  useQuickPanel(connected && Boolean(state));
  useNetworkKeys();
  useTabSignals(allNeeds.length);
  useNotifications(allNeeds, notificationsEnabled(state), useRemoteStatus(state, current, connected));

  useSplitWriting(composer, connected);
  useShortcuts(current, connected, allNeeds.length, composer, () => setPalette((open) => (open ? null : "main")));

  if (signedIn === false) return <SignedOut />;
  if (missingAgent(state, address, retired))
    return (
      <p className="empty">
        This agent is not in the current roster on {networkPeer}.{" "}
        <button className="link" onClick={() => go(paths.home, true)}>
          Open workspace
        </button>
      </p>
    );

  const { owner, to } = addressee(place, state, current, task, retired, nucleus.id, reply);
  const view = renderPlace({
    place,
    state,
    needs,
    task,
    app,
    current,
    retired,
    record,
    partials,
    entry,
    panel,
    setChosen,
    handle,
    onRecipient: nucleus.onRecipient,
  });

  const shell = (
    <ViewRoot.Provider value={composerRoot(place, owner, state)}>
      {renderApp({
        connected,
        workspace,
        lost,
        state,
        lastEvent,
        needs,
        waiting: allNeeds.length,
        bell: state && <NotificationBell state={state} needs={allNeeds} />,
        setPalette: (open) => setPalette(open ? "main" : null),
        generation,
        split: palette === "split",
        stopped,
        current,
        entry,
        place,
        panel,
        view,
        refusal: refusal && <Refusal {...refusal} onDismiss={() => setRefusal(null)} />,
        anchor,
        to,
        task,
        owner,
        composer,
        handle,
        setActs,
        chosen,
        palette: palette !== null,
      })}
    </ViewRoot.Provider>
  );
  return (
    <>
      <MachineDialog key={generation} state={state} />
      <OpenReply.Provider value={reply}>
        <OrbitScope>{shell}</OrbitScope>
      </OpenReply.Provider>
    </>
  );
}

function startupHint(signedIn: boolean, issue: StartupIssue | undefined) {
  if (signedIn)
    return issue ? "Signed in. Retrying automatically…" : "Signed in. Waiting for the first update from the host…";
  if (!issue) return null;
  return issue.retry ? "Your session is saved in this tab." : "Press Enter in the host’s terminal for a new link.";
}

function ReturnToLocal() {
  if (!networkPeer || networkFrame) return null;
  return (
    <button className="btn" onClick={() => switchMachine(null)}>
      Switch to Local
    </button>
  );
}

function Startup({
  signedIn,
  issue,
  retry,
}: {
  signedIn: boolean;
  issue: StartupIssue | undefined;
  retry: () => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!signedIn || issue) return;
    const timer = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(timer);
  }, [signedIn, issue]);
  const hint = startupHint(signedIn, issue);
  const title = signedIn
    ? "Waiting for the workspace"
    : issue
      ? "Couldn’t open the session"
      : "Connecting to Apple Pi…";
  return (
    <main className="startup">
      <Glyph />
      <div role="status">
        <h1>
          {title}
          {networkPeer && ` · ${networkPeer}`}
        </h1>
        {issue && <p>{issue.detail}</p>}
        {hint && <p>{hint}</p>}
      </div>
      <ReturnToLocal />
      {(issue?.retry || slow) && (
        <button className="btn primary" onClick={retry}>
          Retry
        </button>
      )}
    </main>
  );
}

function Shell() {
  const { host, issue, retry, attempt } = useHost();
  useMobileShell(host.signedIn, !!host.state, issue?.retry);
  // Mount preference consumers only after a desktop launch has restored storage.
  if (host.signedIn === undefined || (host.signedIn && !host.state && !networkFrame))
    return <Startup key={attempt} signedIn={!!host.signedIn} issue={issue} retry={retry} />;
  const app = <App host={host} />;
  return networkFrame ? <RemoteApp host={host}>{app}</RemoteApp> : app;
}

const root = createRoot(document.getElementById("root")!);
function PaneReady({ generation }: { generation: number }) {
  useLayoutEffect(() => {
    pane?.ready(generation);
  }, [generation]);
  return null;
}
const embedded = pane;
if (embedded) {
  embedded.receive = api.publishHostEvent;
  embedded.update = () => {
    const { visit } = embedded;
    const switched = paneGeneration() !== visit.generation;
    if (switched || location.pathname + location.search !== workspaceHref(embedded.path)) {
      history.replaceState(null, "", workspaceHref(embedded.path));
      activatePane(visit);
      dispatchEvent(new Event("route"));
    }
    root.render(
      <>
        <App host={embedded.host} />
        <PaneReady generation={visit.generation} />
      </>,
    );
  };
  embedded.update();
  addEventListener("pagehide", (event) => {
    if (!event.persisted) root.unmount();
  });
} else if (networkFrame)
  root.render(
    <NetworkFrame>
      <Shell />
    </NetworkFrame>,
  );
else root.render(<Shell />);
