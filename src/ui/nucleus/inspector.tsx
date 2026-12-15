import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { useState, useEffect } from "react";
import type { BashDetails, HostState } from "../api.ts";
import { activity, contextOf, dollars, tokens, useNow } from "../facts.ts";
import { openNeeds } from "../attention.ts";
import { streamingText, Tail } from "../floor.tsx";
import { Mark } from "../marks.tsx";
import { go, paths } from "../route.ts";
import { Icon, Tool, type Navigate } from "./controls.tsx";
import type { Agent, Scene } from "./model.ts";

function Stats({ agent }: { agent: Agent }) {
  const { t } = agent;
  const context = contextOf(t.inference?.readings ?? "");
  return (
    <div className="nu-stats">
      <span>
        Cost <b>{dollars(t.cost)}</b>
      </span>
      {context && (
        <span>
          Context{" "}
          <b>
            {tokens(context.used)} / {tokens(context.window)}
          </b>
        </span>
      )}
    </div>
  );
}
function Connections({ agent, scene, center }: { agent: Agent; scene: Scene; center: Navigate["center"] }) {
  const parent = scene.all.find((a) => a.name === agent.parent);
  const waits = new Set(agent.t.select_wait?.agents);
  return (
    <>
      {agent.task && (
        <button type="button" className="nu-link" onClick={() => go(paths.task(agent.task!.id))}>
          Task {agent.task.id} · {agent.task.title}
          <Icon name="record" />
        </button>
      )}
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
            Wait target · {e.name}
            <Icon name="orbit" />
          </button>
        ))}
    </>
  );
}
export function Inspector({
  agent,
  scene,
  state,
  partial,
  center,
  inspect,
}: { agent: Agent; scene: Scene; state: HostState; partial: AgentSessionEvent | null | undefined } & Navigate) {
  const { t } = agent;
  const doing = activity(state, t, useNow());
  const request = doing.ask;
  return (
    <aside className="nu-panel" aria-label={`Inspecting ${agent.name}`}>
      <header>
        <Mark state={state} name={agent.name} size="xs" />
        <h2>{agent.name}</h2>
        <Tool icon="close" label="Close inspector" action={() => inspect(null)} />
      </header>
      <div className="nu-panel-content">
        <p className="nu-model">{[t.model || state.model, t.effort].filter(Boolean).join(" · ")}</p>
        {t.purpose && <p>{t.purpose}</p>}
        <Stats agent={agent} />
        {request && (
          <button
            type="button"
            className="nu-link nu-request"
            onClick={() => openNeeds(`${request.kind}:${request.id}`)}
          >
            Needs you · {request.kind} {request.id}
            <Icon name="record" />
          </button>
        )}
        <p className="nu-doing">
          <i className="nu-dot" data-status={agent.status} />
          {doing.words}
        </p>
        {agent.commands
          .filter((c) => c.background)
          .map((c) => (
            <code key={c.id}>
              {c.state} · {c.command}
            </code>
          ))}
        <Tail t={t} partial={partial} running={t.state === "running"} />
        <Connections agent={agent} scene={scene} center={center} />
      </div>
      <footer>
        {scene.focus.id !== agent.id && (
          <button type="button" onClick={() => center(agent.name)}>
            <Icon name="orbit" />
            Center
          </button>
        )}
        <button type="button" onClick={() => go(paths.trajectory(agent.id))}>
          Record
          <Icon name="record" />
        </button>
      </footer>
    </aside>
  );
}

// Let brief cursor passes go by without mounting a live preview. Render plain
// text here: a preview should never mount rich message widgets under the pointer.
export function Peek({ agent, partial }: { agent: Agent; partial: AgentSessionEvent | null | undefined }) {
  const [shown, set] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => set(true), 330);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  const tail = previewText(partial, agent);
  return (
    <div className="nu-peek" aria-hidden="true">
      <div>
        <strong>{agent.name}</strong>
        <small>{dollars(agent.t.cost)}</small>
      </div>
      <small>{agent.activity}</small>
      {tail && <p>{tail.trim().slice(-180)}</p>}
    </div>
  );
}

function previewText(partial: AgentSessionEvent | null | undefined, agent: Agent) {
  const out =
    partial?.type === "tool_execution_update" ? (partial.partialResult?.details as BashDetails | undefined) : undefined;
  return out?.stderr || out?.stdout || streamingText(partial) || agent.t.last_text || agent.t.purpose;
}
