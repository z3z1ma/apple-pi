import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@fontsource-variable/instrument-sans/wght.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./tokens.css";
import "./base.css";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import type { HostState, HumanRequest, OpenChoice, StoredEntry } from "./api.ts";
import { useNotifications, useTabSignals } from "./attention.ts";
import { Composer, type Addressee } from "./composer.tsx";
import { Live } from "./facts.ts";
import { Floor } from "./floor.tsx";
import { Workspace } from "./instruments.tsx";
import { Palette } from "./palette.tsx";
import { Panel } from "./panel.tsx";
import { NeedsYou, Rail, roster, type Need } from "./rail.tsx";
import { go, paths, setParam, useRoute } from "./route.ts";
import { applyTheme, HostBar, lastKnown, LostBanner, Refusal, SignedOut } from "./shell.tsx";
import { TaskView } from "./tasks.tsx";
import { TerminalView } from "./terminal.tsx";
import { TimelineView } from "./timeline.tsx";
import { TrajectoryView, type ChosenEntry } from "./trajectory.tsx";

applyTheme();

function merge(a: StoredEntry[], b: StoredEntry[]) {
  return [...new Map([...a, ...b].map((entry) => [entry.seq, entry])).values()].sort((x, y) => x.seq - y.seq);
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.closest("input, textarea, select, .xterm") !== null || target.isContentEditable);

// What waits for the human, oldest first, from host records only.
function needsOf(state: HostState, choices: OpenChoice[], answer: (request: HumanRequest) => void): Need[] {
  const needs: Need[] = [
    ...state.requests.map((r) => ({
      key: `request:${r.id}`,
      kind: "Answer" as const,
      at: r.created_at,
      who: r.sender,
      task: r.task_id,
      what: r.body,
      detail: `${r.sender ?? "you"} · request ${r.id}${r.task_id !== null ? ` · task ${r.task_id}` : ""}`,
      act: () => answer(r),
    })),
    ...state.terminals
      .filter((t) => t.private_requested && !t.private)
      .map((t) => ({
        key: `private:${t.id}`,
        kind: "Private step" as const,
        at: t.private_requested!.at,
        who: t.private_requested!.by,
        task: null,
        what: t.private_requested!.reason,
        detail: `${t.private_requested!.by} · terminal ${t.id.slice(0, 8)}`,
        act: () => go(paths.terminal(t.id)),
      })),
    ...choices.map((c) => ({
      key: `choice:${c.path}@${c.revision}`,
      kind: "Choose" as const,
      at: c.created_at,
      who: null,
      task: c.task,
      what: c.questions.join(" · "),
      detail: `task ${c.task} · ${c.name} · no choice recorded on this revision`,
      act: () => go(paths.task(c.task, c.path)),
    })),
  ];
  return needs.sort((a, b) => a.at.localeCompare(b.at));
}

