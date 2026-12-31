import { sideState } from "./side-slots.ts";
import { isLocalId } from "./local-browser.tsx";
// The side panel beside the main area: an inference's exact stack, a referenced file, or the messages between agents.
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import { type HostState, type Inference, type Message } from "./api.ts";
import { contextOf, indexOf, Live, tokens } from "./facts.ts";
import { WorkPanel } from "./message-work.tsx";
import { Evidence, PanelHead } from "./evidence.tsx";
import { AgentPlace, ViewBeside } from "./apps.tsx";
import { Mark, ReopenGlyph, viewTitle } from "./marks.tsx";
import { BrowserView } from "./browser.tsx";
import { TerminalView } from "./terminal.tsx";
import { useDirectory } from "./remote-directory.tsx";
import type { NetworkDirectory } from "../core/network.ts";
import { sideTabKey, typing } from "./keys.tsx";
import { taskRegisterLabel } from "./task-register-scopes.tsx";
import { focusSplitWriting, WorkspacePane } from "./workspace-pane.tsx";
import {
  canvasTarget,
  ideaLabel,
  directionLabel,
  chooseSplit,
  closeSide,
  go,
  activateSide,
  openSide,
  paths,
  place as readPlace,
  reopenSide,
  setParam,
  mainCovered,
  sideCovered,
  revealMain,
  type Place,
} from "./route.ts";
import { When } from "./shell.tsx";
import { ThreadActions, whoOf } from "./side-record.tsx";
import { blocksText, MessageView, Output, text } from "./trajectory.tsx";
import { Words } from "./words.tsx";
import { SentAttachments } from "./record-attachments.tsx";
import "./panel.css";

const bodyOf = (message: any) =>
  message.role === "system" ? text(message.sections ?? message.content ?? "") : blocksText(message.content ?? []);
const previewOf = (message: any, body = bodyOf(message)) =>
  message.role === "system" && message.sections
    ? Object.keys(message.sections).join(" · ")
    : body.trimStart().slice(0, 512).replace(/\s+/g, " ").trim();

// Only the reserved sections of the dispatched leading system message are historical workspace rules.
function WorkspaceRules({ first }: { first: Message | undefined }) {
  const sections = first?.role === "system" ? first.sections : undefined;
  const layers = ["AGENTS.md", "INVARIANTS.md", "direction"];
  return (
    <section className="stack-rules">
      <span className="label">Workspace at dispatch</span>
      {layers.map((layer) => {
        const value = sections?.[`apple-pi:ambient:${layer}`];
        const label = layer === "direction" ? "Direction" : layer;
        return typeof value === "string" ? (
          <details key={layer}>
            <summary>{label}</summary>
            <pre>{value}</pre>
          </details>
        ) : layer === "INVARIANTS.md" ? null : (
          <p key={layer}>{label} · not in stack</p>
        );
      })}
    </section>
  );
}

