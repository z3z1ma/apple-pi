import { useContext, useLayoutEffect, useState } from "react";
import type { TeamReceipt, TeamHost, TeamMessage, TeamSnapshot, TeamTask } from "../core/team.ts";
import type { HostState } from "./api.ts";
import { TeamOrigin, TeamReference } from "./team-reference.tsx";
import { Copy } from "./controls.tsx";
import { Mark, HumanMark } from "./marks.tsx";
import { go, paths } from "./route.ts";
import { Live, When } from "./time.tsx";
import { useTeam, useTeamSubmit, type Submit } from "./team-actions.ts";
import { TeamForm, type Compose } from "./team-form.tsx";
import "./team.css";

type Directory = Map<string, string>;
type Choose = (mode: Compose, retainSelect?: boolean) => void;

function directory(data: TeamSnapshot) {
  const names: Directory = new Map();
  for (const person of data.people) names.set(`person:${person.id}`, `${person.name} · ${person.id}`);
  for (const host of data.hosts) {
    for (const agent of host.agents) names.set(`${host.id}/${agent.id}`, `${agent.name} · ${host.id}`);
  }
  return names;
}

function Peers({ host, viewer, choose }: { host: TeamHost; viewer: string; choose: Choose }) {
  return (
    <section className="team-host">
      <div className="team-line">
        <strong>{host.name}</strong>
        <span className="team-state" data-online={host.online}>
          {host.online ? "Online" : "Offline"}
        </span>
      </div>
      <p className="team-note">
        {host.id} · owned by {host.owner}
      </p>
      {!host.online && (
        <p className="team-note">
          {host.lastSeen ? (
            <>
              Last seen <When at={new Date(host.lastSeen).toISOString()} />
            </>
          ) : (
            "Not connected yet"
          )}
        </p>
      )}
      {host.agents.map((agent) => {
        const address = `${host.id}/${agent.id}`;
        return (
          <button
            key={address}
            className="team-row"
            title={address}
            onClick={() => choose({ kind: "send", to: address })}
          >
            <Mark name={agent.name} id={address} size="sm" />
            {agent.name}
            <span className="team-note">{host.online ? agent.state : `last: ${agent.state}`}</span>
          </button>
        );
      })}
      {host.owner === viewer && host.allowStart && (
        <button className="btn small" disabled={!host.online} onClick={() => choose({ kind: "start", host: host.id })}>
          Start agent on {host.id}
        </button>
      )}
    </section>
  );
}

function Sidebar({ data, taskId, choose }: { data: TeamSnapshot; taskId: string | undefined; choose: Choose }) {
  return (
    <nav className="team-nav" aria-label="Team directory">
      <button className="team-row" aria-current={!taskId} onClick={() => go(paths.team())}>
        All messages
      </button>
      <div className="team-line">
        <h2 className="label">Shared tasks</h2>
        <button className="btn small" onClick={() => choose({ kind: "task" })}>
          New task
        </button>
      </div>
      {data.tasks.map((task) => (
        <button
          className="team-row"
          key={task.id}
          aria-current={task.id === taskId}
          title={task.id}
          onClick={() => go(paths.team(task.id))}
        >
          {task.title}
          {task.closed && <span className="team-note">Closed</span>}
        </button>
      ))}
      <h2 className="label">People</h2>
      {data.people.map((person) => (
        <button
          key={person.id}
          className="team-row"
          onClick={() => choose({ kind: "send", to: `person:${person.id}` })}
        >
          <HumanMark size="xs" />
          {person.name}
          <span className="team-note">{person.id}</span>
        </button>
      ))}
      <h2 className="label">Hosts & agents</h2>
      {!data.hosts.length && <p className="team-note">No hosts connected.</p>}
      {data.hosts.map((host) => (
        <Peers key={host.id} host={host} viewer={data.viewer.owner} choose={choose} />
      ))}
    </nav>
  );
}

