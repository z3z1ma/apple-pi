import { namesView } from "../instruments/validate.ts";
import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import "./tokens.css";
import "./base.css";
// Preserve the cascade independently of the component import graph.
import "./marks.css";
import "./composer.css";
import "./places.css";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";
import "./rail.css";
import "./floor.css";
import "./record.css";
import "./views/drawing.css";
import "./words.css";
import "./views/layout.css";
import "./views/inputs.css";
import "./views/charts.css";
import "./views/parts.css";
import "./views/data.css";
import "./tasks.css";
import "./timeline.css";
import "./views/views.css";
import "./instruments.css";
import "./shell.css";
import "./palette.css";
import "./evidence.css";
import "./panel.css";
import "./sheet.css";
import { InlineRenderer, ViewRegistry } from "./render-context.ts";
import { registry } from "./views/registry.tsx";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import type { HostState, HumanRequest, OpenChoice } from "./api.ts";
import { needsOf, openNeeds, useNotifications, useTabSignals } from "./attention.ts";
import { AgentCard } from "./card.tsx";
import { Composer, type Addressee, type ComposerHandle } from "./composer.tsx";
import { Live } from "./facts.ts";
import { Floor } from "./floor.tsx";
import { InlineView, AgentPlace, openPlace, Workspace, type Act, type Draft, type Proposal } from "./instruments.tsx";
import { KeySheet, typing } from "./keys.tsx";
import { Layout } from "./layout.tsx";
import { Palette } from "./palette.tsx";
import { Panel } from "./panel.tsx";
import { Rail } from "./rail.tsx";
import { NeedsSheet } from "./sheet.tsx";
import { go, paths, setParam, useRoute } from "./route.ts";
import { applyTheme, HostBar, LostBanner, Refusal, SignedOut, StopReceipt, type Stopped } from "./shell.tsx";
import { TasksPage, TaskView } from "./tasks.tsx";
import { TerminalView } from "./terminal.tsx";
import { Observations } from "./observations.tsx";
import { Score, TimelineView } from "./timeline.tsx";
import { TrajectoryView, type ChosenEntry } from "./trajectory.tsx";
import { provideLibraries } from "./views/drawing.tsx";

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
provideLibraries({
  mermaid: () => import("./drawing/mermaid.ts"),
  plot: () => import("./drawing/plot.ts"),
  math: () => import("./drawing/math.ts"),
});

