import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { Workspace } from "../views/host.tsx";
import { useState, useEffect, useContext } from "react";
import { type BashDetails, type HostState } from "../api.ts";
import { dollars } from "../facts.ts";
import type { Need } from "../attention.ts";
import { Profile } from "./profile.tsx";
import { summary } from "../reply-summary.ts";
import { fullTime } from "../time.tsx";
import { working } from "./grouping.ts";
import { streamingText } from "../record-facts.ts";
import { Mark } from "../marks.tsx";
import { go, paths } from "../route.ts";
import { Icon, type Navigate } from "./controls.tsx";
import type { Agent, Scene } from "./model.ts";
import "./inspector.css";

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
            <small>{a.task?.title || a.t.model || ""}</small>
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

export function Inspector({
  agent,
  needs,
  scene,
  state,
  partial,
  center,
  inspect,
}: {
  agent: Agent;
  scene: Scene;
  state: HostState;
  needs: Need[];
  partial: PartialEvent;
} & Navigate) {
  const { focusComposer } = useContext(Workspace);
  const { t, task } = agent;
  return (
    <aside className="nu-panel nu-article" aria-label={`Inspecting ${agent.name}`}>
      <div className="nu-panel-content nu-pages" tabIndex={0}>
        <div className="nu-byline">
          <span className="nu-subject">Agent lifetime</span>
          <time dateTime={t.created_at} title={fullTime(t.created_at)}>
            Started {new Date(t.created_at).toLocaleDateString()}
          </time>
        </div>
        <header>
          <Mark state={state} name={agent.name} size="md" />
          <div>
            <h2>{agent.name}</h2>
            <p className="nu-doing">
              <i className="nu-dot" data-status={agent.status} />
              {agent.activity}
              {scene.ties?.get(agent.id) && ` · ${scene.ties.get(agent.id)?.reason}`}
            </p>
          </div>
          <p className="nu-model">{[t.model || state.model, t.effort].filter(Boolean).join(" · ")}</p>
        </header>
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
        <Connections agent={agent} scene={scene} center={center} />
        <Profile t={t}>
          <Crew agent={agent} scene={scene} inspect={inspect} />
        </Profile>
        <Commands agent={agent} partial={partial} />
        {t.started_by && t.purpose && (
          <details>
            <summary>Original instructions</summary>
            <p>{t.purpose}</p>
          </details>
        )}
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
        <button type="button" className="deck-open" onClick={() => go(paths.trajectory(agent.id))}>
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
  const reason = scene.ties?.get(agent.id)?.reason;
  const tail = previewText(partial, agent);
  return (
    <div className="nu-peek" aria-hidden="true">
      <div>
        <strong>{agent.name}</strong>
        <small>{agent.network ? "Open Orbit ↗" : dollars(agent.t.cost)}</small>
      </div>
      <small>{agent.activity}</small>
      {reason && <p>{reason}</p>}
      {tail && <p>{tail.slice(0, 180)}</p>}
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
