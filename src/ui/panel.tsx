// The side panel beside the main area: an inference's exact stack, a referenced file, or the messages between agents.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import { type HostState, type Inference, type Message, type MessageRecord, type Timeline } from "./api.ts";
import { contextOf, tokens } from "./facts.ts";
import { Evidence, PanelHead } from "./evidence.tsx";
import { ViewBeside } from "./instruments.tsx";
import { go, paths, setParam, type Place } from "./route.ts";
import { When } from "./shell.tsx";
import { blocksText, MessageView, Output, text } from "./trajectory.tsx";
import { Words } from "./words.tsx";
import { SentAttachments } from "./record-attachments.tsx";
import "./panel.css";

const bodyOf = (message: any) =>
  message.role === "system" ? text(message.sections ?? message.content) : blocksText(message.content);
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
const previewOf = (message: any) =>
  message.role === "system" && message.sections
    ? Object.keys(message.sections).join(" · ")
    : bodyOf(message).replace(/\s+/g, " ").trim();

function StackItem({ message, name, n }: { message: any; name?: string | undefined; n: number }) {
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

function StackFacts({ inference, stack }: { inference: Inference; stack: Message[] | null }) {
  const context = contextOf(inference.readings);
  return (
    <>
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
          <dd>
            <When at={inference.created_at} />
          </dd>
        </div>
        <div>
          <dt>outcome</dt>
          <dd className={inference.stop_reason === "error" ? "fail-fact" : ""}>
            {inference.stop_reason ?? "in flight"}
          </dd>
        </div>
        {context && (
          <div>
            <dt>context</dt>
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
      <div className="readings-text">
        <span className="label">Host readings</span>
        <p>{inference.readings}</p>
      </div>
    </>
  );
}
function StackPanel({
  id,
  inference,
  name,
}: {
  id: number;
  inference?: Inference | undefined;
  name?: string | undefined;
}) {
  const [stack, setStack] = useState<Message[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setStack(null);
    api.stack(id).then(setStack, (e: Error) => setError(e.message));
  }, [id]);
  if (error) return <p className="panel-b fact-line">{error}</p>;
  return (
    <div className="panel-b">
      {inference && <StackFacts inference={inference} stack={stack} />}
      <span className="label">Stack</span>
      <ol className="stack">
        {stack?.map((message, i) => (
          <StackItem key={i} n={i + 1} message={message} name={name} />
        ))}
      </ol>
    </div>
  );
}

type Row = { before?: number; after?: number; change: "same" | "removed" | "new" | "later" };

// Aligns two stacks on their longest common run of identical messages. A message only the later stack has is new
// when it is one of the edited version's own messages, and later when an entry after the version brought it.
function commonLengths(a: string[], b: string[]) {
  const common = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  return common;
}

function align(a: string[], b: string[], versionLength: number): Row[] {
  const common = commonLengths(a, b);
  const rows: Row[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) rows.push({ before: i++, after: j++, change: "same" });
    else if (j < b.length && (i === a.length || common[i]![j + 1]! > common[i + 1]![j]!))
      rows.push({ after: j, change: j++ < versionLength ? "new" : "later" });
    else rows.push({ before: i++, change: "removed" });
  }
  return rows;
}

// The stack as sent at the inference before a stack edit and at the one after it, side by side.
function unchangedCount(rows: Row[], start: number) {
  const run = rows.slice(start).findIndex((r) => r.change !== "same");
  return run < 0 ? rows.length - start : run;
}
function renderComparisonRow(
  row: Row,
  k: number,
  rows: Row[],
  unfolded: boolean,
  setUnfolded: (on: boolean) => void,
  stacks: [Message[], Message[]] | null,
  cell: (message: Message, change: Row["change"]) => React.ReactNode,
) {
  if (row.change === "same" && !unfolded) {
    if (rows[k - 1]?.change === "same") return null;
    const count = unchangedCount(rows, k);
    return (
      <li key={k} className="cmp-row same">
        <button className="cmp-fold" onClick={() => setUnfolded(true)}>
          {count} {count === 1 ? "message" : "messages"} unchanged
        </button>
      </li>
    );
  }
  return (
    <li key={k} className={`cmp-row ${row.change}`} data-change={row.change}>
      {cell(row.after !== undefined ? stacks![1][row.after]! : stacks![0][row.before!]!, row.change)}
    </li>
  );
}
function CompareNote({
  owner,
  baseEntry,
  version,
}: {
  owner: Timeline["trajectories"][number] | undefined;
  baseEntry: Timeline["entries"][number] | undefined;
  version: Timeline["stack_versions"][number] | undefined;
}) {
  return (
    ((owner && baseEntry) || version?.note) && (
      <p className="cmp-note">
        {owner && baseEntry && (
          <button className="link" onClick={() => go(paths.trajectory(owner.name, baseEntry.id))}>
            {owner.name} through #{baseEntry.seq}
          </button>
        )}
        {version?.note && <span> adopted {version.note}</span>}
      </p>
    )
  );
}
function comparisonRows(stacks: [Message[], Message[]] | null, versionLength: number) {
  return stacks
    ? align(
        stacks[0].map((m) => JSON.stringify(m)),
        stacks[1].map((m) => JSON.stringify(m)),
        versionLength,
      )
    : [];
}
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
  const rows = comparisonRows(stacks, version?.message_count ?? 0);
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
          {change === "new" && <span>written by the edit</span>}
          {change === "later" && <span>after the edit</span>}
          {change === "removed" && <span>removed</span>}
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
      {error && <p className="fact-line">No such inference</p>}
      <div className="cmp-head">
        {[a, b].map((i, k) => (
          <p key={k} className="fact-line">
            <b>
              {k ? "after" : "before"} · inference {k ? after : before}
            </b>
            {i && <When at={i.created_at} />}
            {i && <span>≈ {tokens(i.context)} tokens</span>}
            {stacks && <span>{stacks[k]!.length} messages</span>}
          </p>
        ))}
      </div>
      <ol className="cmp">
        {rows.map((row, k) => renderComparisonRow(row, k, rows, unfolded, setUnfolded, stacks, cell))}
      </ol>
      {stacks && <CompareNote owner={owner} baseEntry={baseEntry} version={version} />}
    </div>
  );
}

