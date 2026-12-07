// The side panel beside the main area: an inference's exact stack, or a referenced file.
import { useEffect, useState } from "react";
import * as api from "./api.ts";
import { clock, type HostState, type Inference, type Message, type Timeline } from "./api.ts";
import { contextOf, tokens } from "./facts.ts";
import { Evidence } from "./evidence.tsx";
import { ViewBeside } from "./instruments.tsx";
import { go, paths, setParam, type Place } from "./route.ts";
import { blocksText, MessageView, Output, text } from "./trajectory.tsx";
import "./panel.css";

const bodyOf = (message: any) => (message.role === "system" ? text(message.sections ?? message.content) : blocksText(message.content));
const whoOf = (message: any, name?: string) =>
  message.role === "system"
    ? "system prompt and tools"
    : message.role === "toolResult"
      ? `${message.toolName} result`
      : message.role === "assistant"
        ? `assistant · ${name ?? message.model}`
        : message.role === "custom"
          ? `custom · ${message.customType}`
          : message.role;
const previewOf = (message: any) => (message.role === "system" && message.sections ? Object.keys(message.sections).join(" · ") : bodyOf(message).replace(/\s+/g, " ").trim());

function StackItem({ message, name, n }: { message: any; name?: string; n: number }) {
  const [raw, setRaw] = useState(false);
  return (
    <li className={`si ${message.role}`}>
      <p className="si-h">
        <b>
          {n}. {whoOf(message, name)}
        </b>
        {message.role === "toolResult" && message.isError && <span className="fail-fact">error</span>}
        <span>{bodyOf(message).length} chars</span>
        <button className="si-raw" aria-pressed={raw} onClick={() => setRaw(!raw)}>
          {raw ? "drawn" : "raw"}
        </button>
      </p>
      {raw ? <Output value={JSON.stringify(message, null, 2)} head /> : <MessageView message={message} />}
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
      <h2 className="panel-title">Inference id {id}, as dispatched</h2>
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
      <ol className="stack">{stack?.map((message, i) => <StackItem key={i} n={i + 1} message={message} name={name} />)}</ol>
    </div>
  );
}

type Row = { before?: number; after?: number; change: "same" | "removed" | "new" | "later" };

// Aligns two stacks on their longest common run of identical messages. A message only the later stack has is new
// when it is one of the edited version's own messages, and later when an entry after the version brought it.
function align(a: string[], b: string[], versionLength: number): Row[] {
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const rows: Row[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) rows.push({ before: i++, after: j++, change: "same" });
    else if (j < b.length && (i === a.length || common[i][j + 1] > common[i + 1][j])) rows.push({ after: j, change: j++ < versionLength ? "new" : "later" });
    else rows.push({ before: i++, change: "removed" });
  }
  return rows;
}

