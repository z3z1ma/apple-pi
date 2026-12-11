// The side panel beside the main area: an inference's exact stack, a referenced file, or the messages between agents.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import { EphemeralResult } from "./ephemeral.tsx";
import {
  type HostState,
  type Inference,
  type Message,
  type MessageRecord,
  type StoredEntry,
  type Timeline,
} from "./api.ts";
import { contextOf, tokens } from "./facts.ts";
import { Evidence, PanelHead } from "./evidence.tsx";
import { AgentPlace, ViewBeside } from "./instruments.tsx";
import { GitGlyph, Mark, viewTitle } from "./marks.tsx";
import { TerminalView } from "./terminal.tsx";
import { WorkspaceChanges } from "./workspace-changes.tsx";
import { closeSide, go, openSide, paths, recentlyClosedTabs, reopenSide, sideTabs, type Place } from "./route.ts";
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
      <PanelHead
        what="What the model saw"
        {...stackTitle(known, inferences.some((i) => i.id === id) ? name : undefined, id)}
        onClose={close}
      />
      {known ? (
        <StackPanel
          id={id}
          inference={inferences.find((i) => i.id === id)}
          name={inferences.some((i) => i.id === id) ? name : undefined}
        />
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
  inferences: Inference[],
  close: () => void,
) {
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
  return renderStack(panel, name, inferences, close);
}
const SPECIAL_TAB_LABELS: Record<string, string> = {
  browse: "Add view",
  changes: "Changes",
  stack: "Stack",
  compare: "Stack edit",
  ephemeral: "Ephemeral answer",
};
function tabLabel(address: string, state?: HostState): string {
  const colon = address.indexOf(":");
  const kind = address.slice(0, colon);
  const value = address.slice(colon + 1);
  if (kind === "agent") return state?.trajectories.find((t) => t.id === value)?.name ?? value;
  if (kind === "terminal") return `Terminal ${value.slice(0, 8)}`;
  if (kind === "file") return value.split("/").at(-1) || value;
  if (kind === "view") return viewTitle(value);
  return `${SPECIAL_TAB_LABELS[kind] ?? kind} ${value}`.trim();
}

function SideWords({ message }: { message: Message }) {
  const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
  return (blocks ?? []).map((block, i) =>
    block.type === "text" ? (
      <Words key={i} className="said" text={block.text} />
    ) : (
      <MessageView key={i} message={{ ...message, content: [block] }} />
    ),
  );
}

function SideEntry({ row, name }: { row: StoredEntry; name: string }) {
  const { entry, seq } = row;
  const message = entry.type === "message" ? entry.message : null;
  const authored = message && (message.role === "assistant" || message.role === "user");
  const title = message ? whoOf(message) : entry.type;
  const body = message ? <MessageView message={message} /> : <Output value={JSON.stringify(entry, null, 2)} head />;
  return (
    <article className="side-entry" data-authored={Boolean(authored)}>
      <p className="fact-line">
        <button className="link" onClick={() => go(paths.trajectory(name, entry.id))}>
          #{seq}
        </button>
        <b>{title}</b>
        <When at={entry.timestamp} />
      </p>
      {authored ? (
        <SideWords message={message} />
      ) : (
        <details>
          <summary>{title}</summary>
          {body}
        </details>
      )}
    </article>
  );
}

function SideRecordRows({ error, entries, name }: { error: string; entries: StoredEntry[] | null; name: string }) {
  if (error) return <p className="fact-line">{error}</p>;
  if (!entries) return <p className="fact-line">Reading…</p>;
  if (!entries.length) return <p className="fact-line">No entries yet.</p>;
  return entries.map((row) => <SideEntry key={row.entry.id} row={row} name={name} />);
}

// A side record follows committed entries without taking over the main record's keyboard navigation or composer.
function AgentBeside({ name, state, close }: { name: string; state: HostState | undefined; close: () => void }) {
  const [entries, setEntries] = useState<StoredEntry[] | null>(null);
  const [error, setError] = useState("");
  const [before, setBefore] = useState<number>();
  const scroll = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const agent = state?.trajectories.find((t) => t.name === name || t.id === name);
  useEffect(() => {
    let current = true;
    api.entriesWindow(name, before === undefined ? {} : { before }).then(
      (rows) => {
        if (current) {
          setEntries(rows);
          setError("");
        }
      },
      (e: Error) => {
        if (current) setError(e.message);
      },
    );
    return () => {
      current = false;
    };
  }, [name, state, before]);
  useEffect(() => {
    const body = scroll.current;
    if (body && following.current) body.scrollTop = body.scrollHeight;
  }, [entries]);
  return (
    <>
      <PanelHead what="Agent record" whose={agent?.name ?? name} onClose={close} />
      <div className="side-record-actions">
        {agent && <span className="label">{agent.state}</span>}
        <button className="link" onClick={() => go(paths.trajectory(name))}>
          Open full record
        </button>
        <button
          className="link"
          disabled={!entries?.length || entries[0]!.seq <= 1}
          onClick={() => {
            following.current = false;
            if (scroll.current) scroll.current.scrollTop = 0;
            setBefore(entries![0]!.seq);
          }}
        >
          Earlier
        </button>
        <button
          className="link"
          disabled={before === undefined}
          onClick={() => {
            following.current = true;
            setBefore(undefined);
          }}
        >
          Latest
        </button>
      </div>
      <div
        className="panel-b side-record"
        ref={scroll}
        onScroll={() => {
          const body = scroll.current;
          if (body) following.current = body.scrollHeight - body.scrollTop - body.clientHeight < 48;
        }}
      >
        <SideRecordRows entries={entries} error={error} name={name} />
      </div>
    </>
  );
}

type SideChoiceItem = { address: string; title: string; detail?: string };
type SideGroup = { label: string; items: SideChoiceItem[] };
const SIDE_PAGE_SIZE = 8;
const SIDE_PREVIEW_SIZE = 2;

function sideGroups(state: HostState | undefined): SideGroup[] {
  const closed = recentlyClosedTabs().filter((tab) => !sideTabs().includes(tab));
  return [
    { label: "Recently closed", items: closed.map((address) => ({ address, title: tabLabel(address, state) })) },
    {
      label: "Agents",
      items: [...(state?.trajectories ?? [])]
        .sort(
          (a, b) =>
            Number(b.state === "running") - Number(a.state === "running") ||
            (b.last_entry_at ?? b.created_at).localeCompare(a.last_entry_at ?? a.created_at),
        )
        .map((agent) => ({ address: `agent:${agent.name}`, title: agent.name, detail: agent.purpose ?? agent.state })),
    },
    {
      label: "Terminals",
      items:
        state?.terminals.map((term) => ({
          address: `terminal:${term.id}`,
          title: `${term.foreground} · ${term.id.slice(0, 8)}`,
        })) ?? [],
    },
    {
      label: "Instruments",
      items:
        state?.views.map((view) => ({
          address: `view:${view.path}`,
          title: `${viewTitle(view.path)} · ${view.agent}`,
        })) ?? [],
    },
  ];
}

function SideChoice({ item }: { item: SideChoiceItem }) {
  return (
    <button className="side-choice" onClick={() => openSide(item.address)} title={item.title}>
      <span className="side-choice-title">{item.title}</span>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M5 4l4 4-4 4" />
      </svg>
    </button>
  );
}

function SidePreview({ group, show }: { group: SideGroup; show: () => void }) {
  if (!group.items.length) return null;
  return (
    <section className="side-group" aria-label={group.label}>
      <h3 className="label">
        {group.label} <span className="count">{group.items.length}</span>
        {group.items.length > SIDE_PREVIEW_SIZE && (
          <button className="link" onClick={show} aria-label={`Show all ${group.label.toLowerCase()}`}>
            Show all →
          </button>
        )}
      </h3>
      {group.items.slice(0, SIDE_PREVIEW_SIZE).map((item) => (
        <SideChoice key={item.address} item={item} />
      ))}
    </section>
  );
}

function SideResults({
  groups,
  category,
  query,
  page,
  setPage,
}: {
  groups: SideGroup[];
  category: string;
  query: string;
  page: number;
  setPage: (page: number) => void;
}) {
  const matches = groups
    .filter((group) => !category || group.label === category)
    .flatMap((group) =>
      group.items.filter((item) => `${item.title} ${item.detail ?? ""} ${item.address}`.toLowerCase().includes(query)),
    )
    .sort((a, b) => a.title.localeCompare(b.title) || a.address.localeCompare(b.address));
  const pages = Math.max(1, Math.ceil(matches.length / SIDE_PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const start = current * SIDE_PAGE_SIZE;
  return (
    <section className="side-group" aria-label="Matching side views">
      <div className="side-pagination">
        <span role="status">
          {matches.length
            ? `${start + 1}–${Math.min(start + SIDE_PAGE_SIZE, matches.length)} of ${matches.length}`
            : "No matching views"}
        </span>
        <button className="btn" disabled={current === 0} onClick={() => setPage(current - 1)}>
          Previous
        </button>
        <button className="btn" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>
          Next
        </button>
      </div>
      {matches.slice(start, start + SIDE_PAGE_SIZE).map((item) => (
        <SideChoice key={item.address} item={item} />
      ))}
    </section>
  );
}

function SideBrowser({ state, close }: { state: HostState | undefined; close: () => void }) {
  const [reference, setReference] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(0);
  const groups = sideGroups(state);
  const query = search.trim().toLowerCase();
  const choose = (label: string) => {
    setCategory(label);
    setPage(0);
  };
  return (
    <>
      <PanelHead what="Open beside" onClose={close} />
      <div className="side-browser">
        <div className="side-browser-controls">
          <button className="side-choice side-workspace" onClick={() => openSide("changes:")}>
            <GitGlyph />
            <span>Workspace changes</span>
            <span className="label">Git →</span>
          </button>
          <div className="form side-search">
            <label htmlFor="side-search">Find a side view</label>
            <input
              id="side-search"
              placeholder="Search agents, terminals, instruments…"
              value={search}
              onChange={(event) => {
                setSearch(event.currentTarget.value);
                setPage(0);
              }}
            />
            <div className="side-categories" aria-label="View category">
              <button className="btn" aria-pressed={!category} onClick={() => choose("")}>
                All
              </button>
              {groups
                .filter((group) => group.items.length > 0 || group.label === category)
                .map((group) => (
                  <button
                    key={group.label}
                    className="btn"
                    aria-pressed={category === group.label}
                    onClick={() => choose(group.label)}
                  >
                    {group.label} <span className="count">{group.items.length}</span>
                  </button>
                ))}
            </div>
          </div>
          <form
            className="form side-reference"
            onSubmit={(event) => {
              event.preventDefault();
              const value = reference.trim();
              if (value)
                openSide(
                  /^(file|entry|message|view|stack|compare|exchange|ephemeral):/.test(value) ? value : `file:${value}`,
                );
            }}
          >
            <label htmlFor="side-reference">File path or evidence reference</label>
            <div className="side-reference-row">
              <input
                id="side-reference"
                value={reference}
                onChange={(event) => setReference(event.currentTarget.value)}
                required
              />
              <button className="btn primary">Open reference</button>
            </div>
          </form>
        </div>
        <div className="side-browser-results" key={`${category}:${query}`}>
          {category || query ? (
            <SideResults groups={groups} category={category} query={query} page={page} setPage={setPage} />
          ) : (
            groups.map((group) => <SidePreview key={group.label} group={group} show={() => choose(group.label)} />)
          )}
        </div>
      </div>
    </>
  );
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
  const tabs = sideTabs();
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
  }, [panel]);
  return (
    <div className="side-tabbar">
      <div role="tablist" aria-label="Side views" className="side-tabs">
        {tabs.map((tab, index) => (
          <div className="side-tab" key={tab} data-active={tab === panel} ref={tab === panel ? selected : undefined}>
            <button
              role="tab"
              aria-selected={tab === panel}
              title={tab}
              aria-controls="active-side-view"
              tabIndex={tab === panel ? 0 : -1}
              onClick={() => openSide(tab)}
              onKeyDown={(event) => {
                const shift = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                if (!shift) return;
                event.preventDefault();
                const next = (index + shift + tabs.length) % tabs.length;
                openSide(tabs[next]!);
                requestAnimationFrame(() =>
                  document.querySelector<HTMLButtonElement>(`.side-tabs [role=tab][aria-selected=true]`)?.focus(),
                );
              }}
            >
              {tab.startsWith("agent:") && <Mark state={state} name={tabLabel(tab, state)} size="xs" />}
              {tab.startsWith("file:") && (
                <svg className="side-file-icon" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 2h5l3 3v9H4zM9 2v3h3" />
                </svg>
              )}
              <span>{tabLabel(tab, state)}</span>
            </button>
            <button
              className="side-tab-close"
              aria-label={`Close ${tabLabel(tab, state)} tab`}
              onClick={() => closeTab(tab)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="m5 5 6 6m0-6-6 6" />
              </svg>
            </button>
          </div>
        ))}
      </div>
      <button className="side-add" aria-label="Add side view" title="Add side view" onClick={() => openSide("browse:")}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 3v10M3 8h10" />
        </svg>
      </button>
      <button
        className="side-add"
        aria-label="Reopen closed side view"
        title="Reopen closed side view"
        onClick={reopenSide}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 3v4h4M3 7l2-2a5 5 0 1 1 3.5 8.5" />
        </svg>
      </button>
    </div>
  );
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
  const [inferences, setInferences] = useState<Inference[]>([]);
  const aside = useRef<HTMLElement>(null);
  const name = place.view === "trajectory" ? place.name : undefined;
  useEffect(() => {
    if (name && panel.startsWith("stack:")) api.inferences(name).then(setInferences, () => setInferences([]));
  }, [name, state, panel]);
  const closeTab = (tab: string) => {
    const inside = aside.current?.contains(document.activeElement);
    closeSide(tab);
    if (inside)
      requestAnimationFrame(() => {
        const active = document.querySelector<HTMLButtonElement>(".side-tabs [role=tab][aria-selected=true]");
        if (active) active.focus({ preventScroll: true });
        else (record() ?? document.getElementById("main"))?.focus({ preventScroll: true });
      });
  };
  const close = () => closeTab(panel);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[popover]:popover-open")) close();
  };
  let content;
  if (panel.startsWith("agent:")) content = <AgentBeside name={panel.slice(6)} state={state} close={close} />;
  else if (/^ephemeral:\d+$/.test(panel))
    content = (
      <>
        <PanelHead what="Ephemeral answer" onClose={close} />
        <div className="side-page">
          <EphemeralResult id={Number(panel.slice(10))} state={state} />
        </div>
      </>
    );
  else if (panel.startsWith("terminal:")) {
    const id = panel.slice(9);
    content =
      place.view === "terminal" && place.id === id ? (
        <>
          <PanelHead what="Terminal" whose={id.slice(0, 8)} onClose={close} />
          <p className="panel-b">This terminal is already open in the main view.</p>
        </>
      ) : (
        <TerminalView id={id} onClose={close} onQuote={onQuoteTerminal} />
      );
  } else if (panel === "browse:") content = <SideBrowser state={state} close={close} />;
  else if (panel === "changes:")
    content = (
      <>
        <PanelHead what="Workspace changes" onClose={close} />
        <div className="side-page">
          <WorkspaceChanges />
        </div>
      </>
    );
  else content = renderPanelContent(panel, state, name, inferences, close);
  return (
    <aside ref={aside} className="panel" aria-label="Side panel" tabIndex={-1} onKeyDown={onKeyDown}>
      <SideTabBar panel={panel} state={state} closeTab={closeTab} />
      <div
        role="tabpanel"
        aria-label={tabLabel(panel, state)}
        id="active-side-view"
        className="side-content"
        key={panel}
      >
        {content}
      </div>
    </aside>
  );
}
