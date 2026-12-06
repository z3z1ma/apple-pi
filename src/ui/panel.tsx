// The side panel beside the main area: an inference's exact stack, or a referenced file.
import { useEffect, useState } from "react";
import * as api from "./api.ts";
import { clock, type HostState, type Inference, type Message } from "./api.ts";
import { contextOf, tokens } from "./facts.ts";
import { FileView } from "./instruments.tsx";
import { setParam, type Place } from "./route.ts";
import { blocksText, Output, text } from "./trajectory.tsx";
import "./panel.css";

function StackItem({ message, name }: { message: any; name?: string }) {
  const [open, setOpen] = useState(false);
  const body = message.role === "system" ? text(message.sections ?? message.content) : blocksText(message.content);
  const who =
    message.role === "system"
      ? "system prompt and tools"
      : message.role === "toolResult"
        ? `${message.toolName} result`
        : message.role === "assistant"
          ? (name ?? "assistant")
          : message.role === "custom"
            ? message.customType
            : message.role;
  const drawn = message.role === "assistant" || message.role === "user" || (message.role === "custom" && (message.customType === "human" || message.customType === "peer"));
  return (
    <li className={`si ${message.role}${drawn ? " drawn" : ""}`}>
      <button className="si-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="who">{who}</span>
        <span className="size">{body.length} chars</span>
      </button>
      {open ? (
        <Output value={body} />
      ) : (
        <p className={drawn ? "preview prose" : "preview"}>{message.role === "system" && message.sections ? Object.keys(message.sections).join(" · ") : (body.split("\n").find((line) => line.trim()) ?? "")}</p>
      )}
    </li>
  );
}

function StackPanel({ id, inference, name }: { id: number; inference?: Inference; name?: string }) {
  const [stack, setStack] = useState<Message[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setStack(null);
    api.stack(id).then(setStack, (e: Error) => setError(e.message));
  }, [id]);
  const context = inference && contextOf(inference.readings);
  return (
    <div className="panel-b">
      <h2 className="panel-title">Inference {id}, as dispatched</h2>
      {inference && (
        <dl className="factgrid">
          <div>
            <dt>model</dt>
            <dd>{inference.model}</dd>
          </div>
          <div>
            <dt>effort</dt>
            <dd>{inference.effort}</dd>
          </div>
          <div>
            <dt>dispatched</dt>
            <dd>{clock(inference.created_at)}</dd>
          </div>
          <div>
            <dt>outcome</dt>
            <dd className={inference.stop_reason === "error" ? "fail-fact" : ""}>{inference.stop_reason ?? "in flight"}</dd>
          </div>
          {context && (
            <div>
              <dt>context, the host's estimate</dt>
              <dd>
                ≈ {tokens(context.used)} of {tokens(context.window)}
              </dd>
            </div>
          )}
          <div>
            <dt>messages</dt>
            <dd>{stack?.length ?? "…"}</dd>
          </div>
        </dl>
      )}
      {inference && (
        <div className="readings-text">
          <span className="label">Host readings, put first in the last message</span>
          <p>{inference.readings}</p>
        </div>
      )}
      {error && <p className="fail-fact">{error}</p>}
      <span className="label">The stack, in order</span>
      <ol className="stack">{stack?.map((message, i) => <StackItem key={i} message={message} name={name} />)}</ol>
    </div>
  );
}

export function Panel({ panel, place, state }: { panel: string; place: Place; state?: HostState }) {
  const [inferences, setInferences] = useState<Inference[]>([]);
  const name = place.view === "trajectory" ? place.name : undefined;
  useEffect(() => {
    if (name) api.inferences(name).then(setInferences, () => setInferences([]));
  }, [name, state]);
  const close = () => setParam("panel", null);
  if (panel.startsWith("file:")) {
    return (
      <aside className="panel" aria-label="Side panel">
        <FileView key={panel} value={panel} onClose={close} />
      </aside>
    );
  }
  const id = Number(panel.slice("stack:".length));
  return (
    <aside className="panel" aria-label="Side panel">
      <header className="panel-h">
        <span className="label">What the model saw</span>
        <button className="close" aria-label="Close the side panel" onClick={close}>
          ✕
        </button>
      </header>
      <StackPanel id={id} inference={inferences.find((i) => i.id === id)} name={name} />
    </aside>
  );
}