function moveStackFocus(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const items = [
    ...event.currentTarget.closest("ol")!.querySelectorAll<HTMLButtonElement>(".si-toggle, .cmp-toggle, .cmp-fold"),
  ];
  const index = items.indexOf(event.currentTarget);
  const positions: Record<string, number> = {
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    Home: 0,
    End: items.length - 1,
  };
  const next = positions[event.key];
  if (next === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  items[next]?.focus();
}

const StackItem = memo(function StackItem({
  message,
  name,
  n,
  open,
  toggle,
}: {
  message: Message;
  name: string | undefined;
  n: number;
  open: boolean;
  toggle: (index: number) => void;
}) {
  const [raw, setRaw] = useState(false);
  return (
    <li className={`si ${message.role}`}>
      <p className="si-h">
        <button
          className="si-toggle"
          title="Toggle message · ↑ ↓ move · Home / End jump"
          aria-keyshortcuts="ArrowUp ArrowDown Home End"
          aria-expanded={open}
          onClick={() => toggle(n - 1)}
          onKeyDown={moveStackFocus}
        >
          <span aria-hidden="true">{open ? "−" : "+"}</span>
          <b>
            {n}. {whoOf(message, name)}
          </b>
        </button>
        {message.role === "toolResult" && message.isError && <span className="fail-fact">error</span>}
        <span>{bodyOf(message).length} chars</span>
        {open && (
          <button className="si-raw" aria-pressed={raw} onClick={() => setRaw(!raw)}>
            {raw ? "drawn" : "raw"}
          </button>
        )}
      </p>
      {!open ? (
        <p className="cmp-preview">{previewOf(message)}</p>
      ) : raw ? (
        <Output value={JSON.stringify(message, null, 2)} head />
      ) : (
        <MessageView message={message} />
      )}
    </li>
  );
});

function StackList({ stack, name }: { stack: Message[]; name: string | undefined }) {
  const [closed, setClosed] = useState(new Set<number>());
  const allClosed = closed.size === stack.length;
  const toggle = useCallback((index: number) => {
    setClosed((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);
  return (
    <>
      <div className="stack-index">
        <span className="label">Stack · {stack.length}</span>
        <button className="link" onClick={() => setClosed(allClosed ? new Set<number>() : new Set(stack.keys()))}>
          {allClosed ? "Expand all" : "Collapse all"}
        </button>
      </div>
      <ol className="stack">
        {stack.map((message, i) => (
          <StackItem key={i} n={i + 1} message={message} name={name} open={!closed.has(i)} toggle={toggle} />
        ))}
      </ol>
    </>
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
    api.stack(id).then(setStack, (e: Error) => setError(e.message));
  }, [id]);
  if (error) return <p className="panel-b fact-line">{error}</p>;
  return (
    <div className="panel-b stack-panel">
      {inference && <StackFacts inference={inference} stack={stack} />}
      {!stack ? (
        <p role="status" className="fact-line">
          Loading stack…
        </p>
      ) : stack.length ? (
        <>
          <WorkspaceRules first={stack[0]} />
          <StackList stack={stack} name={name} />
        </>
      ) : (
        <p className="fact-line">No messages in this stack.</p>
      )}
    </div>
  );
}

type Row = { before?: number; after?: number; change: Change };

// Trace the longest common subsequence in linear space. Alongside each suffix's length,
// carry the column where its best path crosses the middle row. On a tie remove first,
// so repeated messages match the same before/after positions as the full table.
function crossing(a: string[], b: string[], middle: number) {
  const lengths = new Uint32Array(b.length + 1);
  const columns = Uint32Array.from(lengths, (_, j) => j);
  for (let i = a.length - 1; i >= 0; i--) {
    let diagonal = 0;
    let column = b.length;
    for (let j = b.length - 1; j >= 0; j--) {
      const down = lengths[j]!;
      const below = columns[j]!;
      const same = a[i] === b[j];
      const right = lengths[j + 1]!;
      lengths[j] = same ? diagonal + 1 : Math.max(down, right);
      if (i < middle) columns[j] = same ? column : right > down ? columns[j + 1]! : below;
      diagonal = down;
      column = below;
    }
  }
  return columns[0]!;
}

// Most edits preserve the order of all surviving messages. If the shared subsequences
// agree (including multiplicity), they are already a complete, unambiguous alignment.
function orderedMatches(a: string[], b: string[]) {
  const inA = new Set(a),
    inB = new Set(b);
  const left = a.flatMap((value, i) => (inB.has(value) ? [i] : []));
  const right = b.flatMap((value, j) => (inA.has(value) ? [j] : []));
  if (left.length !== right.length || left.some((i, k) => a[i] !== b[right[k]!])) return null;
  return left.map((before, k) => ({ before, after: right[k]! }));
}

function matches(a: string[], b: string[]) {
  const ordered = orderedMatches(a, b);
  if (ordered) return ordered;
  const pairs: { before: number; after: number }[] = [];
  function visit(i: number, end: number, j: number, stop: number) {
    while (i < end && j < stop && a[i] === b[j]) pairs.push({ before: i++, after: j++ });
    if (i === end || j === stop) return;
    if (i + 1 === end) {
      const after = b.slice(j, stop).indexOf(a[i]!);
      if (after >= 0) pairs.push({ before: i, after: j + after });
      return;
    }
    const middle = Math.floor((i + end) / 2);
    const column = j + crossing(a.slice(i, end), b.slice(j, stop), middle - i);
    visit(i, middle, j, column);
    visit(middle, end, column, stop);
  }
  visit(0, a.length, 0, b.length);
  return pairs;
}

function align(a: string[], b: string[], versionLength: number): Row[] {
  const rows: Row[] = [];
  let i = 0,
    j = 0;
  function gap(end: number, stop: number) {
    while (i < end) rows.push({ before: i++, change: "removed" });
    while (j < stop) rows.push({ after: j, change: j++ < versionLength ? "new" : "later" });
  }
  for (const { before, after } of matches(a, b)) {
    gap(before, after);
    rows.push({ before: i++, after: j++, change: "same" });
  }
  gap(a.length, b.length);
  return rows;
}

const changes = { removed: "removed", new: "new in version", later: "later", same: "unchanged" };
type Change = keyof typeof changes;
type Comparison = NonNullable<Awaited<ReturnType<typeof api.compare>>>;

const comparisonKeys = {
  onKeyDown: moveStackFocus,
  "aria-keyshortcuts": "ArrowUp ArrowDown Home End",
  title: "Toggle · ↑ ↓ move · Home / End jump",
};

function CompareMessage({
  message,
  row,
  name,
  entry,
  compact,
}: {
  message: Message;
  row: Row;
  name: string;
  entry: Comparison["calls"][number] | undefined;
  compact: boolean;
}) {
  const body = useMemo(() => bodyOf(message), [message]);
  const { change, before, after } = row;
  const [open, setOpen] = useState(!compact && body.length <= 2000);
  const mark = { same: "=", removed: "−", new: "+", later: "+" }[change];
  return (
    <div className={`cmp-cell ${change}`}>
      <p className="cmp-h">
        <button className="cmp-toggle" {...comparisonKeys} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="cmp-mark" aria-hidden="true">
            {mark}
          </span>
          <span>{change === "later" ? "after the edit" : changes[change]}</span>
          <b>{whoOf(message, name)}</b>
          <span className="cmp-position">
            {before !== undefined && `before ${before + 1}`}
            {change === "same" && " → "}
            {after !== undefined && `after ${after + 1}`}
          </span>
          <span className="disclosure-chevron" aria-hidden="true" />
        </button>
        <span>{body.length} chars</span>
        {entry && (
          <button className="link" onClick={() => go(paths.trajectory(name, entry.id))}>
            #{entry.seq} in the record
          </button>
        )}
      </p>
      {open ? (
        <div className="cmp-preview">
          <MessageView message={message} />
        </div>
      ) : (
        <p className="cmp-preview">{previewOf(message, body) || "Empty message"}</p>
      )}
    </div>
  );
}

const batch = 50;

// Move focus to the first newly revealed row, even when this was the last batch.
function MoreMessages({ remaining, show }: { remaining: number; show: () => void }) {
  const reveal = (button: HTMLButtonElement) => {
    const previous = button.closest(".cmp-more")!.previousElementSibling;
    show();
    requestAnimationFrame(() =>
      previous?.nextElementSibling?.querySelector<HTMLButtonElement>(".cmp-toggle, .cmp-fold")?.focus(),
    );
  };
  return (
    <button className="cmp-fold" onKeyDown={moveStackFocus} onClick={(event) => reveal(event.currentTarget)}>
      Show {Math.min(batch, remaining)} more · {remaining} remaining
    </button>
  );
}

function Unchanged({ rows, cell }: { rows: Row[]; cell: (row: Row) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(batch);
  return (
    <li className="cmp-row same">
      <button className="cmp-fold" {...comparisonKeys} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} {rows.length} {rows.length === 1 ? "message" : "messages"} unchanged
      </button>
      {open &&
        rows.slice(0, limit).map((row) => (
          <div key={row.after} data-change="same">
            {cell(row)}
          </div>
        ))}
      {open && limit < rows.length && (
        <div className="cmp-more">
          <MoreMessages remaining={rows.length - limit} show={() => setLimit(limit + batch)} />
        </div>
      )}
    </li>
  );
}

function comparisonList(rows: Row[], cell: (row: Row) => React.ReactNode, filter: Change | null, limit: number) {
  const items = [];
  for (let k = 0; k < rows.length; k++) {
    const row = rows[k]!;
    if (filter && filter !== row.change) continue;
    if (items.length >= limit) break;
    if (row.change === "same") {
      const start = k;
      while (rows[k + 1]?.change === "same") k++;
      items.push(<Unchanged key={start} rows={rows.slice(start, k + 1)} cell={cell} />);
    } else {
      items.push(
        <li key={k} className={`cmp-row ${row.change}`} data-change={row.change}>
          {cell(row)}
        </li>,
      );
    }
  }
  return items;
}

const ComparisonBody = memo(function ComparisonBody({
  rows,
  read,
  stacks,
}: {
  rows: Row[];
  read: Comparison;
  stacks: [Message[], Message[]];
}) {
  const [filter, setFilter] = useState<Change | null>(null);
  const [limit, setLimit] = useState(batch);
  const count = { same: 0, removed: 0, new: 0, later: 0 };
  let groups = 0;
  rows.forEach((row, i) => {
    count[row.change]++;
    if (row.change === "same" && rows[i - 1]?.change !== "same") groups++;
  });
  const total = filter === "same" ? groups : filter ? count[filter] : rows.length - count.same + groups;
  const entries = new Map(read.calls.map((e) => [e.call_id, e]));
  const cell = (row: Row) => {
    const message = row.after !== undefined ? stacks[1][row.after]! : stacks[0][row.before!]!;
    const entry =
      row.change === "removed" && message.role === "toolResult" ? entries.get(message.toolCallId) : undefined;
    return (
      <CompareMessage
        message={message}
        row={row}
        name={read.version.name}
        entry={entry}
        compact={row.change === "same" || rows.length - count.same > batch}
      />
    );
  };
  return (
    <>
      <div className="cmp-totals" role="group" aria-label="Filter stack comparison">
        <button aria-pressed={!filter} onClick={() => setFilter(null)}>
          All
        </button>
        {(Object.keys(changes) as Change[]).map((kind) => (
          <button
            key={kind}
            disabled={!count[kind]}
            aria-pressed={filter === kind}
            onClick={() => setFilter(filter === kind ? null : kind)}
          >
            {count[kind]} {changes[kind]}
          </button>
        ))}
      </div>
      {rows.length ? (
        <ol className="cmp" aria-label="Compared messages">
          {comparisonList(rows, cell, filter, limit)}
          {limit < total && (
            <li className="cmp-more">
              <MoreMessages remaining={total - limit} show={() => setLimit(limit + batch)} />
            </li>
          )}
        </ol>
      ) : (
        <p className="fact-line">Both stacks are empty.</p>
      )}
    </>
  );
});

function CompareNote({ baseEntry, version }: Comparison) {
  return (
    (baseEntry || version.note) && (
      <p className="cmp-note">
        {baseEntry && (
          <button className="link" onClick={() => go(paths.trajectory(version.name, baseEntry.id))}>
            {version.name} through #{baseEntry.seq}
          </button>
        )}
        {version.note && <span> adopted {version.note}</span>}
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
function inspectStack(button: HTMLButtonElement, id: number) {
  const panel = button.closest(".panel");
  openSide(`stack:${id}`);
  requestAnimationFrame(() => {
    panel?.querySelector<HTMLButtonElement>(`.side-tabs [role=tab][aria-selected=true][title="stack:${id}"]`)?.focus();
  });
}

function ComparePanel({ before, after }: { before: number; after: number }) {
  const [stacks, setStacks] = useState<[Message[], Message[]] | null>(null);
  const [read, setRead] = useState<Comparison | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([api.stack(before), api.stack(after), api.compare(before, after)]).then(
      ([a, b, comparison]) => {
        setRead(comparison);
        setStacks([a, b]);
      },
      (e: Error) => setError(e.message),
    );
  }, [before, after]);
  const versionLength = read?.version.message_count ?? 0;
  const rows = useMemo(() => comparisonRows(read ? stacks : null, versionLength), [read, stacks, versionLength]);
  if (error)
    return (
      <p role="alert" className="panel-b fact-line">
        {error}
      </p>
    );
  if (!stacks)
    return (
      <p role="status" className="panel-b fact-line">
        Loading stacks…
      </p>
    );
  if (!read)
    return (
      <p role="status" className="panel-b fact-line">
        Comparison unavailable.
      </p>
    );
  return (
    <div className="panel-b stack-panel">
      <div className="cmp-head">
        {read.headers.map((i, k) => (
          <p key={k} className="fact-line">
            <button className="link" onClick={(event) => inspectStack(event.currentTarget, k ? after : before)}>
              {k ? "after" : "before"} · inference {k ? after : before}
            </button>
            {i && <When at={i.created_at} />}
            {i && <span>≈ {tokens(i.context)} tokens</span>}
            <span>{stacks[k]!.length} messages</span>
          </p>
        ))}
      </div>
      <CompareNote {...read} />
      <ComparisonBody rows={rows} stacks={stacks} read={read} />
    </div>
  );
}

// The messages between two agents, or on one task, in the order the host recorded them; each links to where it arrived.
function ExchangePanel({ value, state }: { value: string; state?: HostState | undefined }) {
  const [thread, setThread] = useState<Awaited<ReturnType<typeof api.exchange>> | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    api.exchange(value.slice("exchange:".length), abort.signal).then(
      (messages) => {
        setThread(messages);
        setError("");
      },
      (e: Error) => {
        if (!abort.signal.aborted) setError(e.message);
      },
    );
    return () => abort.abort();
  }, [value, state]);
  return (
    <div className="panel-b">
      {error && <p className="fact-line">{error}</p>}
      {thread && !thread.length && <p className="fact-line">No messages yet.</p>}
      <ol className="thread">
        {thread?.map((m) => (
          <li key={m.id} className="thread-m" data-message={m.id}>
            <p className="fact-line">
              <b>
                {m.sender} → {m.deliveries.map((d) => d.name).join(", ") || "nobody yet"}
              </b>
              <span>message {m.id}</span>
              {m.is_request ? <span className="asks">asks {m.responder}</span> : null}
              {m.answers !== null && <span>answers {m.answers}</span>}
              <When at={m.created_at} />
            </p>
            <div className="said">
              <Words text={m.body} />
            </div>
            <SentAttachments ids={m.attachments} reference={`message:${m.id}`} />
            <p className="thread-links">
              {m.deliveries.map((d) => {
                const { name, id, seq } = d;
                return id ? (
                  <button key={d.trajectory_id} className="link" onClick={() => go(paths.trajectory(name, id))}>
                    #{seq} in {name}'s record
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
function renderStack(panel: string, name: string | undefined, inference: Inference | undefined, close: () => void) {
  const id = Number(panel.slice("stack:".length));
  const known = Number.isInteger(id) && id > 0;
  return (
    <>
      <PanelHead what="What the model saw" {...stackTitle(known, inference ? name : undefined, id)} onClose={close} />
      {known ? (
        <StackPanel key={id} id={id} inference={inference} name={inference ? name : undefined} />
      ) : (
        <p className="panel-b fact-line">No such inference</p>
      )}
    </>
  );
}
function renderViewBeside(path: string, state: HostState | undefined, close: () => void) {
  const view = state?.views.find((v) => v.path === path);
  if (view && state)
    return (
      <div className="side-page">
        <AgentPlace state={state} agent={view.agent} name={path} onClose={close} />
      </div>
    );
  return <ViewBeside key={path} path={path} {...stateProps(state)} onClose={close} />;
}
function renderPanelContent(
  panel: string,
  state: HostState | undefined,
  name: string | undefined,
  inference: Inference | undefined,
  close: () => void,
) {
  if (/^work:\d+$/.test(panel))
    return (
      <>
        <PanelHead what="Follow work" whose={`message ${panel.slice(5)}`} onClose={close} />
        <WorkPanel key={panel} id={Number(panel.slice(5))} />
      </>
    );
  if (/^(file|entry|message):/.test(panel))
    return <Evidence key={panel} value={panel} {...stateProps(state)} onClose={close} />;
  if (panel.startsWith("view:")) return renderViewBeside(panel.slice("view:".length), state, close);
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
  return renderStack(panel, name, inference, close);
}
const SPECIAL_TAB_LABELS: Record<string, string> = {
  browse: "Nucleus",
  changes: "Git changes",
  stack: "Stack",
  compare: "Stack edit",
  work: "Follow work",
};
function sideAgent(state: HostState | undefined, address: string) {
  return state?.trajectories.find((t) => t.id === address || t.name === address);
}

function agentTabLabel(state: HostState | undefined, address: string) {
  const agent = sideAgent(state, address);
  return agent?.sideThread ? "Side-Thread" : (agent?.name ?? address);
}

function browserLabel(id: string, state?: HostState) {
  if (isLocalId(id)) return "Browser";
  const browser = state?.browsers?.find((b) => b.id === id);
  return `Browser ${browser?.title || id.slice(0, 8)}`;
}

function tabLabel(address: string, state?: HostState, directory?: NetworkDirectory): string {
  const colon = address.indexOf(":");
  const kind = address.slice(0, colon);
  const value = address.slice(colon + 1);
  if (kind === "route") return routeTab(value, state, directory);
  if (kind === "agent") return agentTabLabel(state, value);
  if (kind === "browser") return browserLabel(value, state);
  if (kind === "terminal") return `Terminal ${value.slice(0, 8)}`;
  if (kind === "file") return value.split("/").at(-1) || value;
  if (kind === "view") return viewTitle(value);
  return `${SPECIAL_TAB_LABELS[kind] ?? kind} ${value}`.trim();
}

function networkLabel(address: string, directory?: NetworkDirectory) {
  const [peer, id] = address.split("/");
  if (!id) return `Workspace on ${peer}`;
  const machine = directory?.peers.find((item) => item.id === peer);
  const agent = machine?.agents.find((item) => item.id === id);
  return `${agent?.name ?? id.slice(0, 8)} on ${peer}`;
}

function taskTabLabel(id: number, state?: HostState) {
  return state?.tasks.find((t) => t.id === id)?.title ?? `Task ${id}`;
}

function canvasTabLabel(path: string, id?: string) {
  if (!id) return "Canvas";
  const target = canvasTarget(id, new URL(path, location.origin).searchParams);
  if (!target) return "Invalid canvas link";
  const version = target.revision ? ` v${target.revision}` : "";
  return `Canvas${version} · ${id.slice(0, 8)}`;
}

function routeTab(path: string, state?: HostState, directory?: NetworkDirectory) {
  const target = readPlace(path.split("?")[0]);
  switch (target.view) {
    case "direction":
      return directionLabel(target.address) ?? "Direction";
    case "ideas":
      return ideaLabel(target);
    case "canvas":
      return canvasTabLabel(path, target.id);
    case "tasks":
      return taskRegisterLabel(new URL(path, location.origin).searchParams);
    default:
      return recordTab(target, state, directory);
  }
}

function recordTab(
  target: Exclude<Place, { view: "direction" | "ideas" | "canvas" | "tasks" }>,
  state?: HostState,
  directory?: NetworkDirectory,
) {
  switch (target.view) {
    case "observation":
      return `Observation #${target.id}`;
    case "task":
      return taskTabLabel(target.id, state);
    case "apps":
      return "Apps";
    case "place":
      return viewTitle(target.name);
    case "trajectory":
      return agentTabLabel(state, target.name);
    case "browser":
      return browserLabel(target.id, state);
    case "terminal":
      return `Terminal ${target.id.slice(0, 8)}`;
    case "network":
      return networkLabel(target.address, directory);
    default:
      return {
        agents: "Agents",
        catchUp: "Catch up",
        terminals: "Terminals",
        browsers: "Browsers",
        commands: "Live commands",
        nucleus: "Nucleus",
        timeline: "Time",
        decisions: "Decisions",
        supervisor: "Supervisor",
        changes: "Git changes",
        codebase: "Codebase",
      }[target.view];
  }
}

function workspacePath(panel: string) {
  if (panel.startsWith("agent:")) return paths.trajectory(panel.slice(6));
  if (panel === "changes:") return paths.changes;
  if (panel === "browse:") return paths.home;
  if (!panel.startsWith("route:/")) return null;
  const url = new URL(panel.slice(6), location.origin);
  if (url.origin !== location.origin) return null;
  url.searchParams.delete("panel");
  url.searchParams.delete("tab");
  url.searchParams.delete("tabIndex");
  return url.pathname + url.search;
}

function renderWorkspace(panel: string, path: string, title: string, state?: HostState) {
  if (!state) return null;
  const agent = panel.startsWith("agent:") ? sideAgent(state, panel.slice(6)) : undefined;
  return (
    <>
      {agent?.sideThread && <ThreadActions key={agent.id} agent={agent} state={state} />}
      <WorkspacePane path={path} title={title} />
    </>
  );
}

function commandModifier(event: KeyboardEvent) {
  return event.ctrlKey || event.metaKey || event.altKey;
}

function moveTab(event: KeyboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.shiftKey || commandModifier(event)) return;
  const shift = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (!shift || !(event.target instanceof HTMLButtonElement)) return;
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]"));
  const index = tabs.indexOf(event.target);
  if (index < 0) return;
  event.preventDefault();
  const next = tabs[(index + shift + tabs.length) % tabs.length]!;
  next.click();
}

function focusSelectedTab() {
  const active = document.querySelector<HTMLButtonElement>(".side-tabs [role=tab][aria-selected=true]");
  const target = active ?? record() ?? document.getElementById("main");
  target?.focus({ preventScroll: true });
}

function globalTabKey(event: KeyboardEvent) {
  if (["Escape", "Tab", "F6", "?"].includes(event.key)) return true;
  return (event.metaKey || event.ctrlKey) && ["k", "b", "=", "+", "-", "0"].includes(event.key);
}

function tabBarKey(event: KeyboardEvent<HTMLDivElement>, panel: string) {
  if (!sideTabKey(event.nativeEvent) || globalTabKey(event)) return;
  // Keep record, rail and navigation shortcuts in their own area. Native
  // activation of buttons still works; only the write command crosses panes.
  event.stopPropagation();
  if (event.key !== "/" || commandModifier(event) || event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (typing(event.target) || document.querySelector("dialog[open], :popover-open")) return;
  event.preventDefault();
  focusTabWriting(event.target, panel);
}

function focusTabWriting(target: EventTarget, panel: string) {
  const selected =
    target === document.activeElement &&
    target instanceof HTMLButtonElement &&
    target.matches("[role=tab][aria-selected=true]");
  if (!selected) return api.showRefusal("Select a side tab to focus its composer.");
  const path = workspacePath(panel);
  if (path && !sideCovered() && new URLSearchParams(location.search).get("panel") === panel && focusSplitWriting(path))
    return;
  api.showRefusal("No composer is available in this side view.");
}

// Keep duplicate labels distinct even when a narrow tab clips the end.
function labeledTabs(state?: HostState, directory?: NetworkDirectory) {
  const totals = new Map<string, number>();
  const tabs = sideState().slots.map(({ id, address }) => {
    const label = tabLabel(address, state, directory);
    const ordinal = (totals.get(label) ?? 0) + 1;
    totals.set(label, ordinal);
    return { id, address, label, ordinal };
  });
  return tabs.map(({ id, address, label, ordinal }) => ({
    id,
    address,
    label: totals.get(label)! > 1 ? `${ordinal} · ${label}` : label,
  }));
}

function SideTabBar({
  panel,
  state,
  closeTab,
}: {
  panel: string;
  state: HostState | undefined;
  closeTab: (tab: string) => void;
}) {
  const { active: slot } = sideState();
  const phone = location.pathname !== paths.codebase && (sideCovered() || mainCovered());
  const active = phone && sideCovered() ? null : slot?.id;
  const { data: directory } = useDirectory();
  const selected = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tab = selected.current;
    const list = tab?.parentElement;
    if (!tab || !list) return;
    const reveal = () => tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [active, phone, panel]);
  return (
    <div className="side-tabbar" onKeyDown={(event) => tabBarKey(event, panel)}>
      <div
        role="tablist"
        aria-label={phone ? "Workspace views" : "Side views"}
        className="side-tabs"
        onKeyDown={moveTab}
      >
        {phone && (
          <div className="side-tab main-tab" data-active={!active}>
            <button
              role="tab"
              aria-controls="main"
              aria-selected={!active}
              tabIndex={active ? -1 : 0}
              onClick={(event) => {
                revealMain();
                event.currentTarget.focus({ preventScroll: true });
              }}
              title={routeTab(location.pathname + location.search, state, directory)}
            >
              Main
            </button>
          </div>
        )}
        {labeledTabs(state, directory).map(({ id, address: tab, label }) => (
          <div className="side-tab" key={id} data-active={id === active} ref={id === active ? selected : undefined}>
            <button
              role="tab"
              aria-selected={id === active}
              title={tab}
              aria-controls="active-side-view"
              tabIndex={id === active ? 0 : -1}
              onClick={(event) => {
                activateSide(id);
                event.currentTarget.focus({ preventScroll: true });
              }}
            >
              {tab.startsWith("agent:") && (
                <Mark state={state} name={sideAgent(state, tab.slice(6))?.name ?? tab.slice(6)} size="xs" />
              )}
              {tab.startsWith("file:") && (
                <svg className="side-file-icon" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 2h5l3 3v9H4zM9 2v3h3" />
                </svg>
              )}
              <span>{label}</span>
            </button>
            <button className="side-tab-close" aria-label={`Close ${label} tab`} onClick={() => closeTab(id)}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="m5 5 6 6m0-6-6 6" />
              </svg>
            </button>
          </div>
        ))}
      </div>
      <button className="side-add" aria-label="Open in split" title="Open in split" onClick={chooseSplit}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 3v10M3 8h10" />
        </svg>
      </button>
      <button className="side-add" aria-label="Reopen closed tab" title="Reopen closed tab" onClick={reopenSide}>
        <ReopenGlyph />
      </button>
    </div>
  );
}

function sessionPanel(
  panel: string,
  place: Place,
  close: () => void,
  onQuoteTerminal: (to: string | null, text: string) => void,
) {
  const kind = panel.startsWith("browser:") ? "browser" : "terminal";
  const id = panel.slice(kind.length + 1);
  if (place.view === kind && (place.id === id || (kind === "browser" && isLocalId(place.id) && isLocalId(id))))
    return (
      <>
        <PanelHead what={kind === "terminal" ? "Terminal" : "Browser"} whose={id.slice(0, 8)} onClose={close} />
        <p className="panel-b">This {kind} is already open in the main view.</p>
      </>
    );
  return kind === "browser" ? (
    <BrowserView key={id} id={id} onClose={close} />
  ) : (
    <TerminalView key={id} id={id} onClose={close} onQuote={onQuoteTerminal} />
  );
}

// The live roster already carries the latest attempt. Historical stack headers
// need one exact ID, not a replay of this agent's readings on each host delta.
function stackTarget(panel: string, state: HostState | undefined, name: string | undefined) {
  const id = panel.startsWith("stack:") ? Number(panel.slice(6)) : NaN;
  const agent = state && name && Number.isSafeInteger(id) ? indexOf(state).byName.get(name) : undefined;
  const owner = agent?.id ?? name;
  const current = agent?.inference?.id === id ? agent.inference : undefined;
  return { owner, id, current };
}
function useStackInference(panel: string, state: HostState | undefined, name: string | undefined) {
  const live = useContext(Live);
  const { owner, id, current } = stackTarget(panel, state, name);
  const [header, setHeader] = useState<{ owner: string; row: Inference }>();
  useEffect(() => {
    if (!live || !owner || current || !Number.isSafeInteger(id) || id <= 0) return;
    let active = true;
    // An empty sequence window plus an explicit include. Older hosts return
    // the complete list, so check the ID before associating it with the panel.
    const edge = Number.MAX_SAFE_INTEGER;
    api.inferences(owner, 0, { from: edge, through: edge, include: [id] }).then(
      (rows) => {
        const row = rows.find((attempt) => attempt.id === id);
        if (active && row) setHeader({ owner, row });
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [live, owner, id, current]);
  return current ?? (header && header.owner === owner && header.row.id === id ? header.row : undefined);
}

export function Panel({
  panel,
  place,
  state,
  onQuoteTerminal,
}: {
  panel: string;
  place: Place;
  state?: HostState | undefined;
  onQuoteTerminal: (to: string | null, text: string) => void;
}) {
  const aside = useRef<HTMLElement>(null);
  const name = place.view === "trajectory" ? place.name : undefined;
  const inference = useStackInference(panel, state, name);
  const covered = mainCovered();
  useEffect(() => {
    if (!covered || document.querySelector("dialog:modal, :popover-open")) return;
    if (!aside.current?.contains(document.activeElement)) focusSelectedTab();
  }, [covered]);
  const closeTab = (tab: string) => {
    const inside = aside.current?.contains(document.activeElement);
    closeSide(tab);
    if (inside || covered || sideCovered()) requestAnimationFrame(focusSelectedTab);
  };
  const slot = sideState().active;
  const close = () => slot && closeTab(slot.id);
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.key === "Escape" &&
      !event.defaultPrevented &&
      !sideCovered() &&
      !document.querySelector("dialog:modal, :popover-open")
    ) {
      event.preventDefault();
      close();
    }
  };
  let content;
  const title = tabLabel(panel, state, useDirectory().data);
  const path = workspacePath(panel);
  if (path) content = renderWorkspace(panel, path, title, state);
  else if (panel.startsWith("terminal:") || panel.startsWith("browser:")) {
    content = sessionPanel(panel, place, close, onQuoteTerminal);
  } else content = renderPanelContent(panel, state, name, inference, close);
  return (
    <aside ref={aside} className="panel" aria-label="Side panel" tabIndex={-1} onKeyDown={onKeyDown}>
      {place.view === "codebase" && (
        <button
          type="button"
          className="codebase-return-to-code"
          onClick={() => {
            setParam("code", "1");
            requestAnimationFrame(() =>
              (
                document.querySelector<HTMLButtonElement>(".codebase-return-to-panel") ??
                document.querySelector<HTMLButtonElement>(".codebase-agent-split")
              )?.focus(),
            );
          }}
        >
          Return to code
        </button>
      )}
      <SideTabBar panel={panel} state={state} closeTab={closeTab} />
      <div role="tabpanel" aria-label={title} id="active-side-view" className="side-content" inert={sideCovered()}>
        {content}
      </div>
    </aside>
  );
}
