import { useEffect, useState, type FormEvent } from "react";
import { clock, instruments, operation, taskMessages, type Instrument, type TaskInfo, type TaskMessage } from "./api.ts";
import { InstrumentTabs, InstrumentView, Linked, Path } from "./instruments.tsx";
import { setParam } from "./route.ts";
import "./tasks.css";

const audience = (message: TaskMessage) =>
  message.audience.map((a) => `${a.name} (${a.reason}, ${a.delivered ? "delivered" : "pending"})`).join(", ") || "no one (task record)";

function Messages({ task, version }: { task: TaskInfo; version: unknown }) {
  const [messages, setMessages] = useState<TaskMessage[]>([]);
  useEffect(() => {
    taskMessages(task.id).then(setMessages);
  }, [task.id, version]);
  return (
    <div className="doc task-messages">
      {messages.length === 0 && <p className="empty">No messages on this task yet. What you send here is kept as the task's record.</p>}
      {messages.map((message) => {
        const source = message.kind === "notice" ? "note" : message.sender ? "peer" : "human";
        return (
          <article key={message.id} className={`entry ${source}`}>
            <div className="mg">
              <b>m{message.id}</b>
              {clock(message.created_at)}
              <br />
              {message.kind}
            </div>
            <div className="bd">
              <p className="tool-line delivery">
                <span className="dot hollow" />
                {message.sender ?? "you"} → {audience(message)}
                {message.responder && <span> · response needed from {message.responder}</span>}
                {message.answers !== null && <span> · answers request {message.answers}</span>}
              </p>
              {source === "note" ? <p className="host-note">{message.body}</p> : <div className="said"><Linked text={message.body} /></div>}
            </div>
          </article>
        );
      })}
    </div>
  );
}

export function TaskView({ task, version, parentGoal, instrument }: { task: TaskInfo; version: unknown; parentGoal?: string; instrument: string | null }) {
  const setInstrument = (path: string | null) => setParam("instrument", path);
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
    <section className="task-view">
      <header className="viewhead task-bar">
        <div className="titles">
        <p className="fact-line">
          <span>task {task.id}</span>
          <span className={`status ${task.status}`}>{task.status}</span>
        </p>
        <h1>{task.goal}</h1>
        <p className="fact-line">
          <span className="dir">
            dir <Path value={task.dir} />
          </span>
          {task.parent_id !== null && <span>part of task {task.parent_id}{parentGoal && ` (${parentGoal})`}</span>}
          <span className="participants">
            {task.participants.length ? task.participants.map((p) => `${p.name}${p.focused ? " (focus)" : ""}`).join(", ") : "no participants"}
          </span>
        </p>
        </div>
        <form className="actions status-form" onSubmit={setStatus}>
          <select name="status" aria-label="Status" defaultValue={task.status === "closed" ? "ready" : "closed"}>
            <option>draft</option>
            <option>ready</option>
            <option>closed</option>
          </select>
          <input name="outcome" placeholder="outcome or reference" aria-label="Outcome" />
          <button className="btn">Set status</button>
        </form>
      </header>
      <InstrumentTabs list={list} current={instrument} onOpen={setInstrument} />
      {open ? <InstrumentView key={open.path} path={open.path} revision={open.revision} task={task} version={version} /> : <Messages task={task} version={version} />}
    </section>
  );
}