function TaskHeading({
  task,
  names,
  viewer,
  submit,
}: {
  task: TeamTask;
  names: Directory;
  viewer: string;
  submit: Submit;
}) {
  const joined = task.members.includes(viewer);
  const change = (kind: "join" | "leave" | "close" | "reopen") =>
    submit({ kind, task: task.id, revision: task.revision });
  return (
    <header className="team-task">
      <div className="team-line">
        <h2>{task.title}</h2>
        {!task.closed && (
          <button className="btn small" onClick={() => change(joined ? "leave" : "join")}>
            {joined ? "Leave" : "Join"}
          </button>
        )}
        <button className="btn small" onClick={() => change(task.closed ? "reopen" : "close")}>
          {task.closed ? "Reopen" : "Close task"}
        </button>
      </div>
      <p className="team-note">
        {task.closed ? "Closed" : "Shared task"} · {task.id} <Copy value={task.id} />
      </p>
      {task.body && <p className="team-text">{task.body}</p>}
      <p className="team-note">
        Members:{" "}
        {task.members.map((member) => (
          <span key={member} title={member}>
            {names.get(member) ?? member}{" "}
          </span>
        ))}
        {!task.members.length && "None"}
      </p>
    </header>
  );
}

function Delivery({ item }: { item: TeamReceipt }) {
  return (
    <p className="team-note" data-failed={item.status === "failed"}>
      {item.target} · {item.status} {item.error} · delivery {item.id}{" "}
      {item.created && (
        <>
          · Created {item.created} <Copy value={item.created} />
        </>
      )}
    </p>
  );
}

function Evidence({ message }: { message: TeamMessage }) {
  const artifact = message.artifact;
  return (
    <>
      {Array.from(new Set(message.refs), (ref) => (
        <TeamReference key={ref} value={ref} />
      ))}
      {artifact && (
        <details className="team-artifact">
          <summary>Published text · {artifact.name}</summary>
          <Copy value={artifact.text} label="Copy published text" />
          <pre>{artifact.text}</pre>
        </details>
      )}
    </>
  );
}

function RequestLine({
  item,
  viewer,
  choose,
  names,
}: {
  item: TeamMessage;
  viewer: string;
  choose: Choose;
  names: Directory;
}) {
  if (item.answers) return <p className="team-note">Answer to {item.answers}</p>;
  if (!item.request) return null;
  return (
    <div className="team-line team-note">
      Request for {names.get(item.request) ?? item.request} ·{" "}
      {item.answeredBy ? `Answered by message ${item.answeredBy}` : "Open"}
      {!item.answeredBy && item.request === viewer && (
        <button className="btn small" onClick={() => choose({ kind: "reply", message: item })}>
          Answer
        </button>
      )}
    </div>
  );
}

function Letter({
  item,
  data,
  names,
  choose,
}: {
  item: TeamMessage;
  data: TeamSnapshot;
  names: Directory;
  choose: Choose;
}) {
  const task = data.tasks.find((t) => t.id === item.task);
  const sender = item.from;
  return (
    <article className="team-letter">
      <div className="team-line">
        {sender.address.startsWith("person:") ? (
          <HumanMark size="xs" />
        ) : (
          <Mark name={sender.name} id={sender.address} size="sm" />
        )}
        <strong>{sender.name}</strong>
        <span className="team-note">{sender.address}</span>
        {task && (
          <button className="link" onClick={() => go(paths.team(task.id))}>
            {task.title}
          </button>
        )}
        <When at={new Date(item.at).toISOString()} />
      </div>
      <p className="team-note">
        {item.to.length ? `To ${item.to.map((address) => names.get(address) ?? address).join(", ")}` : "Task post"}
      </p>
      <p className="team-text">{item.message}</p>
      <Evidence message={item} />
      <RequestLine item={item} choose={choose} viewer={data.viewer.address} names={names} />
      {data.deliveries
        .filter((d) => d.message?.id === item.id)
        .map((d) => (
          <Delivery key={d.id} item={d} />
        ))}
      <details className="team-note">
        <summary>Recorded · {item.id}</summary>From {sender.address} · owner {sender.owner}
        <br />
        To {item.to.join(", ") || "task only"}
      </details>
    </article>
  );
}

