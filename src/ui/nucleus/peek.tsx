import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { useState, useEffect } from "react";
import { dollars } from "../facts.ts";
import { summary } from "../reply-summary.ts";
import { streamingText } from "../record-facts.ts";
import type { Agent, Edge, Scene } from "./model.ts";
import "./peek.css";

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
        <small>{agent.network ? "Open chat ↗" : dollars(agent.t.cost)}</small>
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
