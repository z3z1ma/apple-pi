import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import type { Checkpoint, HostState, StoredEntry, TaskInfo } from "./api.ts";
import { Composer } from "./composer.tsx";
import { FileView, Path, Workspace } from "./instruments.tsx";
import { TaskView } from "./tasks.tsx";
import { controlLabel, openTerminal, TerminalView, useSelectedTerminal } from "./terminal.tsx";
import { interruption, TrajectoryView, waiting } from "./trajectory.tsx";

function merge(a: StoredEntry[], b: StoredEntry[]) {
  return [...new Map([...a, ...b].map((entry) => [entry.seq, entry])).values()].sort((x, y) => x.seq - y.seq);
}

// Tasks in tree order: each task followed by its parts.
function taskTree(tasks: TaskInfo[], parent: number | null = null, depth = 0): { task: TaskInfo; depth: number }[] {
  return tasks.filter((t) => t.parent_id === parent).flatMap((task) => [{ task, depth }, ...taskTree(tasks, task.id, depth + 1)]);
}

const narrow = () => matchMedia("(max-width: 760px)").matches;
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.closest("input, textarea, select, .xterm") !== null || target.isContentEditable);

function field(form: HTMLFormElement, name: string) {
  return (form.elements.namedItem(name) as HTMLInputElement).value;
}

