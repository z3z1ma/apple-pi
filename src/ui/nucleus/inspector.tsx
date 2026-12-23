import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { Workspace } from "../views/host.tsx";
import { useState, useEffect, useContext, useMemo } from "react";
import { type BashDetails, type HostState } from "../api.ts";
import { dollars } from "../facts.ts";
import type { Need } from "../attention.ts";
import { sharedTime } from "./bond.tsx";
import { Profile } from "./profile.tsx";
import { summary } from "../reply-summary.ts";
import { fullTime, useNow, When } from "../time.tsx";
import { working } from "./grouping.ts";
import { streamingText } from "../record-facts.ts";
import { Mark } from "../marks.tsx";
import { go, paths } from "../route.ts";
import { Icon, type Navigate } from "./controls.tsx";
import type { Agent, Edge, Scene } from "./model.ts";
import "./inspector.css";

type Contact = NonNullable<Scene["contacts"]>[number];
type Subject = { agent: Agent; state: HostState; scene: Scene };

function correspondence(agent: Agent, scene: Scene) {
  const mail = new Map<string, Contact[]>();
  for (const contact of scene.contacts ?? []) {
    const { from, to } = contact;
    if (from !== agent.name && to !== agent.name) continue;
    const name = from === agent.name ? to : from;
    const exchanges = mail.get(name) ?? [];
    exchanges.push(contact);
    mail.set(name, exchanges);
  }
  return mail;
}

// In Gravity and Constellation there isn't an Orbit ranking. Explain the
// actual line to the center there too, without guessing from proximity.
function relationToCenter(agent: Agent, scene: Scene) {
  const focus = scene.focus.name;
  const tie = scene.ties?.get(agent.id);
  if (tie) return tie.reason;
  if (agent.id === scene.focus.id) return;
  const edges = scene.edges.filter(
    ({ from, to }) => (from === agent.name && to === focus) || (from === focus && to === agent.name),
  );
  const edge = edges.find((e) => e.kind === "wait") ?? edges[0];
  return edge && describeEdge(edge, focus);
}

function describeEdge(edge: Edge, focus: string) {
  const from = edge.from === focus;
  return {
    wait: from ? `In ${focus}’s wait` : `Wait includes ${focus}`,
    message: from ? `Mail from ${focus}` : `Sent mail to ${focus}`,
    spawn: from ? `Started by ${focus}` : `Started ${focus}`,
    fork: from ? `Forked from ${focus}` : `Forked ${focus}`,
    task: edge.task ? `With ${focus} on ${edge.task}` : `Shares a task with ${focus}`,
  }[edge.kind];
}

function waits(agent: Agent, peer: Agent) {
  const waiting = agent.t.select_wait?.agents?.includes(peer.name);
  const awaited = peer.t.select_wait?.agents?.includes(agent.name);
  const labels: string[] = [];
  if (waiting) labels.push(`In ${agent.name}’s wait`);
  if (awaited) labels.push(`Wait includes ${agent.name}`);
  return labels;
}

function relationship(agent: Agent, peer: Agent, shared: number | undefined, messages: Contact[]) {
  const child = peer.parent === agent.name;
  const origin = peer.name === agent.parent;
  const labels = waits(agent, peer);
  const wait = labels.length > 0;
  if (origin) labels.push(`${agent.fork ? "Forked" : "Started"} ${agent.name}`);
  if (child) labels.push(peer.fork ? "Fork" : "Team");
  if (shared !== undefined) labels.push(`Task #${shared}`);
  if (messages.length) labels.push("Direct mail");
  return { peer, labels, messages, child, origin, shared, wait };
}
type Link = ReturnType<typeof relationship>;

// Membership is symmetric even when the inspected agent isn't the one
// focused on the task. Prefer its own focus when several tasks overlap.
function sharedTasks(agent: Agent, tasks: HostState["tasks"]) {
  const shared = new Map<string, number>();
  for (const task of tasks) {
    if (!["blocked", "ready"].includes(task.status)) continue;
    const member = task.participants.find((p) => p.id === agent.id);
    if (!member) continue;
    for (const p of task.participants) {
      if (member.focused || (p.focused && !shared.has(p.id))) shared.set(p.id, task.id);
    }
  }
  return shared;
}