// The messages between two agents, or on one task, in the order the host recorded them; each links to where it arrived.
function ExchangePanel({ value, state }: { value: string; state?: HostState | undefined }) {
  const [, a, b] = value.split(":");
  const [read, setRead] = useState<Timeline | null>(null);
  const [bodies, setBodies] = useState<Map<number, MessageRecord>>(new Map());
  useEffect(() => {
    api.timeline().then(setRead, () => {});
  }, [value, state]);
  const nameOf = (id: string | null) => (id ? (read?.trajectories.find((t) => t.id === id)?.name ?? id) : "you");
  const between = (m: Timeline["messages"][number]) => {
    const to = m.deliveries.map((d) => nameOf(d.trajectory_id));
    const from = nameOf(m.sender_id);
    return (from === a && b !== undefined && to.includes(b)) || (from === b && a !== undefined && to.includes(a));
  };
  const thread = read?.messages.filter((m) => (a === "task" ? m.task_id === Number(b) : between(m))) ?? [];
  const wanted = thread.map((m) => m.id).join(",");
  useEffect(() => {
    if (!wanted) return;
    Promise.all(wanted.split(",").map((id) => api.message(Number(id)))).then(
      (found) => setBodies(new Map(found.map((m) => [m.id, m]))),
      () => {},
    );
  }, [wanted]);
  const entryAt = (trajectory: string, seq: number | null) =>
    read?.entries.find((e) => e.trajectory_id === trajectory && e.seq === seq);
  return (
    <div className="panel-b">
      {read && !thread.length && <p className="fact-line">No messages yet.</p>}
      <ol className="thread">
        {thread.map((m) => (
          <li key={m.id} className="thread-m" data-message={m.id}>
            <p className="fact-line">
              <b>
                {nameOf(m.sender_id)} → {m.deliveries.map((d) => nameOf(d.trajectory_id)).join(", ") || "nobody yet"}
              </b>
              <span>message {m.id}</span>
              {m.is_request ? (
                <span className="asks">asks {m.responder_id ? nameOf(m.responder_id) : "you"}</span>
              ) : null}
              {m.answers !== null && <span>answers {m.answers}</span>}
              <When at={m.created_at} />
            </p>
            <div className="said">
              <Words text={bodies.get(m.id)?.body ?? m.line} />
            </div>
            <SentAttachments ids={bodies.get(m.id)?.attachments} reference={`message:${m.id}`} />
            <p className="thread-links">
              {m.deliveries.map((d) => {
                const entry = entryAt(d.trajectory_id, d.seq);
                const name = nameOf(d.trajectory_id);
                return entry ? (
                  <button key={d.trajectory_id} className="link" onClick={() => go(paths.trajectory(name, entry.id))}>
                    #{entry.seq} in {name}'s record
                  </button>
                ) : (
                  <span key={d.trajectory_id}>not yet in {name}'s record</span>
                );
              })}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

const record = () => document.querySelector<HTMLElement>(".main .log");

function stateProps(state: HostState | undefined) {
  return state ? { state } : {};
}
function stackTitle(known: boolean, name: string | undefined, id: number) {
  return known ? { whose: name ? `${name} · inference ${id}` : `inference ${id}` } : {};
}
function renderStack(panel: string, name: string | undefined, inferences: Inference[], close: () => void) {
  const id = Number(panel.slice("stack:".length));
  const known = Number.isInteger(id) && id > 0;
  return (
    <>
      <PanelHead what="What the model saw" {...stackTitle(known, name, id)} onClose={close} />
      {known ? (
        <StackPanel id={id} inference={inferences.find((i) => i.id === id)} name={name} />
      ) : (
        <p className="panel-b fact-line">No such inference</p>
      )}
    </>
  );
}
function renderPanelContent(
  panel: string,
  state: HostState | undefined,
  name: string | undefined,
  inferences: Inference[],
  close: () => void,
) {
  if (/^(file|entry|message):/.test(panel))
    return <Evidence key={panel} value={panel} {...stateProps(state)} onClose={close} />;
  if (panel.startsWith("view:"))
    return <ViewBeside key={panel} path={panel.slice("view:".length)} {...stateProps(state)} onClose={close} />;
  if (panel.startsWith("exchange:")) {
    const [, a, b] = panel.split(":");
    return (
      <>
        <PanelHead what="Exchange" whose={a === "task" ? `task ${b}` : `${a} and ${b}`} onClose={close} />
        <ExchangePanel key={panel} value={panel} {...stateProps(state)} />
      </>
    );
  }
  if (panel.startsWith("compare:")) {
    const [, before, after] = panel.split(":").map(Number);
    return (
      <>
        <PanelHead what="Stack edit" {...(name === undefined ? {} : { whose: name })} onClose={close} />
        <ComparePanel key={panel} before={before ?? NaN} after={after ?? NaN} />
      </>
    );
  }
  return renderStack(panel, name, inferences, close);
}
export function Panel({ panel, place, state }: { panel: string; place: Place; state?: HostState | undefined }) {
  const [inferences, setInferences] = useState<Inference[]>([]);
  const aside = useRef<HTMLElement>(null);
  const name = place.view === "trajectory" ? place.name : undefined;
  useEffect(() => {
    if (name) api.inferences(name).then(setInferences, () => setInferences([]));
  }, [name, state]);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "F6") return;
      event.preventDefault();
      if (aside.current?.contains(document.activeElement)) record()?.focus({ preventScroll: true });
      else aside.current?.focus();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const close = () => {
    const inside = aside.current?.contains(document.activeElement);
    setParam("panel", null);
    if (inside) record()?.focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[popover]:popover-open")) close();
  };
  const content = renderPanelContent(panel, state, name, inferences, close);
  return (
    <aside ref={aside} className="panel" aria-label="Side panel" tabIndex={-1} onKeyDown={onKeyDown}>
      {content}
    </aside>
  );
}