function HostControls({ state }: { state: HostState }) {
  const [written, setWritten] = useState<Checkpoint | null>(null);
  const { bash, host } = state;

  async function setBudget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await api.setBashBudget(Number(field(form, "total")))) form.closest("details")!.open = false;
  }
  async function checkpoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWritten(await api.checkpoint(field(event.currentTarget, "dir")));
  }

  return (
    <>
      <details className="pop bash-meter">
        <summary title="Host-wide Bash budget">
          <span className="kicker">Bash</span> {bash.reserved}/{bash.total}
          {bash.queued > 0 && <span className="queued">{bash.queued} queued</span>}
          <meter min={0} max={bash.total} value={bash.reserved} />
        </summary>
        <form onSubmit={setBudget}>
          <p className="faint">
            {bash.reserved} of {bash.total} reserved, {bash.queued} queued.
          </p>
          <label>
            Budget <input name="total" type="number" min={0} defaultValue={bash.total} />
          </label>
          <button>Set budget</button>
        </form>
      </details>
      <details className="pop checkpoint" onToggle={() => setWritten(null)}>
        <summary className="button">Checkpoint</summary>
        <form onSubmit={checkpoint}>
          <input name="dir" placeholder="Empty directory for the checkpoint" aria-label="Checkpoint directory" required />
          <button>Write checkpoint</button>
          {written && (
            <div className="host-fact checkpoint-result">
              <p>
                Checkpoint {written.id.slice(0, 8)} written to <Path value={written.dir} />
              </p>
              {written.dependencies.length === 0 ? (
                <p>No unresolved dependencies.</p>
              ) : (
                <>
                  <p>Unresolved dependencies, not captured:</p>
                  <ul>
                    {written.dependencies.map((d) => (
                      <li key={`${d.task}:${d.path}`}>
                        task {d.task} {d.path} → {d.target} ({d.reason})
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p>Restore it, from the working directory the restored trajectories will use:</p>
              <pre className="restore">{written.restore}</pre>
            </div>
          )}
        </form>
      </details>
      <button
        className="stop"
        onClick={() => confirm(`Stop host ${host.hostname} (pid ${host.pid})? This ends every run, command and terminal it owns.`) && api.stopHost()}
      >
        Stop host
      </button>
    </>
  );
}

function App() {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [state, setState] = useState<HostState>();
  const [connected, setConnected] = useState(false);
  const [selected, setSelected] = useState(decodeURIComponent(location.hash.slice(1)));
  const [log, setLog] = useState<{ name: string; entries: StoredEntry[] }>({ name: "", entries: [] });
  const [partial, setPartial] = useState<AgentSessionEvent | null>(null);
  const [taskId, setTaskId] = useState<number | null>(null);
  const [terminalId, setTerminalId] = useSelectedTerminal();
  const [refs, setRefs] = useState<string[]>([]);
  const [fileRef, setFileRef] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [refusal, setRefusal] = useState("");
  const [railToggled, setRailToggled] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const selectedRef = useRef(selected);
  const liveRef = useRef(false);
  selectedRef.current = selected;
  const current = selected || state?.trajectories[0]?.name || "";
  api.onRefusal(setRefusal);
  api.onSignedOut(() => setSignedIn(false));

  async function load(name: string) {
    setPartial(null);
    if (!name) return;
    const entries = await api.entries(name);
    setLog((log) => ({ name, entries: merge(log.name === name ? log.entries : [], entries) }));
  }

  useEffect(() => {
    api.signIn().then(setSignedIn);
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    const abort = new AbortController();
    api.watchHost(
      (event) => {
        if (event.type === "state") {
          setState(event.state);
          if (!selectedRef.current && event.state.trajectories[0]) select(event.state.trajectories[0].name);
        } else if (event.trajectory === selectedRef.current) {
          if (event.type === "entry") {
            setLog((log) => (log.name === event.trajectory ? { name: log.name, entries: merge(log.entries, [event.entry]) } : log));
            setPartial(null);
          } else setPartial(event.event);
        }
      },
      (live) => {
        if (live && !liveRef.current) load(selectedRef.current);
        liveRef.current = live;
        setConnected(live);
      },
      abort.signal,
    );
    return () => abort.abort();
  }, [signedIn]);

  function leave() {
    setFileRef(null);
    setTerminalId(null);
    if (narrow()) setRailToggled(false);
  }

  function select(name: string) {
    leave();
    setTaskId(null);
    setHighlight(null);
    location.hash = encodeURIComponent(name);
    selectedRef.current = name;
    setSelected(name);
    setLog({ name, entries: [] });
    load(name);
  }

  async function open(ref: string) {
    if (ref.startsWith("file:")) return setFileRef(ref), setTerminalId(null);
    const owner = await api.entryOwner(ref.slice("entry:".length)).catch(() => null);
    if (!owner) return setRefusal(`Cannot open ${ref}: no such entry.`);
    select(owner.trajectory);
    setHighlight(ref.slice(ref.lastIndexOf("/") + 1));
  }
  const workspace = { open, pick: (ref: string) => setRefs((refs) => (refs.includes(ref) ? refs : [...refs, ref])) };

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // Text fields and the terminal receive every key, so no shortcut can take one from typing.
      if (typing(event.target)) return;
      const names = state?.trajectories.map((t) => t.name) ?? [];
      if (event.altKey && (event.code === "ArrowUp" || event.code === "ArrowDown")) {
        event.preventDefault();
        const at = taskId === null && !terminalId && !fileRef ? names.indexOf(current) : -1;
        const next = names[(at + (event.code === "ArrowUp" ? -1 : 1) + names.length) % names.length];
        if (next) select(next);
      } else if (event.altKey && event.code === "Period") {
        event.preventDefault();
        if (current && taskId === null && !terminalId && !fileRef) api.stopTrajectory(current);
      } else if (event.key === "/") {
        event.preventDefault();
        composer.current?.focus();
      }
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  async function startTrajectory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = field(form, "name").trim();
    if (!(await api.operation("start", { name, message: field(form, "message") }))) return;
    form.reset();
    form.closest("details")!.open = false;
    select(name);
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const parent = field(form, "parent");
    const result = await api.operation("create_task", { goal: field(form, "goal"), path: field(form, "path") || undefined, parent: parent ? Number(parent) : undefined });
    if (!result) return;
    form.reset();
    form.closest("details")!.open = false;
    leave();
    setTaskId(result.id as number);
  }

  async function newTerminal() {
    const id = await openTerminal();
    if (id) leave(), setTerminalId(id);
  }

  const task = state?.tasks.find((t) => t.id === taskId);
  const onTrajectory = !task && !terminalId && !fileRef;
  const lost = Boolean(state) && !connected;

  if (signedIn === false)
    return (
      <p className="no-view" role="alert">
        Press Enter in the host's terminal to open a view.
      </p>
    );

  return (
    <Workspace.Provider value={workspace}>
      <div className={`app${lost ? " lost" : ""}${railToggled ? " rail-toggled" : ""}`}>
        <header className="topbar">
          <button className="rail-toggle" aria-label="Show or hide places" onClick={() => setRailToggled(!railToggled)}>
            ☰
          </button>
          <span className="brand">Apple Pi</span>
          {state && (
            <span className="host" title={`host id ${state.host.id}`}>
              host {state.host.hostname}
              <span className="wide-only">
                {" · pid "}
                {state.host.pid}
                {" · state "}
                <Path value={state.host.state_dir} />
              </span>
            </span>
          )}
          <span className={`liveness${connected ? " live" : ""}`}>{connected ? "live" : state ? "disconnected" : "connecting"}</span>
          <span className="spacer" />
          {state && <HostControls state={state} />}
        </header>
        {lost && (
          <p className="banner lost-banner" role="alert">
            Connection to host {state!.host.hostname} lost. Nothing below is live: it is the last state this view received. Reconnecting…
          </p>
        )}
        <div className="frame">
          <nav className="rail" aria-label="Places">
            <section>
              <h2>
                Trajectories
                <details className="new new-trajectory">
                  <summary aria-label="Start a trajectory" title="Start a trajectory">+</summary>
                  <form onSubmit={startTrajectory}>
                    <input name="name" placeholder="Name" required />
                    <input name="message" placeholder="First message (optional)" />
                    <button>Start</button>
                  </form>
                </details>
              </h2>
              {state?.trajectories.map((t) => {
                const run = waiting(state, t.name) ? "waiting" : t.state;
                const interrupted = interruption(t);
                return (
                  <button
                    key={t.name}
                    className="row trajectory"
                    data-name={t.name}
                    data-state={t.state}
                    data-waiting={run === "waiting"}
                    data-interrupted={Boolean(interrupted)}
                    data-pending={t.pending}
                    title={interrupted || undefined}
                    aria-current={onTrajectory && t.name === current}
                    onClick={() => select(t.name)}
                  >
                    <span className={`dot ${interrupted ? "interrupted" : run}`} />
                    <span className="name">{t.name}</span>
                    <span className="aside">${t.cost.toFixed(4)}</span>
                    <span className="sub">
                      {run}
                      {interrupted && <span className="interrupted"> · interrupted</span>}
                      {t.pending > 0 && <span className="queued">{t.pending} queued</span>}
                      {t.model && <span className="model">{t.model}</span>}
                    </span>
                  </button>
                );
              })}
            </section>
            <section>
              <h2>
                Tasks
                <details className="new new-task">
                  <summary aria-label="Create a task" title="Create a task">+</summary>
                  <form className="create-task" onSubmit={createTask}>
                    <input name="goal" placeholder="Goal" required />
                    <input name="path" placeholder="Directory (optional)" />
                    <input name="parent" placeholder="Part of task (id, optional)" />
                    <button>Create task</button>
                  </form>
                </details>
              </h2>
              {state && state.tasks.length === 0 && <p className="empty">Goals that trajectories work on together.</p>}
              {state &&
                taskTree(state.tasks).map(({ task: t, depth }) => (
                  <button
                    key={t.id}
                    className="row task"
                    data-id={t.id}
                    data-status={t.status}
                    style={{ paddingLeft: `${8 + depth * 14}px` }}
                    aria-current={t.id === taskId && !terminalId && !fileRef}
                    onClick={() => (leave(), setTaskId(t.id))}
                  >
                    <span className="id">{t.id}</span>
                    <span className="name">{t.goal}</span>
                    <span className={`aside status ${t.status}`}>{t.status}</span>
                  </button>
                ))}
            </section>
            <section>
              <h2>
                Terminals
                <button className="new" aria-label="Open terminal" title="Open terminal" onClick={newTerminal}>
                  +
                </button>
              </h2>
              {state && state.terminals.length === 0 && <p className="empty">Live shells on this host.</p>}
              {state?.terminals.map((t) => (
                <button key={t.id} className="row terminal" aria-current={t.id === terminalId} onClick={() => (setFileRef(null), setTerminalId(t.id))}>
                  <span className={`dot ${t.private ? "private" : t.controller ? "running" : "idle"}`} />
                  <span className="name mono">{t.id.slice(0, 8)}</span>
                  <span className="sub">{controlLabel(t)}</span>
                </button>
              ))}
            </section>
            {state && state.commands.length > 0 && (
              <section className="commands">
                <h2>Bash commands</h2>
                {state.commands.map((c) => (
                  <div key={c.id} className="row command" data-state={c.state}>
                    <span className={`dot ${c.state === "queued" ? "waiting" : "running"}`} />
                    <button className="name link" onClick={() => select(c.trajectory)}>
                      #{c.id} {c.trajectory}
                    </button>
                    <button className="aside small" onClick={() => api.cancelCommand(c.id)}>
                      Cancel
                    </button>
                    <code className="sub" title={c.command}>
                      {c.command}
                    </code>
                    <span className="sub">
                      {c.state} · load {c.load}
                      {c.background ? " · background" : ""}
                      {c.steer_lines ? " · steers lines" : ""}
                    </span>
                  </div>
                ))}
              </section>
            )}
            <p className="keys">
              <kbd>⌥↑</kbd>
              <kbd>⌥↓</kbd> switch · <kbd>/</kbd> write · <kbd>⌥.</kbd> stop
            </p>
          </nav>
          <main className="work">
            {terminalId ? (
              <TerminalView key={terminalId} id={terminalId} onClose={() => setTerminalId(null)} />
            ) : fileRef ? (
              <FileView key={fileRef} value={fileRef} onClose={() => setFileRef(null)} />
            ) : task ? (
              <TaskView key={task.id} task={task} version={state} parentGoal={state?.tasks.find((t) => t.id === task.parent_id)?.goal} />
            ) : (
              <TrajectoryView key={current} name={current} state={state} entries={log.name === current ? log.entries : []} partial={partial} highlight={highlight} />
            )}
            {refusal && (
              <p className="refusal" role="alert">
                <span>Refused: {refusal}</span>
                <button className="link" onClick={() => setRefusal("")}>
                  Dismiss
                </button>
              </p>
            )}
            {!terminalId && (task || current) && (
              <Composer
                to={task ? { kind: "task", id: task.id, goal: task.goal } : { kind: "trajectory", name: current }}
                fromFile={Boolean(fileRef)}
                refs={refs}
                onRefs={setRefs}
                input={composer}
              />
            )}
          </main>
        </div>
      </div>
    </Workspace.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