function connections(agent: Agent, scene: Scene, tasks: HostState["tasks"]) {
  const mail = correspondence(agent, scene);
  const participants = sharedTasks(agent, tasks);
  const links = scene.all
    .filter((peer) => peer.id !== agent.id)
    .map((peer) => relationship(agent, peer, participants.get(peer.id), mail.get(peer.name) ?? []))
    .filter((link) => link.labels.length);
  // A peer can be a delegate, correspondent and a dependency. Keep one row and
  // surface requests and live dependencies before the rest of the roster.
  return links.sort(
    (a, b) =>
      Number(!!b.peer.needs) - Number(!!a.peer.needs) ||
      Number(!!b.wait) - Number(!!a.wait) ||
      Number(b.origin) - Number(a.origin) ||
      Number(working(b.peer)) - Number(working(a.peer)) ||
      Number(b.child) - Number(a.child) ||
      (b.peer.t.last_entry_at ?? b.peer.t.created_at).localeCompare(a.peer.t.last_entry_at ?? a.peer.t.created_at),
  );
}

function Mail({ messages, agent }: { messages: Contact[]; agent: Agent }) {
  const now = useNow();
  const times = messages.map((m) => m.at);
  const latest = Math.max(...times);
  const minutes = (now - Math.min(...times)) / 60_000;
  const span = [5, 15, 60, 360].find((n) => n >= minutes) ?? 1440;
  return (
    <div className="nu-mail">
      <small>Mail sample · {span < 60 ? `${span}m` : `${span / 60}h`}</small>
      <small>
        Latest <When at={new Date(latest).toISOString()} />
      </small>
      {["Sent", "Received"].map((label) => {
        const items = messages.filter((m) => (m.from === agent.name) === (label === "Sent"));
        return (
          <div key={label}>
            <small>
              {label} · {items.length || "—"}
            </small>
            <span aria-hidden="true">
              {items.map(({ at }, i) => (
                <i
                  key={i}
                  title={fullTime(new Date(at).toISOString())}
                  style={{ left: `${Math.max(0, Math.min(100, 100 - (100 * (now - at)) / (span * 60_000)))}%` }}
                />
              ))}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function lineType({ wait, child, origin, shared }: Link) {
  if (wait) return "wait";
  if (child || origin) return "family";
  return shared !== undefined ? "task" : "message";
}

type PeerProps = Omit<Subject, "scene"> & Navigate & { link: Link };
function Peer({ link, state, ...props }: PeerProps) {
  const [open, show] = useState(false);
  const { peer, labels } = link;
  const reason = labels.join(" · ");
  return (
    <details
      className="nu-peer"
      data-peer={peer.name}
      data-line={lineType(link)}
      onToggle={(e) => show(e.currentTarget.open)}
    >
      <summary>
        {peer.network ? <Icon name="constellation" /> : <Mark state={state} name={peer.name} size="sm" />}
        <span>
          <strong>{peer.name}</strong>
          <small title={reason}>{reason}</small>
        </span>
        <small>
          <i className="nu-dot" data-status={peer.status} />
          {peer.needs ? "Needs you" : peer.activity.split(" · ")[0]}
        </small>
        <Icon name="down" />
      </summary>
      {open && <PeerDetail link={link} {...props} />}
    </details>
  );
}

function PeerExcerpt({ peer }: { peer: Agent }) {
  const note = summary(peer.t.last_text || peer.t.purpose || "");
  if (!note) return null;
  return (
    <p className="nu-excerpt">
      <small>{peer.t.last_text ? "Latest reply" : "Instructions"} · </small>
      {note}
    </p>
  );
}

function PeerDetail({ link: { peer, messages }, agent, inspect, center }: Omit<PeerProps, "state">) {
  return (
    <div className="nu-peer-info">
      <small>{peer.activity}</small>
      <strong>{peer.task?.title || peer.t.model}</strong>
      <PeerExcerpt peer={peer} />
      {messages.length > 0 && <Mail agent={agent} messages={messages} />}
      <div className="nu-peer-actions">
        {!peer.network && (
          <button type="button" onClick={() => inspect(peer.name)}>
            Inspect {peer.name}
          </button>
        )}
        {!!messages.length && !peer.network && (
          <button type="button" onClick={() => sharedTime(peer, agent, messages[0]?.delivery?.at)}>
            Shared time
          </button>
        )}
        <button type="button" aria-label={`Center ${peer.name}`} onClick={() => center(peer.name)}>
          <Icon name="orbit" />
          {peer.network ? "Open Orbit" : "Center"}
        </button>
      </div>
    </div>
  );
}

function teamLabel(team: Link[]) {
  const active = team.filter(({ peer }) => working(peer)).length;
  const asking = team.filter(({ peer }) => peer.needs).length;
  return `Team ${team.length} · ${active} active${asking ? ` · ${asking} need${asking === 1 ? "s" : ""} you` : ""}`;
}

function Connections({ links: ranked, ...props }: Omit<Subject, "scene"> & Navigate & { links: Link[] }) {
  // Keep the roster in reading order as new entries arrive. Live activity
  // mustn't knock a row the reader has just opened out of the preview.
  const [order] = useState(() => new Map(ranked.map((l, i) => [l.peer.id, i])));
  const links = useMemo(
    () => ranked.toSorted((a, b) => (order.get(a.peer.id) ?? order.size) - (order.get(b.peer.id) ?? order.size)),
    [ranked, order],
  );
  const [expanded, show] = useState(false);
  const [teamOnly, filter] = useState(false);
  const team = links.filter((link) => link.child);
  const canFilter = team.length > 0 && team.length < links.length;
  const rows = teamOnly && canFilter ? team : links;
  const label = teamLabel(team);
  return (
    <section className="nu-crew">
      <h3>
        Connections · {links.length}
        {canFilter ? (
          <button
            type="button"
            title={teamOnly ? "Show all connections" : "Show team only"}
            aria-pressed={teamOnly}
            onClick={() => filter(!teamOnly)}
          >
            {label}
          </button>
        ) : (
          team.length > 0 && <span>{label}</span>
        )}
      </h3>
      {rows.slice(0, expanded ? rows.length : 4).map((link) => (
        <Peer key={link.peer.id} link={link} {...props} />
      ))}
      {rows.length > 4 && (
        <button type="button" aria-expanded={expanded} onClick={() => show(!expanded)}>
          {expanded ? "Show fewer" : `Show all ${rows.length} agents`}
        </button>
      )}
    </section>
  );
}

type PartialEvent = AgentSessionEvent | null | undefined;
function commandOutput(partial: PartialEvent) {
  const details =
    partial?.type === "tool_execution_update" ? (partial.partialResult?.details as BashDetails | undefined) : undefined;
  return details?.stdout || details?.stderr ? details : null;
}
function Commands({ agent, partial }: { agent: Agent; partial: PartialEvent }) {
  const output = commandOutput(partial);
  if (!agent.commands.length && !output) return null;
  return (
    <details>
      <summary>Commands{agent.commands.length ? ` · ${agent.commands.length}` : ""}</summary>
      {agent.commands.map((c) => (
        <code key={c.id}>
          {c.background ? "Monitor" : "Shell"} · {c.state}
          {"\n"}
          {c.command}
        </code>
      ))}
      {output?.stdout && <code>{output.stdout}</code>}
      {output?.stderr && <code>{output.stderr}</code>}
    </details>
  );
}

function Identity({ agent, state, scene }: Subject) {
  const { t } = agent;
  const reason = relationToCenter(agent, scene);
  return (
    <header>
      <Mark state={state} name={agent.name} size="lg" />
      <div>
        <h2>{agent.name}</h2>
        <p className="nu-doing">
          <i className="nu-dot" data-status={agent.status} />
          {agent.activity}
          {reason && ` · ${reason}`}
        </p>
      </div>
      <div className="nu-model">
        {[t.model || state.model, t.effort].filter(Boolean).join(" · ")}
        <time dateTime={t.created_at} title={fullTime(t.created_at)}>
          Started {new Date(t.created_at).toLocaleDateString()}
        </time>
      </div>
    </header>
  );
}
function Latest({ agent, partial }: { agent: Agent; partial: PartialEvent }) {
  const { t } = agent;
  const writing = streamingText(partial);
  const excerpt = summary(writing || t.last_text || "");
  if (!excerpt) return null;
  return (
    <section className="nu-latest">
      <small>
        {writing ? "Writing" : "Latest reply"}
        {!writing && t.last_text_at && (
          <>
            {" "}
            · <When at={t.last_text_at} />
          </>
        )}
      </small>
      <p className="nu-excerpt">{excerpt}</p>
    </section>
  );
}
function Work({ agent, partial, needs }: { agent: Agent; partial: PartialEvent; needs: Need[] }) {
  const { t, task } = agent;
  return (
    <div className="nu-work">
      {needs.map((need) => (
        <button type="button" className="nu-link nu-request" key={need.key} onClick={need.act}>
          <span>
            <strong>Needs you · {need.kind}</strong>
            <span className="nu-excerpt">{summary(need.what) || need.detail}</span>
          </span>
          <Icon name="record" />
        </button>
      ))}
      {task && (
        <button type="button" className="nu-link nu-task" onClick={() => go(paths.task(task.id))}>
          <span>
            <small>
              Focused task · #{task.id} · {task.status}
            </small>
            <strong>{task.title}</strong>
            {task.blocked_reason && <span className="nu-blocked">Blocked · {task.blocked_reason}</span>}
          </span>
          <Icon name="record" />
        </button>
      )}
      <Commands agent={agent} partial={partial} />
      <Latest agent={agent} partial={partial} />
      {t.started_by && t.purpose && (
        <details>
          <summary>Original instructions</summary>
          <p>{t.purpose}</p>
        </details>
      )}
    </div>
  );
}

export function Inspector({
  agent,
  needs,
  scene,
  state,
  partial,
  center,
  inspect,
  chat,
}: Subject & Navigate & { needs: Need[]; partial: PartialEvent; chat: (agent: Agent, beside: boolean) => void }) {
  const { focusComposer } = useContext(Workspace);
  const links = useMemo(() => connections(agent, scene, state.tasks), [agent, scene, state.tasks]);
  return (
    <aside className="nu-panel nu-article" aria-label={`Inspecting ${agent.name}`}>
      <div className="nu-panel-content nu-pages" tabIndex={0}>
        <Identity agent={agent} state={state} scene={scene} />
        <div className="nu-overview">
          <Work agent={agent} partial={partial} needs={needs} />
          {!!links.length && (
            <Connections links={links} agent={agent} state={state} inspect={inspect} center={center} />
          )}
        </div>
        <Profile t={agent.t} />
      </div>
      <footer>
        <button type="button" aria-label={`Write to ${agent.name}`} onClick={focusComposer}>
          Write ↓
        </button>
        {scene.focus.id !== agent.id && (
          <button type="button" aria-label={`Center ${agent.name}`} onClick={() => center(agent.name)}>
            <Icon name="orbit" />
            Center
          </button>
        )}
        <button
          type="button"
          className="deck-open"
          title="Open conversation · Shift-click to split"
          onClick={(e) => chat(agent, e.shiftKey)}
        >
          Open conversation
          <Icon name="record" />
        </button>
      </footer>
    </aside>
  );
}

// Let brief cursor passes go by without mounting a live preview. Render plain
// text here: a preview should never mount rich message widgets under the pointer.
export function Peek({
  agent,
  partial,
  scene,
}: {
  scene: Scene;
  agent: Agent;
  partial: AgentSessionEvent | null | undefined;
}) {
  const [shown, set] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => set(true), 330);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  const reason = relationToCenter(agent, scene);
  const tail = previewText(partial, agent);
  return (
    <div className="nu-peek" aria-hidden="true">
      <div>
        <strong>
          <i className="nu-dot" data-status={agent.status} />
          {agent.name}
        </strong>
        <small>{agent.network ? "Open Orbit ↗" : dollars(agent.t.cost)}</small>
      </div>
      <small>{agent.activity}</small>
      {reason && <p className="nu-peek-reason">{reason}</p>}
      {tail && !reason?.includes(tail) && <p>{tail}</p>}
    </div>
  );
}

function previewText(partial: AgentSessionEvent | null | undefined, agent: Agent) {
  return summary(
    agent.task?.blocked_reason ||
      agent.task?.title ||
      streamingText(partial) ||
      agent.t.last_text ||
      agent.t.purpose ||
      "",
  );
}
