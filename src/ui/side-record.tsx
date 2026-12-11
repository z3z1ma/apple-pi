// The normal committed record, reused by the side panel and inline Ask answers.
import { useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import * as api from "./api.ts";
import { splitRefs } from "../references.ts";
import { copyEvidence, elementOf, isMenuKey, menuPoint, useEvidenceMenu } from "./evidence-menu.tsx";
import type { DeliveryDetails, HostState, Message, StoredEntry, TrajectoryInfo } from "./api.ts";
import { Workspace } from "./views/host.tsx";
import { callsOf, deliveredWords, headText, wordsOf } from "./record-facts.ts";
import { go, paths } from "./route.ts";
import { When } from "./shell.tsx";
import { MessageView, Output } from "./trajectory.tsx";
import { Words } from "./words.tsx";
import { HumanMark, Mark } from "./marks.tsx";
import { SentAttachments } from "./record-attachments.tsx";
import "./side-record.css";

export const whoOf = (message: any, name?: string) =>
  message.role === "system"
    ? "system prompt and tools"
    : message.role === "toolResult"
      ? `${message.toolName} result`
      : message.role === "assistant"
        ? `assistant · ${name ?? message.model}`
        : message.role === "custom"
          ? `custom · ${message.customType}`
          : message.role;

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
  if (error)
    return (
      <p className="fact-line fail-fact" role="alert">
        {error}
      </p>
    );
  if (!entries) return <p className="fact-line">Reading…</p>;
  if (!entries.length) return <p className="fact-line">No entries yet.</p>;
  return entries.map((row) => <SideEntry key={row.entry.id} row={row} name={name} />);
}

function isConversationEntry({ entry, source }: StoredEntry) {
  if (entry.type === "custom_message") return source === "human" || source === "peer";
  if (entry.type !== "message") return false;
  return entry.message.role === "user" || (entry.message.role === "assistant" && Boolean(wordsOf(entry.message)));
}

function conversationGroups(entries: StoredEntry[]) {
  const groups: { conversation: boolean; rows: StoredEntry[] }[] = [];
  for (const row of entries) {
    const conversation = isConversationEntry(row);
    const tail = groups.at(-1);
    if (!conversation && tail && !tail.conversation) tail.rows.push(row);
    else groups.push({ conversation, rows: [row] });
  }
  return groups;
}

function DeliveredSideWords({ row }: { row: StoredEntry }) {
  const { entry } = row;
  if (entry.type !== "custom_message") return null;
  const details = entry.details as DeliveryDetails | undefined;
  const words = deliveredWords(entry.content, details);
  const text = details?.sender || details?.task != null ? words.replace(/^From: [^\n]*\n\n/, "") : words;
  return (
    <>
      <Words className="said" text={text} />
      <SentAttachments ids={details?.attachments} previews={false} />
    </>
  );
}

function SideConversationWords({ row }: { row: StoredEntry }) {
  const { entry } = row;
  if (entry.type === "message" && (entry.message.role === "user" || entry.message.role === "assistant")) {
    return <SideWords message={entry.message} />;
  }
  return <DeliveredSideWords row={row} />;
}

function messageRange(selection: Selection | null, owner: HTMLElement): Range | undefined {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  return owner.contains(range.startContainer) && owner.contains(range.endContainer) ? range : undefined;
}

