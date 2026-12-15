import { isLocalId } from "./local-browser.tsx";
// The side panel beside the main area: an inference's exact stack, a referenced file, or the messages between agents.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import { type HostState, type Inference, type Message, type MessageRecord, type Timeline } from "./api.ts";
import { contextOf, tokens } from "./facts.ts";
import { WorkPanel } from "./message-work.tsx";
import { Evidence, PanelHead } from "./evidence.tsx";
import { AgentPlace, ViewBeside } from "./instruments.tsx";
import { Mark, ReopenGlyph, viewTitle } from "./marks.tsx";
import { BrowserView } from "./browser.tsx";
import { TerminalView } from "./terminal.tsx";
import { useDirectory } from "./remote-directory.tsx";
import type { NetworkDirectory } from "../core/network.ts";
import { WorkspacePane } from "./workspace-pane.tsx";
import {
  chooseSplit,
  closeSide,
  go,
  openSide,
  paths,
  place as readPlace,
  reopenSide,
  setParam,
  sideTabs,
  type Place,
} from "./route.ts";
import { When } from "./shell.tsx";
import { ThreadActions, whoOf } from "./side-record.tsx";
import { blocksText, MessageView, Output, text } from "./trajectory.tsx";
import { Words } from "./words.tsx";
import { SentAttachments } from "./record-attachments.tsx";
import "./panel.css";

const bodyOf = (message: any) =>
  message.role === "system" ? text(message.sections ?? message.content) : blocksText(message.content);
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
  return renderStack(panel, name, inferences, close);
}
const SPECIAL_TAB_LABELS: Record<string, string> = {
  browse: "Floor",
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

function routeTab(path: string, state?: HostState, directory?: NetworkDirectory) {
  const target = readPlace(path.split("?")[0]);
  switch (target.view) {
    case "task":
      return state?.tasks.find((t) => t.id === target.id)?.title ?? `Task ${target.id}`;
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
        floor: "Floor",
        catchUp: "Catch up",
        nucleus: "Nucleus",
        timeline: "Time",
        tasks: "Tasks",
        observations: "Observations",
        changes: "Git changes",
        codebase: "Codebase",
      }[target.view];
  }
}

function workspacePath(panel: string) {
  if (panel.startsWith("agent:")) return paths.trajectory(panel.slice(6));
  if (panel === "changes:") return paths.changes;
  if (panel === "browse:") return paths.floor;
  if (!panel.startsWith("route:/")) return null;
  const url = new URL(panel.slice(6), location.origin);
  if (url.origin !== location.origin) return null;
  url.searchParams.delete("panel");
  url.searchParams.delete("tab");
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
              {tab.startsWith("agent:") && (
                <Mark state={state} name={sideAgent(state, tab.slice(6))?.name ?? tab.slice(6)} size="xs" />
              )}
              {tab.startsWith("file:") && (
                <svg className="side-file-icon" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 2h5l3 3v9H4zM9 2v3h3" />
                </svg>
              )}
              <span>{tabLabel(tab, state, directory)}</span>
            </button>
            <button
              className="side-tab-close"
              aria-label={`Close ${tabLabel(tab, state, directory)} tab`}
              onClick={() => closeTab(tab)}
            >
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
  const title = tabLabel(panel, state, useDirectory().data);
  const path = workspacePath(panel);
  if (path) content = renderWorkspace(panel, path, title, state);
  else if (panel.startsWith("terminal:") || panel.startsWith("browser:")) {
    content = sessionPanel(panel, place, close, onQuoteTerminal);
  } else content = renderPanelContent(panel, state, name, inferences, close);
  return (
    <aside ref={aside} className="panel" aria-label="Side panel" tabIndex={-1} onKeyDown={onKeyDown}>
      {place.view === "codebase" && (
        <button
          type="button"
          className="codebase-return-to-code"
          onClick={() => {
            setParam("code", "1");
            requestAnimationFrame(() =>
              document.querySelector<HTMLButtonElement>(".codebase-return-to-panel")?.focus(),
            );
          }}
        >
          Return to code
        </button>
      )}
      <SideTabBar panel={panel} state={state} closeTab={closeTab} />
      <div role="tabpanel" aria-label={title} id="active-side-view" className="side-content">
        {content}
      </div>
    </aside>
  );
}
