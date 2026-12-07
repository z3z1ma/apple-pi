import { useContext, useEffect, useState } from "react";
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
        const printed = message.kind !== "message";
        return (
          <article key={message.id} id={`m${message.id}`} className="task-message" style={message.sender ? agentStyle(state, message.sender) : undefined}>
            <div className="mg">
              <b>m{message.id}</b>
              {clock(message.created_at)}
              {message.kind !== "message" && <span className="kind">{message.kind}</span>}
            </div>
            <div className="bd">
              <p className="author">
                {message.sender ? <Mark state={state} name={message.sender} size="xs" /> : message.kind === "message" && <span className="you-mark" aria-hidden="true" />}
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
                <div className="said">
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

const STATUSES = ["draft", "ready", "closed"];

// Starts at the task's status and sends nothing until the status or the outcome changes.
function StatusForm({ task }: { task: TaskInfo }) {
  const live = useContext(Live);
  const [status, setStatus] = useState(task.status);
  const [outcome, setOutcome] = useState("");
  const changed = status !== task.status || outcome.trim() !== "";
  return (
    <form
      className="actions status-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (await operation("set_task_status", { task: task.id, status, outcome: outcome.trim() || undefined })) setOutcome("");
      }}
    >
      <select name="status" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as TaskInfo["status"])}>
        {STATUSES.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <input name="outcome" placeholder="outcome or reference" aria-label="Outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} />
      <button className="btn" disabled={!live || !changed}>
        Set status
      </button>
    </form>
  );
}

export function TaskView({ task, version: state, parentGoal, instrument }: { task: TaskInfo; version?: HostState; parentGoal?: string; instrument: string | null }) {
  const workspace = useContext(Workspace);
  const [list, setList] = useState<Instrument[]>([]);
  const [messages, setMessages] = useState<TaskMessage[]>([]);
  const [summary, setSummary] = useState<TaskSummary>();
  useEffect(() => {
    instruments(task.id).then(setList, () => {});
    taskMessages(task.id).then(setMessages, () => {});
    taskSummary(task.id).then(setSummary, () => {});
  }, [task.id, state]);
  const open = list.find((i) => i.path === instrument);

  return (
    <Workspace.Provider value={{ ...workspace, open: (ref) => (/^(file|entry|message):/.test(ref) ? setParam("panel", ref) : workspace.open(ref)) }}>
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
            <dl className="task-facts">
              <div className="dir">
                <dt className="label">dir</dt> <dd><Path value={task.dir} /></dd>
              </div>
              <div>
                <dt className="label">record</dt>{" "}
                <dd>
                  <b>{messages.length}</b> messages · <b>{summary ? summary.files : "…"}</b> files
                </dd>
              </div>
              <div className="participants">
                <dt className="label">on it</dt>{" "}
                <dd>
                  {task.participants.length === 0 && <span className="nobody">nobody</span>}
                  {task.participants.map((p) => (
                    <span key={p.id} className="participant" style={agentStyle(state, p.name)}>
                      <Mark state={state} name={p.name} size="xs" />
                      <b>{p.name}</b>
                      {p.focused ? <span className="focus">focus</span> : null}
                    </span>
                  ))}
                </dd>
              </div>
            </dl>
          </div>
          <StatusForm key={`${task.id}:${task.status}`} task={task} />
        </header>
        <InstrumentTabs list={list} current={open ? open.path : null} messages={messages.length} onOpen={(path) => setParam("instrument", path)} />
        {open ? <InstrumentView key={open.path} path={open.path} revision={open.revision} task={task} state={state} finished={task.status === "closed"} /> : <Messages messages={messages} state={state} />}
      </section>
    </Workspace.Provider>
  );
}

export { Messages };