// The stack as sent at the inference before a stack edit and at the one after it, side by side.
function ComparePanel({ before, after }: { before: number; after: number }) {
  const [stacks, setStacks] = useState<[Message[], Message[]] | null>(null);
  const [read, setRead] = useState<Timeline | null>(null);
  const [unfolded, setUnfolded] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([api.stack(before), api.stack(after)]).then(setStacks, (e: Error) => setError(e.message));
    api.timeline().then(setRead, () => {});
  }, [before, after]);
  const [a, b] = [read?.inferences.find((i) => i.id === before), read?.inferences.find((i) => i.id === after)];
  const owner = read?.trajectories.find((t) => t.id === b?.trajectory_id);
  const version = read?.stack_versions.find((v) => v.id === b?.stack_version_id);
  const entryOf = (callId: string | undefined) => callId && read?.entries.find((e) => e.call_id === callId);
  const baseEntry = read?.entries.find((e) => e.trajectory_id === owner?.id && e.seq === version?.base_seq);
  const rows = stacks ? align(stacks[0].map((m) => JSON.stringify(m)), stacks[1].map((m) => JSON.stringify(m)), version?.message_count ?? 0) : [];
  const MARK = { same: "", removed: "−", new: "+", later: "+" };
  const cell = (message: any, change: Row["change"]) => {
    const removedEntry = change === "removed" ? entryOf(message.toolCallId) : undefined;
    return (
      <div className={`cmp-cell ${change}`}>
        <p className="cmp-h">
          <span className="cmp-mark" aria-label={change}>
            {MARK[change]}
          </span>
          <b>{whoOf(message, owner?.name)}</b>
          {change === "new" && <span title="One of the edited stack version's own messages: the edit wrote it">written by the edit</span>}
          {change === "later" && <span title="An entry recorded after the edit brought this message">recorded after the edit</span>}
          {change === "removed" && <span>left the stack</span>}
          <span>{bodyOf(message).length} chars</span>
          {removedEntry && owner && (
            <button className="link" onClick={() => go(paths.trajectory(owner.name, removedEntry.id))}>
              #{removedEntry.seq} in the record
            </button>
          )}
        </p>
        {change === "same" ? (
          <p className="cmp-preview">{previewOf(message)}</p>
        ) : (
          <div className="cmp-preview">
            <MessageView message={message} />
          </div>
        )}
      </div>
    );
  };
  return (
    <div className="panel-b">
      <h2 className="panel-title">
        {owner ? `${owner.name}'s` : "The"} stack before and after {version ? `stack version ${version.id} (${version.origin})` : "the edit"}
      </h2>
      {error && <p className="fail-fact">{error}</p>}
      <div className="cmp-head">
        {[a, b].map((i, k) => (
          <p key={k} className="fact-line">
            <b>
              {k ? "after" : "before"} · inference id {k ? after : before}
            </b>
            {i && <span>{clock(i.created_at)}</span>}
            {i && <span>≈ {tokens(i.context)} tokens, the host's estimate</span>}
            {stacks && <span>{stacks[k].length} messages</span>}
          </p>
        ))}
      </div>
      <ol className="cmp">
        {rows.map((row, k) => {
          const run = row.change === "same" && rows[k - 1]?.change !== "same" ? rows.slice(k).findIndex((r) => r.change !== "same") : 0;
          const count = run < 0 ? rows.length - k : run;
          if (row.change === "same" && !unfolded && rows[k - 1]?.change === "same") return null;
          if (row.change === "same" && !unfolded)
            return (
              <li key={k} className="cmp-row same">
                <button className="cmp-fold" onClick={() => setUnfolded(true)}>
                  {count} {count === 1 ? "message" : "messages"} unchanged
                </button>
              </li>
            );
          return (
            <li key={k} className={`cmp-row ${row.change}`} data-change={row.change}>
              {cell(row.after !== undefined ? stacks![1][row.after] : stacks![0][row.before!], row.change)}
            </li>
          );
        })}
      </ol>
      {stacks && (
        <p className="cmp-note">
          Struck messages left the stack; the transcript still holds every removed entry.{" "}
          {owner && baseEntry && (
            <button className="link" onClick={() => go(paths.trajectory(owner.name, baseEntry.id))}>
              Read {owner.name}'s record through #{baseEntry.seq}
            </button>
          )}
          {version?.note && <span> The host adopted the edit {version.note}.</span>}
        </p>
      )}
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
  if (/^(file|entry|message):/.test(panel)) {
    return (
      <aside className="panel" aria-label="Side panel">
        <Evidence key={panel} value={panel} state={state} onClose={close} />
      </aside>
    );
  }
  if (panel.startsWith("view:")) {
    return (
      <aside className="panel" aria-label="Side panel">
        <ViewBeside key={panel} path={panel.slice("view:".length)} state={state} onClose={close} />
      </aside>
    );
  }
  if (panel.startsWith("compare:")) {
    const [, before, after] = panel.split(":").map(Number);
    return (
      <aside className="panel" aria-label="Side panel">
        <header className="panel-h">
          <span className="label">Stack comparison</span>
          <button className="close" aria-label="Close the side panel" onClick={close}>
            ✕
          </button>
        </header>
        <ComparePanel key={panel} before={before} after={after} />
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
