import { useEffect, useState, type FormEvent } from "react";
import { clock, instruments, operation, taskMessages, type Instrument, type TaskInfo, type TaskMessage } from "./api.ts";
import { InstrumentTabs, InstrumentView, Linked, Path } from "./instruments.tsx";

const audience = (message: TaskMessage) =>
  message.audience.map((a) => `${a.name} (${a.reason}, ${a.delivered ? "delivered" : "pending"})`).join(", ") || "no one (task record)";

function Messages({ task, version }: { task: TaskInfo; version: unknown }) {
  const [messages, setMessages] = useState<TaskMessage[]>([]);
  useEffect(() => {
    taskMessages(task.id).then(setMessages);
  }, [task.id, version]);
  return (
    <div className="record task-messages">
      {messages.length === 0 && <p className="empty">No messages on this task yet. What you send here is kept as the task's record.</p>}
      {messages.map((message) => {
        const source = message.kind === "notice" ? "note" : message.sender ? "peer" : "human";
        return (
          <article key={message.id} className={`entry ${source}${source === "note" ? " margin" : ""}`}>
            <div className="gutter">
              <span className="who">{message.sender ?? "human"}</span>
              <span className="when" title={message.created_at}>
                #{message.id} {clock(message.created_at)}
              </span>
            </div>
            <div className="body">
              <p className="meta">
                {message.kind}
                {message.responder && <span className="ask"> · response needed from {message.responder}</span>}
                {message.answers !== null && ` · answers request ${message.answers}`} · to {audience(message)}
              </p>
              <Linked text={message.body} />
            </div>
          </article>
        );
      })}
    </div>
  );
}

export function TaskView({ task, version, parentGoal }: { task: TaskInfo; version: unknown; parentGoal?: string }) {
  const [instrument, setInstrument] = useState<string | null>(null);
  const [list, setList] = useState<Instrument[]>([]);
  useEffect(() => {
    instruments(task.id).then(setList);
  }, [task.id, version]);
  const open = list.find((i) => i.path === instrument);

  async function setStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    if (await operation("set_task_status", { task: task.id, status: field("status"), outcome: field("outcome") || undefined })) form.reset();
  }

  return (
    <section className="place task-view">
      <header className="place-head task-bar">
        <div className="title">
          <span className="kicker">Task {task.id}</span>
          <h1>{task.goal}</h1>
          <span className={`state ${task.status}`}>{task.status}</span>
        </div>
        <p className="facts">
          <span>
            dir <Path value={task.dir} />
          </span>
          {task.parent_id !== null && <span>part of task {task.parent_id}{parentGoal && ` (${parentGoal})`}</span>}
          <span className="participants">
            {task.participants.length ? task.participants.map((p) => `${p.name}${p.focused ? " (focus)" : ""}`).join(", ") : "no participants"}
          </span>
        </p>
        <form className="actions status-form" onSubmit={setStatus}>
          <select name="status" aria-label="Status" defaultValue={task.status === "closed" ? "ready" : "closed"}>
            <option>draft</option>
            <option>ready</option>
            <option>closed</option>
          </select>
          <input name="outcome" placeholder="outcome or reference" aria-label="Outcome" />
          <button>Set status</button>
        </form>
      </header>
      <InstrumentTabs list={list} current={instrument} onOpen={setInstrument} />
      {open ? <InstrumentView key={open.path} path={open.path} revision={open.revision} task={task} version={version} /> : <Messages task={task} version={version} />}
    </section>
  );
}