function App() {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [state, setState] = useState<HostState>();
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState("");
  const [log, setLog] = useState<{ name: string; entries: StoredEntry[] }>({ name: "", entries: [] });
  const [partials, setPartials] = useState<Record<string, AgentSessionEvent | null>>({});
  const [choices, setChoices] = useState<OpenChoice[]>([]);
  const [refs, setRefs] = useState<string[]>([]);
  const [answering, setAnswering] = useState<HumanRequest | null>(null);
  const [floorTo, setFloorTo] = useState<string | null>(null);
  const [refusal, setRefusal] = useState("");
  const [chosen, setChosen] = useState<ChosenEntry | null>(null);
  const [palette, setPalette] = useState(false);
  const [walked, setWalked] = useState<{ key: string; at: string } | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const { place, panel, entry, instrument } = useRoute();
  const current = place.view === "trajectory" ? place.name : "";
  const currentRef = useRef(current);
  currentRef.current = current;
  const liveRef = useRef(false);
  api.onRefusal(setRefusal);
  api.onSignedOut(() => setSignedIn(false));

  async function load(name: string) {
    if (!name) return;
    const entries = await api.entries(name).catch(() => null);
    if (entries) setLog((log) => ({ name, entries: merge(log.name === name ? log.entries : [], entries) }));
  }

  useEffect(() => {
    api.signIn().then(setSignedIn);
  }, []);

  useEffect(() => {
    setLog({ name: current, entries: [] });
    load(current);
  }, [current]);

  useEffect(() => {
    if (!signedIn) return;
    const abort = new AbortController();
    api.watchHost(
      (event) => {
        setLastEvent(new Date().toISOString());
        if (event.type === "state") setState(event.state);
        else if (event.type === "entry") {
          setPartials((p) => ({ ...p, [event.trajectory]: null }));
          if (event.trajectory === currentRef.current) setLog((log) => (log.name === event.trajectory ? { name: log.name, entries: merge(log.entries, [event.entry]) } : log));
        } else setPartials((p) => ({ ...p, [event.trajectory]: event.event }));
      },
      (live) => {
        if (live && !liveRef.current) load(currentRef.current);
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

  function answer(request: HumanRequest) {
    setAnswering(request);
    if (request.sender) go(paths.trajectory(request.sender));
    else if (request.task_id !== null) go(paths.task(request.task_id));
    requestAnimationFrame(() => composer.current?.focus());
  }

  async function openRef(ref: string) {
    if (ref.startsWith("file:")) return setParam("panel", ref);
    const address = ref.slice("entry:".length).replace(/#.*$/, "");
    const owner = await api.entryOwner(address).catch(() => null);
    if (!owner) return setRefusal(`Cannot open ${ref}: no such entry.`);
    go(paths.trajectory(owner.trajectory, address.slice(address.lastIndexOf("/") + 1)));
  }
  const workspace = { open: openRef, pick: (ref: string) => setRefs((refs) => (refs.includes(ref) ? refs : [...refs, ref])) };

  const needs = state ? needsOf(state, choices, answer) : [];
  useTabSignals(needs.length);
  useNotifications(needs, Boolean(state));
  // Each press opens the item after the one opened last, oldest first.
  function walk() {
    const at = walked ? needs.findIndex((need) => need.key === walked.key) : -1;
    const next = at >= 0 ? needs[(at + 1) % needs.length] : (needs.find((need) => walked && need.at >= walked.at) ?? needs[0]);
    setWalked({ key: next.key, at: next.at });
    next.act();
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key === "k" && !(event.target instanceof HTMLElement && event.target.closest(".xterm"))) {
        event.preventDefault();
        setPalette((open) => !open);
        return;
      }
      // Text fields and the terminal receive every key, so no shortcut can take one from typing.
      if (typing(event.target)) return;
      const names = state ? roster(state.trajectories).map(({ t }) => t.name) : [];
      if (event.altKey && (event.code === "ArrowUp" || event.code === "ArrowDown")) {
        event.preventDefault();
        const at = names.indexOf(current);
        const next = names[(at + (event.code === "ArrowUp" ? -1 : 1) + names.length) % names.length];
        if (next) go(paths.trajectory(next));
      } else if (event.altKey && event.code === "Period") {
        event.preventDefault();
        if (current && connected) api.stopTrajectory(current);
      } else if (event.key === "/") {
        event.preventDefault();
        composer.current?.focus();
      } else if (event.key === "n" && !event.metaKey && !event.ctrlKey && !event.altKey && needs.length) {
        event.preventDefault();
        walk();
      }
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  if (signedIn === false) return <SignedOut />;

  const to: Addressee | null = task
    ? { kind: "task", id: task.id, goal: task.goal }
    : current
      ? { kind: "trajectory", name: current }
      : place.view === "floor" && floorTo && state?.trajectories.some((t) => t.name === floorTo)
        ? { kind: "trajectory", name: floorTo }
        : null;

  let view = null;
  function quoteTerminal(to: string | null, text: string) {
    go(to ? paths.trajectory(to) : paths.floor);
    requestAnimationFrame(() => {
      const box = composer.current;
      if (!box) return;
      box.value = text + box.value;
      box.focus();
    });
  }

  if (place.view === "timeline") view = state && <TimelineView state={state} />;
  else if (place.view === "terminal") view = <TerminalView key={place.id} id={place.id} onClose={() => go(paths.floor)} onQuote={quoteTerminal} />;
  else if (place.view === "task") view = task ? <TaskView key={task.id} task={task} version={state} parentGoal={state?.tasks.find((t) => t.id === task.parent_id)?.goal} instrument={instrument} /> : state && <p className="empty">No task {place.id}.</p>;
  else if (place.view === "trajectory")
    view = <TrajectoryView key={current} name={current} state={state} entries={log.name === current ? log.entries : []} partial={partials[current] ?? null} highlight={entry} panel={panel} onChoose={setChosen} />;
  else if (state) view = <Floor state={state} partials={partials} />;

  return (
    <Live.Provider value={connected}>
      <Workspace.Provider value={workspace}>
        <div className={`app${lost ? " lost" : ""}`}>
          <HostBar state={state} connected={connected} lastEvent={lastKnown(lastEvent)} onPalette={() => setPalette(true)} />
          <div className={`body${panel ? " with-panel" : ""}`}>
            <Rail state={state} place={place} needs={needs} current={walked?.key ?? null} />
            <main className="main">
              {lost && <LostBanner state={state!} lastEvent={lastKnown(lastEvent)} />}
              <div className="view">
                {place.view === "floor" && state && (
                  <div className="narrow-needs">
                    <NeedsYou state={state} needs={needs} current={walked?.key ?? null} />
                  </div>
                )}
                {view}
              </div>
              {refusal && <Refusal message={refusal} onDismiss={() => setRefusal("")} />}
              {place.view !== "terminal" && state && (
                <Composer
                  state={state}
                  to={to}
                  onChoose={place.view === "floor" ? setFloorTo : undefined}
                  fromFile={Boolean(panel?.startsWith("file:"))}
                  refs={refs}
                  onRefs={setRefs}
                  answering={open}
                  onAnswered={() => setAnswering(null)}
                  input={composer}
                  live={connected}
                />
              )}
            </main>
            {panel && <Panel panel={panel} place={place} state={state} />}
            <Palette state={state} place={place} chosen={chosen} open={palette} onClose={() => setPalette(false)} write={() => composer.current?.focus()} />
          </div>
        </div>
      </Workspace.Provider>
    </Live.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