function Activity({
  data,
  task,
  names,
  choose,
}: {
  data: TeamSnapshot;
  task: TeamTask | undefined;
  names: Directory;
  choose: Choose;
}) {
  const [requests, setRequests] = useState(false);
  const messages = data.messages.filter((m) => !task || m.task === task.id).sort((a, b) => b.at - a.at);
  const pending = messages.filter((m) => m.request === data.viewer.address && !m.answeredBy);
  const starts = data.deliveries.filter((d) => d.start).reverse();
  const showing = requests ? pending : messages;
  return (
    <>
      {starts.length > 0 && (
        <details className="team-starts" open>
          <summary>Agent starts · {starts.length}</summary>
          {starts.map((item) => (
            <div key={item.id}>
              <b>{item.start?.name ?? "New agent"}</b> · {item.start?.cwd} · {item.from.name} ({item.from.address})
              <Delivery item={item} />
            </div>
          ))}
        </details>
      )}
      <div className="team-line">
        <h2 className="label">Recent messages</h2>
        <button className="btn small" aria-pressed={requests} onClick={() => setRequests(!requests)}>
          Requests for me · {pending.length}
        </button>
      </div>
      {!showing.length && (
        <p className="team-note">{requests ? "No open requests for you." : "No recent messages here."}</p>
      )}
      {showing.map((item) => (
        <Letter key={item.id} item={item} data={data} choose={choose} names={names} />
      ))}
    </>
  );
}

function Conversation({
  data,
  taskId,
  refresh,
}: {
  data: TeamSnapshot;
  taskId: string | undefined;
  refresh: () => void;
}) {
  const task = data.tasks.find((t) => t.id === taskId);
  const [selection, setSelection] = useState<{ mode: Compose; focus?: string }>({ mode: { kind: "send" } });
  const { mode } = selection;
  const choose: Choose = (mode, retainSelect) => {
    setSelection({
      mode,
      focus: retainSelect ? ".team-form select" : ".team-form input:not([type=checkbox]), .team-form textarea",
    });
  };
  // Focus the newly keyed form before paint, never after the user can move to another field.
  useLayoutEffect(() => {
    if (selection.focus) document.querySelector<HTMLElement>(selection.focus)?.focus();
  }, [selection]);
  const { submit, receipt, failure, sending } = useTeamSubmit(refresh);
  const names = directory(data);
  const scope = JSON.stringify([data.viewer.address, taskId, mode.kind === "reply" ? mode.message.id : mode]);
  return (
    <div className="team-columns">
      <Sidebar data={data} taskId={taskId} choose={choose} />
      <section className="team-stream">
        {taskId && !task ? (
          <p role="alert">Shared task unavailable: {taskId}</p>
        ) : (
          <>
            <fieldset disabled={sending}>
              {task && <TaskHeading task={task} names={names} viewer={data.viewer.address} submit={submit} />}
              <TeamForm
                key={scope}
                scope={scope}
                mode={mode}
                choose={choose}
                task={task}
                names={names}
                submit={submit}
              />
            </fieldset>
            {sending && <p role="status">Sending…</p>}
            {failure && (
              <p role="alert">{failure} Check activity before editing. Retry unchanged to reuse the request ID.</p>
            )}
            {receipt && <p role="status">{receipt}</p>}
            <Activity data={data} task={task} names={names} choose={choose} />
          </>
        )}
      </section>
    </div>
  );
}

export function Team({ taskId, state }: { taskId: string | undefined; state: HostState }) {
  const live = useContext(Live);
  const { data, error, refresh } = useTeam(taskId);
  return (
    <section className="team-page" aria-label="Team">
      <header className="team-line">
        <h1>Team</h1>
        {data && (
          <span>
            {data.viewer.name} · {data.viewer.address}
          </span>
        )}
        <span className="team-note">Visible to the team · not private</span>
        <button className="btn small" onClick={refresh}>
          Refresh
        </button>
      </header>
      {error && (
        <p role="alert">
          Team unavailable. {data && "Showing last known activity."} {error}
        </p>
      )}
      {data ? (
        <TeamOrigin.Provider
          value={
            live && !error && data.hosts.some((h) => h.id === state.teamHost && h.installation) ? state : undefined
          }
        >
          <Conversation key={data.viewer.address} data={data} taskId={taskId} refresh={refresh} />
        </TeamOrigin.Provider>
      ) : (
        !error && <p className="empty">Connecting to team…</p>
      )}
    </section>
  );
}
