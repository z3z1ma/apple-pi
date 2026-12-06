import { useEffect, useState, type FormEvent } from "react";
import type { HostState } from "../host.ts";
import { clock, get, post } from "./api.ts";
import { InstrumentTabs, InstrumentView, Linked, Path } from "./instruments.tsx";

type TaskInfo = HostState["tasks"][number];
type Message = { id: number; kind: string; sender: string | null; responder: string | null; answers: number | null; audience: string | null; body: string; created_at: string };

// The host lists each recipient as name:reason:delivery.
const audience = (value: string) =>
  value
    .split(", ")
    .map((item) => {
      const [name, reason, delivery] = item.split(":");
      return delivery ? `${name} (${reason}, ${delivery})` : item;
    })
    .join(", ");

function Messages({ task, version }: { task: TaskInfo; version: unknown }) {
  const [messages, setMessages] = useState<Message[]>([]);
  useEffect(() => {
    get<Message[]>(`/api/tasks/${task.id}/messages`).then(setMessages);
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
                {message.answers !== null && ` · answers request ${message.answers}`} · to {message.audience ? audience(message.audience) : "no one (task record)"}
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

  async function setStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    if (await post(`/api/tasks/${task.id}/status`, { status: field("status"), outcome: field("outcome") })) form.reset();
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
      <InstrumentTabs task={task} version={version} current={instrument} onOpen={setInstrument} />
      {instrument ? <InstrumentView key={instrument} path={instrument} task={task} version={version} /> : <Messages task={task} version={version} />}
    </section>
  );
}
