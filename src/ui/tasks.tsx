import { useContext, useEffect, useState, type FormEvent } from "react";
import { clock, instruments, operation, taskMessages, taskSummary, type HostState, type Instrument, type TaskInfo, type TaskMessage, type TaskSummary } from "./api.ts";
import { InstrumentTabs, InstrumentView, Linked, Path, Workspace } from "./instruments.tsx";
import { Live } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { setParam } from "./route.ts";
import "./tasks.css";

function audience(message: TaskMessage) {
  if (!message.audience.length) return "no one (task record)";
  const groups = Object.groupBy(message.audience, (a) => a.reason);
  return Object.entries(groups)
    .map(([reason, list]) => `${reason} ${list!.map((a) => `${a.name}${a.delivered ? "" : " (pending)"}`).join(", ")}`)
    .join(" · ");
}

function Messages({ messages, state }: { messages: TaskMessage[]; state?: HostState }) {
  return (
    <div className="task-messages">
      {messages.length === 0 && <p className="empty">No messages on this task yet. What you send here is kept as the task's record.</p>}
      {messages.map((message) => {
        const id = state?.trajectories.find((t) => t.name === message.sender)?.id ?? "";
        const printed = message.kind !== "message";
        return (
          <article key={message.id} id={`m${message.id}`} className="task-message" style={message.sender ? agentStyle(id) : undefined}>
            <div className="mg">
              <b>m{message.id}</b>
              {clock(message.created_at)}
              {message.kind !== "message" && <span className="kind">{message.kind}</span>}
            </div>
            <div className="bd">
              <p className="tool-line delivery">
                {message.sender ? <Mark state={state} name={message.sender} size="xs" /> : <span className="dot hollow" />}
                <b>{message.sender ?? (message.kind === "message" ? "you" : "host")}</b>
                <span>→ {audience(message)}</span>
                {message.responder && (
                  <span className={message.answered_by === null ? "request open" : "request"}>
                    request to {message.responder} · {message.answered_by === null ? "open" : `answered by m${message.answered_by}`}
                  </span>
                )}
                {message.answers !== null && <span>answers request m{message.answers}</span>}
              </p>
              {printed ? (
                <p className="host-note">{message.body}</p>
              ) : (
                <div className={message.sender ? "said" : "said human"}>
                  <Linked text={message.body} />
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function statusFact(summary: TaskSummary | undefined) {
  const s = summary?.status;
  if (!s) return null;
  return `${s.status === "closed" ? "closed" : `set ${s.status}`} by ${s.changed_by ?? "you"} at ${clock(s.created_at)}${s.outcome ? `: ${s.outcome}` : ""}`;
}

export function TaskView({ task, version: state, parentGoal, instrument }: { task: TaskInfo; version?: HostState; parentGoal?: string; instrument: string | null }) {
  const workspace = useContext(Workspace);
  const live = useContext(Live);
  const [list, setList] = useState<Instrument[]>([]);
  const [messages, setMessages] = useState<TaskMessage[]>([]);
  const [summary, setSummary] = useState<TaskSummary>();
  useEffect(() => {
    instruments(task.id).then(setList, () => {});
    taskMessages(task.id).then(setMessages, () => {});
    taskSummary(task.id).then(setSummary, () => {});
  }, [task.id, state]);
  const open = list.find((i) => i.path === instrument);

  async function setStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    if (await operation("set_task_status", { task: task.id, status: field("status"), outcome: field("outcome") || undefined })) form.reset();
  }

  return (
    <Workspace.Provider value={{ ...workspace, open: (ref) => setParam("panel", ref) }}>
      <section className="task-view">
        <header className="viewhead task-bar">
          <div className="titles">
            <p className="fact-line">
              <span>task {task.id}</span>
              <span className={`status ${task.status}`}>{task.status}</span>
              {statusFact(summary) && <span className="status-fact">{statusFact(summary)}</span>}
              {task.parent_id !== null && (
                <span>
                  part of task {task.parent_id}
                  {parentGoal && ` (${parentGoal})`}
                </span>
              )}
            </p>
            <h1>{task.goal}</h1>
            <p className="fact-line">
              <span className="dir">
                dir <Path value={task.dir} />
              </span>
              <span>{messages.length} messages</span>
              <span>{summary ? `${summary.files} files` : "files …"}</span>
            </p>
            <p className="fact-line participants">
              <span>on it</span>
              {task.participants.length === 0 && <span>no participants</span>}
              {task.participants.map((p) => (
                <span key={p.id} className="participant" style={agentStyle(p.id)}>
                  <Mark state={state} name={p.name} size="xs" />
                  <b>{p.name}</b>
                  {p.focused ? <span className="focus">focus</span> : null}
                </span>
              ))}
            </p>
          </div>
          <form className="actions status-form" onSubmit={setStatus}>
            <select name="status" aria-label="Status" defaultValue={task.status === "closed" ? "ready" : "closed"}>
              <option>draft</option>
              <option>ready</option>
              <option>closed</option>
            </select>
            <input name="outcome" placeholder="outcome or reference" aria-label="Outcome" />
            <button className="btn" disabled={!live}>
              Set status
            </button>
          </form>
        </header>
        <InstrumentTabs list={list} current={open ? open.path : null} messages={messages.length} onOpen={(path) => setParam("instrument", path)} />
        {open ? <InstrumentView key={open.path} path={open.path} revision={open.revision} task={task} state={state} /> : <Messages messages={messages} state={state} />}
      </section>
    </Workspace.Provider>
  );
}
