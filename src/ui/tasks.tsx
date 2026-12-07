import { useContext, useEffect, useId, useState } from "react";
import { clock, instruments, operation, taskMessages, taskSummary, type HostState, type Instrument, type TaskInfo, type TaskMessage, type TaskSummary } from "./api.ts";
import { InstrumentTabs, InstrumentView, Linked, Path, taskHome, Workspace } from "./instruments.tsx";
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
      {messages.length === 0 && <p className="empty">No messages yet</p>}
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

// One control sets the task's state. Closing asks for the outcome, filled with the obvious one.
function StatusControl({ task }: { task: TaskInfo }) {
  const live = useContext(Live);
  const [closing, setClosing] = useState(false);
  const [outcome, setOutcome] = useState("Closed by the human");
  const set = (status: string, outcome?: string) => operation("set_task_status", { task: task.id, status, outcome });
  if (closing)
    return (
      <form
        className="actions status-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await set("closed", outcome.trim())) setClosing(false);
        }}
      >
        <input name="outcome" aria-label="Outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} autoFocus />
        <button className="btn primary" disabled={!live || !outcome.trim()}>
          Close
        </button>
        <button type="button" className="link" onClick={() => setClosing(false)}>
          Keep {task.status}
        </button>
      </form>
    );
  return (
    <form className="actions status-form" onSubmit={(event) => event.preventDefault()}>
      <select name="status" aria-label="State" value={task.status} disabled={!live} onChange={(e) => (e.target.value === "closed" ? setClosing(true) : set(e.target.value))}>
        {STATUSES.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
    </form>
  );
}

// A task's id, directory and counts, one step away.
function TaskDetail({ task, messages, files }: { task: TaskInfo; messages: number; files?: number }) {
  const id = `task-${useId()}`;
  return (
    <>
      <button className="btn small view-info" popoverTarget={id} aria-label={`About task ${task.id}`} title="About this task">
        i
      </button>
      <div popover="auto" id={id} className="view-info-layer">
        <dl className="view-facts-host">
          <div>
            <dt className="label">task</dt> <dd>{task.id}</dd>
          </div>
          <div>
            <dt className="label">dir</dt>{" "}
            <dd>
              <Path value={task.dir} />
            </dd>
          </div>
          <div>
            <dt className="label">record</dt>{" "}
            <dd>
              {messages} messages · {files ?? "…"} files
            </dd>
          </div>
        </dl>
      </div>
    </>
  );
}

export function TaskView({ task, version: state, parentGoal, instrument }: { task: TaskInfo; version?: HostState; parentGoal?: string; instrument: string | null }) {
  const workspace = useContext(Workspace);
  const [list, setList] = useState<Instrument[] | null>(null);
  const [messages, setMessages] = useState<TaskMessage[]>([]);
  const [summary, setSummary] = useState<TaskSummary>();
  useEffect(() => {
    instruments(task.id).then(setList, () => {});
    taskMessages(task.id).then(setMessages, () => {});
    taskSummary(task.id).then(setSummary, () => {});
  }, [task.id, state]);
  const open = list?.find((i) => i.path === instrument);
  const here = { ...workspace, open: (ref: string) => (/^(file|entry|message):/.test(ref) ? setParam("panel", ref) : workspace.open(ref)) };

  const [name, ...rest] = task.goal.split("\n");
  const tabs = <InstrumentTabs list={list ?? []} task={task} current={open ? open.path : null} messages={messages.length} onOpen={(path) => setParam("instrument", path)} />;

  // A view is a page of its own under the task's tabs.
  if (instrument !== null && !list) return null;
  if (open)
    return (
      <Workspace.Provider value={here}>
        <InstrumentView key={open.path} path={open.path} revision={open.revision} home={taskHome(task)} state={state} finished={task.status === "closed"} tabs={tabs} />
      </Workspace.Provider>
    );
  return (
    <Workspace.Provider value={here}>
      <section className="task-view">
        <header className="viewhead task-bar">
          <div className="titles">
            {(statusFact(summary) || parentGoal) && (
              <p className="fact-line">
                {statusFact(summary) && <span className="status-fact">{statusFact(summary)}</span>}
                {parentGoal && <span>part of {parentGoal.split("\n")[0]}</span>}
              </p>
            )}
            <h1>{name}</h1>
            {rest.join("\n").trim() && <p className="task-goal">{rest.join("\n").trim()}</p>}
            <dl className="task-facts">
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
          <span className="task-controls">
            <StatusControl key={`${task.id}:${task.status}`} task={task} />
            <TaskDetail task={task} messages={messages.length} files={summary?.files} />
          </span>
        </header>
        {tabs}
        <Messages messages={messages} state={state} />
      </section>
    </Workspace.Provider>
  );
}

export { Messages };
