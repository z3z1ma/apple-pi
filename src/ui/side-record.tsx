// Compact committed entries for inline Git Ask answers. Split chats use the full record.
import { memo, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { splitRefs } from "../references.ts";
import type { HostState, Message, StoredEntry, TrajectoryInfo } from "./api.ts";
import { Workspace } from "./views/host.tsx";
import { callsOf, headText, wordsOf } from "./record-facts.ts";
import { go, paths } from "./route.ts";
import { When } from "./shell.tsx";
import { MessageView, Output } from "./trajectory.tsx";
import { Words } from "./words.tsx";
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

const SideRecordRows = memo(function SideRecordRows({
  error,
  entries,
  name,
}: {
  error: string;
  entries: StoredEntry[] | null;
  name: string;
}) {
  if (error)
    return (
      <p className="fact-line fail-fact" role="alert">
        {error}
      </p>
    );
  if (!entries) return <p className="fact-line">Reading…</p>;
  if (!entries.length) return <p className="fact-line">No entries yet.</p>;
  return entries.map((row) => <SideEntry key={row.entry.id} row={row} name={name} />);
});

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

function useSideEntries(
  name: string,
  before: number | undefined,
  latest: HostState | undefined,
  agent: TrajectoryInfo | undefined,
) {
  const [result, setResult] = useState<{ before?: number; entries: StoredEntry[] | null; error: string }>();
  // Entries are immutable. Other agents' updates must not restart an in-flight
  // page or reread a settled one. Keep snapshot refreshes for unknown records
  // and retry a failed read when the next host snapshot arrives.
  const seq = before === undefined ? agent?.last_seq : undefined;
  const fallback = seq === undefined ? latest : undefined;
  const [retry, setRetry] = useState(0);
  const failed = useRef(false);
  useEffect(() => {
    if (seq !== undefined && failed.current) setRetry((n) => n + 1);
  }, [latest]);
  useEffect(() => {
    failed.current = false;
    const controller = new AbortController();
    api.entriesWindow(name, before === undefined ? {} : { before }, api.PAGE, controller.signal).then(
      (entries) => {
        if (!controller.signal.aborted) setResult({ ...(before !== undefined && { before }), entries, error: "" });
      },
      (e: Error) => {
        if (controller.signal.aborted) return;
        failed.current = true;
        setResult({ ...(before !== undefined && { before }), entries: null, error: e.message });
      },
    );
    return () => controller.abort();
  }, [name, before, agent?.id, seq, fallback, retry]);
  return result?.before === before ? result : undefined;
}

// Keep the return-to-source actions in the outer workspace, not the fork's draft.
export function ThreadActions({ agent, state }: { agent: TrajectoryInfo; state: HostState }) {
  const entries = useSideEntries(agent.id, undefined, state, agent)?.entries;
  if (!entries) return null;
  return (
    <div className="side-answer-actions">
      <AnswerActions agent={agent} entries={entries} refs={[]} />
    </div>
  );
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
}: {
  name: string;
  state: HostState | undefined;
  refs?: string[];
}) {
  const [before, setBefore] = useState<number>();
  const [atEnd, setAtEnd] = useState(true);
  const scroll = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const agent = state?.trajectories.find((t) => t.name === name || t.id === name);
  const latest = before === undefined ? state : undefined;
  const result = useSideEntries(name, before, latest, agent);
  const { entries, error } = result ?? { entries: null, error: "" };
  useLayoutEffect(() => {
    const body = scroll.current;
    if (!body || !entries) return;
    if (following.current) scrollToRecordEnd(body);
    setAtEnd(atRecordEnd(body));
  }, [entries]);
  const address = agent?.sideThread ? agent.id : (agent?.name ?? name);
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
        className="panel-b side-record"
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
        <SideRecordRows entries={entries} error={error} name={address} />
      </div>
    </>
  );
}
