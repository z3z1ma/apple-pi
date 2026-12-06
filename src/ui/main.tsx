import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { AgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { HostEvent, HostState } from "../host.ts";
import type { StoredEntry } from "../store.ts";
import { FileView, InstrumentTabs, InstrumentView, SelectionTray, Workspace } from "./instruments.tsx";
import { TerminalList, TerminalView, useSelectedTerminal } from "./terminal.tsx";

async function post(path: string, body: unknown = {}) {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) alert((await response.json()).error);
  return response.ok;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function Blocks({ content }: { content: unknown }) {
  if (typeof content === "string") return <pre>{content}</pre>;
  return (
    <>
      {(content as any[]).map((block, index) => {
        if (block.type === "text") return <pre key={index}>{block.text}</pre>;
        if (block.type === "thinking") return <pre key={index} className="label">{block.thinking}</pre>;
        if (block.type === "toolCall")
          return (
            <div key={index}>
              <b>call {block.name}</b>
              <pre>{text(block.arguments)}</pre>
            </div>
          );
        return <pre key={index}>{text(block)}</pre>;
      })}
    </>
  );
}

function EntryBody({ entry }: { entry: SessionEntry }) {
  if (entry.type === "custom_message") return <Blocks content={entry.content} />;
  if (entry.type !== "message") return <pre>{text({ ...entry, id: undefined, parentId: undefined, timestamp: undefined })}</pre>;
  const message = entry.message as any;
  if (message.role === "system")
    return (
      <details>
        <summary>system prompt and tools</summary>
        <pre>{text({ sections: message.sections, tools: message.toolsAdded?.map((tool: any) => tool.name) })}</pre>
      </details>
    );
  return (
    <>
      {message.role === "toolResult" && <b className={message.isError ? "error" : ""}>result {message.toolName}{message.isError ? " (error)" : ""}</b>}
      <Blocks content={message.content} />
      {message.errorMessage && <pre className="error">{message.errorMessage}</pre>}
      {message.stopReason && message.stopReason !== "stop" && message.stopReason !== "toolUse" && <span className="label">stop: {message.stopReason}</span>}
    </>
  );
}

function Partial({ event }: { event: AgentSessionEvent }) {
  if (event.type === "message_update") return <Blocks content={(event.message as any).content} />;
  if (event.type === "tool_execution_update")
    return (
      <>
        <b>running {event.toolName}</b>
        <Blocks content={event.partialResult?.content ?? []} />
      </>
    );
  return null;
}

type TaskInfo = HostState["tasks"][number];

function TaskView({ task, version }: { task: TaskInfo; version: unknown }) {
  const [messages, setMessages] = useState<any[]>([]);
  const [instrument, setInstrument] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/tasks/${task.id}/messages`)
      .then((response) => response.json())
      .then(setMessages);
  }, [task.id, version]);

  async function setStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    if (await post(`/api/tasks/${task.id}/status`, { status: field("status"), outcome: field("outcome") })) form.reset();
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    if (!field("text").trim()) return;
    const to = field("to").split(",").map((name) => name.trim()).filter(Boolean);
    if (await post("/api/messages", { task: task.id, message: field("text"), broadcast: field("delivery") === "broadcast", to })) form.reset();
  }

  return (
    <section>
      <div className="bar task-bar">
        <b>Task {task.id}</b>
        <span>{task.goal}</span>
        <span className="status">{task.status}</span>
        <span className="label">dir {task.dir}</span>
        {task.parent_id !== null && <span className="label">part of task {task.parent_id}</span>}
        <span className="participants">participants: {task.participants.map((p) => `${p.name}${p.focused ? " (focus)" : ""}`).join(", ") || "none"}</span>
        <form className="status-form" onSubmit={setStatus}>
          <select name="status" defaultValue={task.status === "closed" ? "ready" : "closed"}>
            <option>draft</option>
            <option>ready</option>
            <option>closed</option>
          </select>
          <input name="outcome" placeholder="outcome or reference" />
          <button>Set status</button>
        </form>
        <InstrumentTabs task={task} version={version} current={instrument} onOpen={setInstrument} />
      </div>
      {instrument ? <InstrumentView path={instrument} task={task} version={version} /> : <div className="log task-messages">
        {messages.map((message) => (
          <div key={message.id} className={`entry ${message.kind === "notice" ? "note" : message.sender ? "peer" : "human"}`}>
            <div className="label">
              message {message.id} · {message.kind} from {message.sender ?? "human"}
              {message.responder && ` · response needed from ${message.responder}`}
              {message.answers !== null && ` · answers request ${message.answers}`} · to {message.audience ?? "no one (task record)"} · {message.created_at}
            </div>
            <pre>{message.body}</pre>
          </div>
        ))}
      </div>}
      <form className="composer" onSubmit={sendMessage}>
        <textarea name="text" placeholder={`Message on task ${task.id}`} />
        <select name="delivery">
          <option value="quiet">quiet record</option>
          <option value="broadcast">broadcast to participants</option>
        </select>
        <input name="to" placeholder="also push to (names)" />
        <button>Send on task {task.id}</button>
      </form>
    </section>
  );
}

function merge(a: StoredEntry[], b: StoredEntry[]) {
  return [...new Map([...a, ...b].map((entry) => [entry.seq, entry])).values()].sort((x, y) => x.seq - y.seq);
}

function App() {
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
  const logRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const current = selected || state?.trajectories[0]?.name || "";

  async function load(name: string) {
    setPartial(null);
    if (!name) return;
    const entries: StoredEntry[] = await (await fetch(`/api/trajectories/${encodeURIComponent(name)}/entries`)).json();
    setLog((log) => ({ name, entries: merge(log.name === name ? log.entries : [], entries) }));
  }

  useEffect(() => {
    const events = new EventSource("/api/events");
    events.onopen = () => {
      setConnected(true);
      load(selectedRef.current);
    };
    events.onerror = () => setConnected(false);
    events.onmessage = (message) => {
      const event: HostEvent = JSON.parse(message.data);
      if (event.type === "state") {
        setState(event.state);
        if (!selectedRef.current && event.state.trajectories[0]) select(event.state.trajectories[0].name);
      } else if (event.trajectory === selectedRef.current) {
        if (event.type === "entry") {
          setLog((log) => (log.name === event.trajectory ? { name: log.name, entries: merge(log.entries, [event.entry]) } : log));
          setPartial(null);
        } else setPartial(event.event);
      }
    };
    return () => events.close();
  }, []);

  const stickToBottom = useRef(true);
  useEffect(() => {
    if (stickToBottom.current) logRef.current?.scrollTo(0, logRef.current.scrollHeight);
  }, [log, partial]);

  async function open(ref: string) {
    if (ref.startsWith("file:")) return setFileRef(ref);
    const response = await fetch(`/api/entries/${encodeURIComponent(ref.slice("entry:".length))}`);
    if (!response.ok) return alert(`Cannot open ${ref}.`);
    stickToBottom.current = false;
    select((await response.json()).trajectory);
    setHighlight(ref.slice("entry:".length));
  }
  const workspace = { open, pick: (ref: string) => setRefs((refs) => (refs.includes(ref) ? refs : [...refs, ref])) };

  function select(name: string) {
    setFileRef(null);
    setTaskId(null);
    setTerminalId(null);
    location.hash = encodeURIComponent(name);
    selectedRef.current = name;
    setSelected(name);
    setLog({ name, entries: [] });
    load(name);
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const textarea = form.elements.namedItem("text") as HTMLTextAreaElement;
    if (!textarea.value.trim()) return;
    await post(`/api/trajectories/${encodeURIComponent(current)}/messages`, { text: textarea.value });
    textarea.value = "";
  }

  async function startTrajectory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = (form.elements.namedItem("name") as HTMLInputElement).value;
    const message = (form.elements.namedItem("message") as HTMLInputElement).value;
    await post("/api/trajectories", { name, message });
    form.reset();
    select(name.trim());
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    const response = await fetch("/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ goal: field("goal"), path: field("path"), parent: field("parent") }),
    });
    const result = await response.json();
    if (!response.ok) return alert(result.error);
    form.reset();
    setTaskId(result.id);
  }

  const task = state?.tasks.find((task) => task.id === taskId);
  async function checkpoint() {
    const dir = prompt("Checkpoint into which empty directory (absolute path)?");
    if (!dir) return;
    const response = await fetch("/api/checkpoint", { method: "POST", body: JSON.stringify({ dir }) });
    const result = await response.json();
    alert(response.ok ? `Checkpoint ${result.id} written to ${result.dir}.` : result.error);
  }

  const info = state?.trajectories.find((trajectory) => trajectory.name === current);
  return (
    <>
      <header>
        <b>Apple Pi</b>
        {state && (
          <span>
            host {state.host.hostname} · pid {state.host.pid} · state {state.host.state_dir} · {state.model}
          </span>
        )}
        <span className={connected ? "" : "error"}>{connected ? "connected" : "disconnected"}</span>
        {state && (
          <span>
            Bash {state.bash.reserved} of {state.bash.total} reserved · {state.bash.queued} queued{" "}
            <button onClick={() => { const total = prompt("Host-wide Bash budget", String(state.bash.total)); if (total) post("/api/bash/budget", { total }); }}>Set budget</button>
          </span>
        )}
        <button onClick={checkpoint}>Checkpoint</button>
        <button onClick={() => confirm("Stop the host and all its work?") && post("/api/host/stop")}>Stop host</button>
      </header>
      <Workspace.Provider value={workspace}>
      <main>
        <nav>
          {state?.trajectories.map((trajectory) => (
            <button
              key={trajectory.name}
              className={`trajectory ${trajectory.name === current && !task ? "selected" : ""}`}
              onClick={() => select(trajectory.name)}
            >
              {trajectory.name} · {trajectory.state}
              {trajectory.pending > 0 && ` · ${trajectory.pending} queued`}
              {` · $${trajectory.cost.toFixed(4)}`}
            </button>
          ))}
          {state && state.commands.length > 0 && <p className="label">Bash commands</p>}
          {state?.commands.map((command) => (
            <div key={command.id} className="label">
              #{command.id} {command.trajectory} · {command.state} · load {command.load}
              {command.steer_lines ? " · steers lines" : ""} · <code>{command.command}</code>{" "}
              <button onClick={() => post(`/api/commands/${command.id}/cancel`)}>Cancel</button>
            </div>
          ))}
          <form onSubmit={startTrajectory}>
            <p className="label">Start a trajectory</p>
            <input name="name" placeholder="name" required />
            <input name="message" placeholder="first message (optional)" />
            <button>Start</button>
          </form>
          <p className="label">Tasks</p>
          {state?.tasks.map((t) => (
            <button key={t.id} className={`task ${t.id === taskId ? "selected" : ""}`} onClick={() => (setFileRef(null), setTerminalId(null), setTaskId(t.id))}>
              {t.id} · {t.status} · {t.goal}
            </button>
          ))}
          <form className="create-task" onSubmit={createTask}>
            <input name="goal" placeholder="goal" required />
            <input name="path" placeholder="directory (optional)" />
            <input name="parent" placeholder="parent task (optional)" />
            <button>Create task</button>
          </form>
          <TerminalList terminals={state?.terminals ?? []} selected={terminalId} onSelect={setTerminalId} />
        </nav>
        {terminalId ? <TerminalView key={terminalId} id={terminalId} onClose={() => setTerminalId(null)} /> : fileRef ? <FileView key={fileRef} value={fileRef} onClose={() => setFileRef(null)} /> : task ? <TaskView task={task} version={state} /> : <section>
          <div className="bar">
            <b>{current}</b>
            <span>{info?.state}</span>
            {info?.started_by && <span className="label">started by {info.started_by}</span>}
            <span className="label">
              model {info?.model ?? `${state?.model} (host default)`} · effort {info?.effort ?? "default"}
            </span>
            <button
              onClick={() => {
                const model = prompt("Model for the next inference (provider/id; empty for the host default)", info?.model ?? "");
                if (model === null) return;
                const effort = prompt("Effort (off, minimal, low, medium, high, xhigh, max; empty keeps the current level)", info?.effort ?? "");
                if (effort !== null) post(`/api/trajectories/${encodeURIComponent(current)}/model`, { model, effort });
              }}
            >
              Model…
            </button>
            <button onClick={() => post(`/api/trajectories/${encodeURIComponent(current)}/stop`)}>Stop {current}</button>
          </div>
          <div
            className="log"
            ref={logRef}
            onScroll={(event) => {
              const element = event.currentTarget;
              stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
            }}
          >
            {(log.name === current ? log.entries : []).map(({ seq, source, entry }) => (
              <div
                key={seq}
                className={`entry ${source}${entry.id === highlight ? " highlight" : ""}`}
                data-entry={entry.id}
                ref={entry.id === highlight ? (element) => element?.scrollIntoView() : undefined}
              >
                <div className="label">
                  #{seq} {source} · {entry.type === "message" ? entry.message.role : entry.type === "custom_message" ? entry.customType : entry.type} · {entry.timestamp}
                  <button className="pick" onClick={() => workspace.pick(`entry:${entry.id}`)}>select</button>
                </div>
                <EntryBody entry={entry} />
              </div>
            ))}
            {partial && (
              <div className="entry partial">
                <div className="label">streaming</div>
                <Partial event={partial} />
              </div>
            )}
          </div>
          <form className="composer" onSubmit={sendMessage}>
            <textarea name="text" placeholder={`Message ${current}`} />
            <button>Send to {current}</button>
          </form>
        </section>}
      </main>
      <SelectionTray refs={refs} onChange={setRefs} />
      </Workspace.Provider>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