// While the host does not answer, no key reaches the page but Tab and Escape; the banner takes focus instead.
addEventListener(
  "keydown",
  (event) => {
    const banner = document.querySelector<HTMLElement>(".downbar");
    if (!banner || event.key === "Tab" || event.key === "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    banner.focus();
  },
  true,
);

function App() {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [state, setState] = useState<HostState>();
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState("");
  const [partials, setPartials] = useState<Record<string, AgentSessionEvent | null>>({});
  const [choices, setChoices] = useState<OpenChoice[]>([]);
  const [answering, setAnswering] = useState<HumanRequest | null>(null);
  const [refusal, setRefusal] = useState("");
  const [chosen, setChosen] = useState<ChosenEntry | null>(null);
  const [palette, setPalette] = useState(false);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const [acts, setActs] = useState<Act[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const composer = useRef<HTMLTextAreaElement>(null);
  const handle = useRef<ComposerHandle>(null);
  const { place, panel, entry, instrument } = useRoute();
  const current = place.view === "trajectory" ? place.name : "";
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
  const liveRef = useRef(false);
  api.onRefusal(setRefusal);
  api.onSignedOut(() => setSignedIn(false));

  useEffect(() => {
    const signIn = () => void api.signIn().then(setSignedIn);
    signIn();
    addEventListener("hashchange", signIn);
    return () => removeEventListener("hashchange", signIn);
  }, []);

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
      request.then((done) => done && setStopped({ agents, commands, at: new Date().toISOString() }));
    }
    addEventListener("stop", onStop);
    return () => removeEventListener("stop", onStop);
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    const abort = new AbortController();
    api.watchHost(
      (event) => {
        setLastEvent(new Date().toISOString());
        if (event.type === "state") setState(event.state);
        else if (event.type === "entry") setPartials((p) => ({ ...p, [event.trajectory]: null }));
        else setPartials((p) => ({ ...p, [event.trajectory]: event.event }));
      },
      (live) => {
        liveRef.current = live;
        setConnected(live);
      },
      abort.signal,
    );
    return () => abort.abort();
  }, [signedIn]);

  useEffect(() => {
    if (state && connected) api.openChoices().then(setChoices, () => {});
  }, [state, connected]);

  const lost = Boolean(state) && !connected;
  const task = place.view === "task" ? state?.tasks.find((t) => t.id === place.id) : undefined;
  const open = answering && state?.requests.some((r) => r.id === answering.id) ? answering : null;

  function answer(request: HumanRequest, here = false) {
    setAnswering(request);
    if (!here && request.sender) go(paths.trajectory(request.sender));
    else if (!here && request.task_id !== null) go(paths.task(request.task_id));
    requestAnimationFrame(() => composer.current?.focus());
  }

  // from is where the reference was written: a view's path, or the record that holds it.
  async function openRef(ref: string, from?: string) {
    const view = namesView(ref) ? await api.viewNamed(ref, from).catch((error: Error) => error) : null;
    if (view instanceof Error && /^view:/i.test(ref)) return setRefusal(view.message);
    if (view && !(view instanceof Error)) {
      if (view.agent !== null) return openPlace(view.agent, view.path);
      return place.view === "trajectory"
        ? setParam("panel", `view:${view.path}`)
        : go(paths.task(view.task!, view.path));
    }
    if (/^observation:\d+$/.test(ref)) return go(paths.observations(Number(ref.slice(12))));
    if (/^(file|message):/.test(ref)) return setParam("panel", ref);
    if (ref.startsWith("task:")) return go(paths.task(Number(ref.slice("task:".length))));
    if (ref.startsWith("agent:")) return go(paths.trajectory(ref.slice("agent:".length)));
    const address = ref.slice("entry:".length).replace(/#.*$/, "");
    const owner = await api.entryOwner(address).catch(() => null);
    if (!owner) return setRefusal(`Cannot open ${ref}: no such entry.`);
    go(paths.trajectory(owner.retired_at ? owner.id : owner.trajectory, address.slice(address.lastIndexOf("/") + 1)));
  }
  function writeTo(task: number) {
    if (place.view !== "task" || place.id !== task) go(paths.task(task));
    requestAnimationFrame(() => handle.current?.toParticipants(task));
  }
  const workspace = {
    open: openRef,
    pick: (ref: string) => handle.current?.pick(ref),
    draft: (draft: Draft) => handle.current?.draft(draft),
    propose: (act: Proposal) => handle.current?.propose(act),
    withdraw: (id: string) => handle.current?.withdraw(id),
    acts,
    writeTo,
    state,
    partials,
  };

  const needs = state ? needsOf(state, choices) : [];
  useTabSignals(needs.length);
  useNotifications(needs, Boolean(state));

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key === "k" &&
        !(event.target instanceof HTMLElement && event.target.closest(".xterm"))
      ) {
        event.preventDefault();
        setPalette((open) => !open);
        return;
      }
      // Text fields and the terminal receive every key, so no shortcut can take one from typing.
      if (typing(event.target)) return;
      if (event.altKey && event.code === "Period") {
        event.preventDefault();
        if (current && connected) api.stopTrajectory(current);
      } else if (event.key === "/") {
        event.preventDefault();
        composer.current?.focus();
      } else if (event.key === "n" && !event.metaKey && !event.ctrlKey && !event.altKey && needs.length) {
        event.preventDefault();
        openNeeds();
      }
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  if (signedIn === false) return <SignedOut />;

  // An agent's own view is its owner's place: the composer there writes to the owner; the shared home has none.
  const owner =
    place.view === "place" ? (state?.trajectories.some((t) => t.name === place.agent) ? place.agent : null) : current;
  const to: Addressee | null = task
    ? { kind: "task", id: task.id, title: task.title }
    : retired
      ? null
      : owner
        ? { kind: "trajectory", name: owner }
        : place.view !== "place" && state?.trajectories.length === 1
          ? { kind: "trajectory", name: state.trajectories[0].name }
          : null;

  let view = null;
  function quoteTerminal(to: string | null, text: string) {
    go(to ? paths.trajectory(to) : paths.floor);
    requestAnimationFrame(() => handle.current?.insert(text));
  }

  if (place.view === "timeline") view = state && <TimelineView state={state} />;
  else if (place.view === "observations") view = <Observations key={place.id ?? "all"} id={place.id} />;
  else if (place.view === "tasks") view = state && <TasksPage state={state} needs={needs} />;
  else if (place.view === "terminal")
    view = <TerminalView key={place.id} id={place.id} onClose={() => go(paths.floor)} onQuote={quoteTerminal} />;
  else if (place.view === "place") view = state && <AgentPlace state={state} agent={place.agent} name={place.name} />;
  else if (place.view === "task")
    view = task ? (
      <TaskView
        key={task.id}
        task={task}
        version={state}
        parentTitle={state?.tasks.find((t) => t.id === task.parent_id)?.title}
        instrument={instrument}
      />
    ) : (
      state && <p className="empty">No task {place.id}.</p>
    );
  else if (place.view === "trajectory")
    view = (
      <TrajectoryView
        key={current}
        name={retired ? record!.name : current}
        retired={retired}
        state={state}
        partial={partials[current] ?? null}
        highlight={entry}
        panel={panel}
        onChoose={setChosen}
        onWrite={(text) => handle.current?.insert(text)}
        onQuote={(words, reference) => handle.current?.quote(words, reference)}
      />
    );
  else if (state) view = <Floor state={state} partials={partials} needs={needs} />;

  return (
    <Live.Provider value={connected}>
      <InlineRenderer.Provider value={InlineView}>
        <ViewRegistry.Provider value={registry}>
          <Workspace.Provider value={workspace}>
            <div className={`app${lost ? " lost" : ""}`}>
              <a
                className="skip btn"
                href="#main"
                onClick={(e) => (e.preventDefault(), document.getElementById("main")?.focus())}
              >
                Skip to the main view
              </a>
              <HostBar
                state={state}
                connected={connected}
                lastEvent={lastEvent}
                waiting={needs.length}
                onPalette={() => setPalette(true)}
              />
              {stopped && <StopReceipt stopped={stopped} />}
              {state && <Score state={state} focus={current || null} entry={entry} here={place.view === "timeline"} />}
              <div className={`body${panel ? " with-panel" : ""}`}>
                <div id="drawer" className="drawer" popover="auto">
                  <Rail state={state} place={place} needs={needs} />
                </div>
                <main className="main" id="main" tabIndex={-1}>
                  {lost && <LostBanner state={state!} lastEvent={lastEvent} />}
                  <div className="view">{view}</div>
                  {refusal && <Refusal message={refusal} onDismiss={() => setRefusal("")} />}
                  {place.view !== "terminal" && state && (
                    <Composer
                      state={state}
                      to={to}
                      context={task ? `task:${task.id}` : owner ? `agent:${owner}` : "floor"}
                      answering={open}
                      onAnswered={() => setAnswering(null)}
                      input={composer}
                      handle={handle}
                      live={connected}
                      onActs={setActs}
                    />
                  )}
                </main>
                {panel && <Panel panel={panel} place={place} state={state} />}
                {state && <NeedsSheet state={state} needs={needs} onCompose={answer} />}
                <Palette
                  state={state}
                  place={place}
                  chosen={chosen}
                  open={palette}
                  onClose={() => setPalette(false)}
                  waiting={needs.length}
                />
                <Layout state={state} place={place} needs={needs} panel={Boolean(panel)} />
                <KeySheet />
                <AgentCard state={state} />
              </div>
            </div>
          </Workspace.Provider>
        </ViewRegistry.Provider>
      </InlineRenderer.Provider>
    </Live.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
