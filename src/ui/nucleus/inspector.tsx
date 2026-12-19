import { BriefPreview } from "../briefing.tsx";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { useState, useEffect } from "react";
import { message, type MessageRecord, type BashDetails, type HostState } from "../api.ts";
import { contextOf, dollars, tokens } from "../facts.ts";
import type { Need } from "../attention.ts";
import { personAddress, session } from "../identity.ts";
import { summary } from "../reply-summary.ts";
import { When } from "../time.tsx";
import { working } from "./grouping.ts";
import { streamingText } from "../record-facts.ts";
import { Mark } from "../marks.tsx";
import { go, paths } from "../route.ts";
import { Icon, type Navigate } from "./controls.tsx";
import type { Agent, Scene } from "./model.ts";

function Stats({ agent }: { agent: Agent }) {
  const { t } = agent;
  const context = contextOf(t.inference?.readings ?? "");
  return (
    <dl className="factgrid">
      <div>
        <dt>Cost</dt>
        <dd>{dollars(t.cost)}</dd>
      </div>
      {context && (
        <div>
          <dt>Context</dt>
          <dd>
            {tokens(context.used)} / {tokens(context.window)}
          </dd>
        </div>
      )}
    </dl>
  );
}
function Connections({ agent, scene, center }: { agent: Agent; scene: Scene; center: Navigate["center"] }) {
  const parent = scene.all.find((a) => a.name === agent.parent);
  const waits = new Set(agent.t.select_wait?.agents);
  return (
    <>
      {parent && (
        <button type="button" className="nu-link" onClick={() => center(parent.name)}>
          {agent.fork ? "Forked" : "Started"} by {parent.name}
          <Icon name="up" />
        </button>
      )}
      {scene.all
        .filter((a) => waits.has(a.name))
        .map((e) => (
          <button key={e.id} type="button" className="nu-link" onClick={() => center(e.name)}>
            Waiting on {e.name}
            <Icon name="orbit" />
          </button>
        ))}
    </>
  );
}
function Crew({ agent, scene, inspect }: { agent: Agent; scene: Scene; inspect: Navigate["inspect"] }) {
  const [expanded, setExpanded] = useState(false);
  const members = scene.all
    .filter((a) => a.parent === agent.name)
    .sort(
      (a, b) =>
        Number(!!b.needs) - Number(!!a.needs) ||
        Number(working(b)) - Number(working(a)) ||
        (b.t.last_entry_at ?? b.t.created_at).localeCompare(a.t.last_entry_at ?? a.t.created_at),
    );
  if (!members.length) return null;
  const asking = members.filter((a) => a.needs).length;
  return (
    <section className="nu-crew">
      <h3>
        Team · {members.length}
        <span>
          {members.filter(working).length} active{asking ? ` · ${asking} need${asking === 1 ? "s" : ""} you` : ""}
        </span>
      </h3>
      {members.slice(0, expanded ? members.length : 3).map((a) => (
        <button type="button" key={a.id} onClick={() => inspect(a.name)}>
          <i className="nu-dot" data-status={a.status} />
          <span>
            <strong>{a.name}</strong>
            <small>{previewText(null, a)}</small>
          </span>
          <small>{a.needs ? "Needs you" : a.activity.split(" · ")[0]}</small>
        </button>
      ))}
      {members.length > 3 && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show fewer" : `Show all ${members.length} agents`}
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

function latestMail(state: HostState, agent: Agent) {
  const me = session()?.person.id;
  const note = state.humanMail?.find(
    (m) =>
      m.sender === agent.name &&
      !m.is_request &&
      m.created_at >= agent.t.created_at &&
      (m.recipients.includes("human") || (me && m.recipients.includes(personAddress(me)))),
  );
  const sent = agent.t.lastSent?.[me ?? "solo"];
  return { note, sent: typeof sent === "number" ? sent : undefined };
}
function Excerpt({ text }: { text: string }) {
  return <p className="nu-excerpt">{summary(text) || "Open Record for the full text."}</p>;
}
function YourMessage({ id }: { id: number }) {
  const [sent, setSent] = useState<MessageRecord>();
  useEffect(() => {
    let active = true;
    message(id).then(
      (row) => active && setSent(row),
      () => {},
    );
    return () => {
      active = false;
    };
  }, [id]);
  if (sent?.id !== id) return null;
  return (
    <section>
      <h3>
        Your last message <When at={sent.created_at} />
      </h3>
      <Excerpt text={sent.body} />
    </section>
  );
}

function LastReply({ live, t }: { live: ReturnType<typeof streamingText>; t: Agent["t"] }) {
  const reply = live || t.last_text;
  if (!reply) return null;
  return (
    <section>
      <h3>
        {live ? "Writing now" : "Last reply"}
        {!live && t.last_text_at && <When at={t.last_text_at} />}
      </h3>
      <Excerpt text={reply} />
    </section>
  );
}

function Assignment({ agent }: { agent: Agent }) {
  const { task, t } = agent;
  if (task || t.briefing || !t.purpose) return null;
  return (
    <section>
      <h3>Assignment</h3>
      <Excerpt text={t.purpose} />
    </section>
  );
}

function Exchange({ agent, partial, state }: { agent: Agent; partial: PartialEvent; state: HostState }) {
  const { t } = agent;
  const live = streamingText(partial);
  const reply = live || t.last_text;
  const { sent, note } = latestMail(state, agent);
  if (!reply && !sent && !note) return <Assignment agent={agent} />;
  return (
    <>
      <LastReply live={live} t={t} />
      {sent && <YourMessage id={sent} />}
      {note && note.body !== reply && (
        <section>
          <h3>
            Message to you <When at={note.created_at} />
          </h3>
          <Excerpt text={note.body} />
        </section>
      )}
    </>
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
}: { agent: Agent; scene: Scene; state: HostState; needs: Need[]; partial: PartialEvent } & Navigate) {
  const { t, task } = agent;
  return (
    <aside className="nu-panel" aria-label={`Inspecting ${agent.name}`}>
      <header className="panel-h">
        <Mark state={state} name={agent.name} size="xs" />
        <h2 className="panel-title">{agent.name}</h2>
        <button
          type="button"
          className="btn nu-tool"
          aria-label="Close inspector"
          title="Close inspector · Esc"
          onClick={() => inspect(null)}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="nu-panel-content">
        {needs.map((need) => (
          <button type="button" className="nu-link nu-request" key={need.key} onClick={need.act}>
            <span>
              <strong>Needs you · {need.kind}</strong>
              <span className="nu-excerpt">{summary(need.what) || need.detail}</span>
            </span>
            <Icon name="record" />
          </button>
        ))}
        <p className="nu-doing">
          <i className="nu-dot" data-status={agent.status} />
          {agent.activity}
          {scene.ties?.get(agent.id) && <small> · {scene.ties.get(agent.id)?.reason}</small>}
        </p>
        <Exchange agent={agent} partial={partial} state={state} />
        {task && (
          <button type="button" className="nu-link nu-task" onClick={() => go(paths.task(task.id))}>
            <span>
              <small>Task {task.id}</small>
              <strong>{task.title}</strong>
              {task.blocked_reason && <span className="nu-blocked">Blocked · {task.blocked_reason}</span>}
            </span>
            <Icon name="record" />
          </button>
        )}
        <BriefPreview agent={t} />
        <Connections agent={agent} scene={scene} center={center} />
        <Crew agent={agent} scene={scene} inspect={inspect} />
        <Commands agent={agent} partial={partial} />
        {t.purpose && (
          <details>
            <summary>Original instructions</summary>
            <p>{t.purpose}</p>
          </details>
        )}
        <Stats agent={agent} />
        <p className="nu-model">{[t.model || state.model, t.effort].filter(Boolean).join(" · ")}</p>
      </div>
      <footer>
        {scene.focus.id !== agent.id && (
          <button type="button" className="btn" onClick={() => center(agent.name)}>
            <Icon name="orbit" />
            Center
          </button>
        )}
        <button type="button" className="btn primary" onClick={() => go(paths.trajectory(agent.id))}>
          Record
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
  const reason = scene.ties?.get(agent.id)?.reason;
  const tail = previewText(partial, agent);
  return (
    <div className="nu-peek" aria-hidden="true">
      <div>
        <strong>{agent.name}</strong>
        <small>{dollars(agent.t.cost)}</small>
      </div>
      <small>{agent.activity}</small>
      {reason && <p>{reason}</p>}
      {tail && <p>{tail.slice(0, 180)}</p>}
    </div>
  );
}

function previewText(partial: AgentSessionEvent | null | undefined, agent: Agent) {
  return summary(
    agent.t.briefing?.text ||
      agent.task?.blocked_reason ||
      agent.task?.title ||
      streamingText(partial) ||
      agent.t.last_text ||
      agent.t.purpose ||
      "",
  );
}