function rangeHit(rect: DOMRect, x: number, y: number) {
  return rect.width > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

// A range spanning Markdown blocks also includes full-width element rectangles.
// Test the selected text runs, so clicking adjacent whitespace stays native.
function selectedRunAt(range: Range, x: number, y: number) {
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const part = document.createRange();
  for (let node = root instanceof Text ? root : walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    part.setStart(node, node === range.startContainer ? range.startOffset : 0);
    part.setEnd(node, node === range.endContainer ? range.endOffset : (node.textContent?.length ?? 0));
    if ([...part.getClientRects()].some((rect) => rangeHit(rect, x, y))) return true;
  }
  return false;
}

function selectedMessageText(event: MouseEvent<HTMLDivElement>): string | undefined {
  if (
    event.defaultPrevented ||
    (event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === "touch")
  )
    return;
  const target = elementOf(event.target as Node);
  if (target?.closest('a, button, [role="link"], input, textarea, [contenteditable]')) return;
  const selection = getSelection();
  const range = messageRange(selection, event.currentTarget);
  if (!range || !selectedRunAt(range, event.clientX, event.clientY)) return;
  const text = selection!.toString();
  return text.trim() ? text : undefined;
}

function SideConversationEntry({
  row,
  name,
  owner,
  state,
}: {
  row: StoredEntry;
  name: string;
  owner: string;
  state: HostState | undefined;
}) {
  const { pick } = useContext(Workspace);
  const menu = useEvidenceMenu();
  const opener = useRef<HTMLButtonElement>(null);
  const { entry, source } = row;
  const delivery = entry.type === "custom_message" ? (entry.details as DeliveryDetails | undefined) : undefined;
  const human = source === "human" || (entry.type === "message" && entry.message.role === "user");
  const speaker = human ? "You" : (delivery?.sender ?? name);
  const label = `Message #${row.seq}`;
  const attach = { label: "Attach message to draft", run: () => pick(`entry:${owner}/${entry.id}`) };
  const openActions = (source: HTMLButtonElement) => menu.open(source, menuPoint(source), label, [attach], true);
  return (
    <article className="side-conversation-turn">
      <header className="side-speaker">
        {human ? <HumanMark size="xs" /> : <Mark state={state} name={speaker} size="xs" />}
        <b title={speaker}>{speaker}</b>
        <When at={entry.timestamp} />
        <button
          className="side-entry-address"
          title={`Open full record at #${row.seq}`}
          aria-label={`Open record at entry ${row.seq}`}
          onClick={() => go(paths.trajectory(name, entry.id))}
        >
          #{row.seq}
        </button>
        <button
          className="side-message-actions"
          type="button"
          title="Message actions"
          aria-label={`Message actions for entry ${row.seq}`}
          aria-haspopup="menu"
          ref={opener}
          onClick={(event) => openActions(event.currentTarget)}
          onKeyDown={(event) => {
            if (!isMenuKey(event)) return;
            event.preventDefault();
            event.stopPropagation();
            openActions(event.currentTarget);
          }}
        >
          ⋯
        </button>
      </header>
      <div
        className="side-message-body"
        onContextMenu={(event) => {
          const text = selectedMessageText(event);
          if (text === undefined || !opener.current) return;
          event.preventDefault();
          event.stopPropagation();
          menu.open(
            opener.current,
            { x: event.clientX, y: event.clientY },
            label,
            [{ label: "Copy selected text", run: () => copyEvidence(text) }, attach],
            true,
          );
        }}
      >
        <SideConversationWords row={row} />
      </div>
      {menu.menu}
    </article>
  );
}

function SideConversationRows({
  entries,
  error,
  name,
  owner,
  state,
}: {
  entries: StoredEntry[] | null;
  error: string;
  name: string;
  owner: string;
  state: HostState | undefined;
}) {
  if (!entries?.length || error) return <SideRecordRows entries={entries} error={error} name={name} />;
  return conversationGroups(entries).map(({ conversation, rows }) =>
    conversation ? (
      <SideConversationEntry key={rows[0]!.entry.id} row={rows[0]!} name={name} owner={owner} state={state} />
    ) : (
      <details className="side-conversation-activity" key={rows[0]!.seq}>
        <summary>
          {rows.length} {rows.length === 1 ? "activity entry" : "activity entries"}
        </summary>
        <SideRecordRows entries={rows} name={name} error="" />
      </details>
    ),
  );
}

function AnswerActions({ agent, entries, refs }: { agent: TrajectoryInfo; entries: StoredEntry[]; refs: string[] }) {
  const { pick, draft } = useContext(Workspace);
  const answer = entries.findLast(
    (row) =>
      row.seq > (agent.parent_seq ?? -1) &&
      row.entry.type === "message" &&
      row.entry.message.role === "assistant" &&
      wordsOf(row.entry.message) &&
      !callsOf(row.entry.message).length,
  );
  if (!answer || answer.entry.type !== "message") return null;
  const words = wordsOf(answer.entry.message);
  const answerRef = `entry:${agent.id}/${answer.entry.id}`;
  const prepare = () => {
    const question = entries.find((row) => row.seq > (agent.parent_seq ?? -1) && row.source === "human");
    const evidence = question ? splitRefs(headText({ entries: [question] })).refs : [];
    draft({
      task: null,
      path: answerRef,
      revision: "",
      refs: [...new Set([...refs, ...evidence])],
      text: words.slice(0, 12000) + (words.length > 12000 ? "\n\n[Excerpt; full answer in attached reference.]" : ""),
    });
  };
  return (
    <>
      <button className="btn small" onClick={() => pick(answerRef)}>
        Attach answer
      </button>
      <button className="btn small primary" onClick={prepare}>
        Draft answer to agent
      </button>
    </>
  );
}

function SideRecordRange({ entries }: { entries: StoredEntry[] | null }) {
  if (!entries?.length) return null;
  return (
    <p className="side-record-range">
      <span className="side-record-range-label">Entries </span>#{entries[0]!.seq}
      {entries.length > 1 && `–${entries.at(-1)!.seq}`}
    </p>
  );
}

function SideRecordToolbar({
  address,
  agent,
  entries,
  before,
  atEnd,
  refs,
  earlier,
  latest,
}: {
  address: string;
  agent: TrajectoryInfo | undefined;
  entries: StoredEntry[] | null;
  before: number | undefined;
  atEnd: boolean;
  refs: string[];
  earlier: () => void;
  latest: () => void;
}) {
  return (
    <div className="side-record-actions">
      <div className="side-record-links">
        {agent && <span className="label">{agent.state}</span>}
        <button className="side-record-open" onClick={() => go(paths.trajectory(address))}>
          Open full record <span aria-hidden="true">↗</span>
        </button>
        <SideRecordRange entries={entries} />
        <nav className="side-record-page" aria-label="Side record history">
          <button disabled={!entries?.length || entries[0]!.seq <= 1} onClick={earlier}>
            Earlier
          </button>
          <button disabled={before === undefined && atEnd} onClick={latest}>
            Latest
          </button>
        </nav>
      </div>
      {agent?.sideThread && entries && before === undefined && (
        <div className="side-answer-actions">
          <AnswerActions agent={agent} entries={entries} refs={refs} />
        </div>
      )}
    </div>
  );
}

function useSideEntries(name: string, before: number | undefined, latest: HostState | number | null | undefined) {
  const [result, setResult] = useState<{ before?: number; entries: StoredEntry[] | null; error: string }>();
  useEffect(() => {
    let current = true;
    api.entriesWindow(name, before === undefined ? {} : { before }).then(
      (entries) => {
        if (current) setResult({ ...(before !== undefined && { before }), entries, error: "" });
      },
      (e: Error) => {
        if (current) setResult({ ...(before !== undefined && { before }), entries: null, error: e.message });
      },
    );
    return () => {
      current = false;
    };
  }, [name, latest, before]);
  return result?.before === before ? result : undefined;
}

function sideRevision(
  conversation: boolean,
  before: number | undefined,
  agent: TrajectoryInfo | undefined,
  state: HostState | undefined,
) {
  if (before !== undefined) return undefined;
  return conversation ? agent?.last_seq : state;
}

function sideAddresses(agent: TrajectoryInfo | undefined, name: string) {
  return {
    address: agent?.sideThread ? agent.id : (agent?.name ?? name),
    owner: agent?.id ?? name,
  };
}

function atRecordEnd(body: HTMLElement) {
  return body.scrollHeight - body.scrollTop - body.clientHeight < 48;
}

function scrollToRecordEnd(body: HTMLElement | null) {
  if (body) body.scrollTop = body.scrollHeight;
}

// A side record follows committed entries without taking over the main record's keyboard navigation or composer.
export function SideRecord({
  name,
  state,
  refs = [],
  conversation = false,
}: {
  name: string;
  state: HostState | undefined;
  refs?: string[];
  conversation?: boolean;
}) {
  const [before, setBefore] = useState<number>();
  const [atEnd, setAtEnd] = useState(true);
  const scroll = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const agent = state?.trajectories.find((t) => t.name === name || t.id === name);
  const latest = sideRevision(conversation, before, agent, state);
  const result = useSideEntries(name, before, latest);
  const { entries, error } = result ?? { entries: null, error: "" };
  useLayoutEffect(() => {
    const body = scroll.current;
    if (!body || !entries) return;
    if (following.current) scrollToRecordEnd(body);
    setAtEnd(atRecordEnd(body));
  }, [entries]);
  const { address, owner } = sideAddresses(agent, name);
  return (
    <>
      <SideRecordToolbar
        address={address}
        agent={agent}
        entries={entries}
        before={before}
        atEnd={atEnd}
        refs={refs}
        earlier={() => {
          following.current = false;
          if (scroll.current) scroll.current.scrollTop = 0;
          setBefore(entries![0]!.seq);
        }}
        latest={() => {
          following.current = true;
          if (before !== undefined) setBefore(undefined);
          else {
            scrollToRecordEnd(scroll.current);
            setAtEnd(true);
          }
        }}
      />
      <div
        className={conversation ? "panel-b side-record side-conversation" : "panel-b side-record"}
        ref={scroll}
        role="region"
        aria-label={`${agent ? agent.name : name} side record`}
        aria-busy={!result}
        tabIndex={0}
        onScroll={(event) => {
          if (!entries) return;
          const end = atRecordEnd(event.currentTarget);
          if (before === undefined) following.current = end;
          setAtEnd(end);
        }}
      >
        {conversation ? (
          <SideConversationRows entries={entries} error={error} name={address} owner={owner} state={state} />
        ) : (
          <SideRecordRows entries={entries} error={error} name={address} />
        )}
      </div>
    </>
  );
}
