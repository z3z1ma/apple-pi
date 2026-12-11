// The normal committed record, reused by the side panel and inline Ask answers.
import { useContext, useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { splitRefs } from "../references.ts";
import type { HostState, Message, StoredEntry, TrajectoryInfo } from "./api.ts";
import { Workspace } from "./views/host.tsx";
import { callsOf, headText, wordsOf } from "./record-facts.ts";
import { go, paths } from "./route.ts";
import { When } from "./shell.tsx";
import { MessageView, Output } from "./trajectory.tsx";
import { Words } from "./words.tsx";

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
  if (error) return <p className="fact-line">{error}</p>;
  if (!entries) return <p className="fact-line">Reading…</p>;
  if (!entries.length) return <p className="fact-line">No entries yet.</p>;
  return entries.map((row) => <SideEntry key={row.entry.id} row={row} name={name} />);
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

function SideRecordToolbar({
  address,
  agent,
  entries,
  before,
  refs,
  earlier,
  latest,
}: {
  address: string;
  agent: TrajectoryInfo | undefined;
  entries: StoredEntry[] | null;
  before: number | undefined;
  refs: string[];
  earlier: () => void;
  latest: () => void;
}) {
  return (
    <div className="side-record-actions">
      {agent && <span className="label">{agent.state}</span>}
      <button className="link" onClick={() => go(paths.trajectory(address))}>
        Open full record
      </button>
      {agent?.sideThread && entries && before === undefined && (
        <AnswerActions agent={agent} entries={entries} refs={refs} />
      )}
      <button className="link" disabled={!entries?.length || entries[0]!.seq <= 1} onClick={earlier}>
        Earlier
      </button>
      <button className="link" disabled={before === undefined} onClick={latest}>
        Latest
      </button>
    </div>
  );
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
  const address = agent?.sideThread ? agent.id : (agent?.name ?? name);
  return (
    <>
      <SideRecordToolbar
        address={address}
        agent={agent}
        entries={entries}
        before={before}
        refs={refs}
        earlier={() => {
          following.current = false;
          if (scroll.current) scroll.current.scrollTop = 0;
          setBefore(entries![0]!.seq);
        }}
        latest={() => {
          following.current = true;
          setBefore(undefined);
        }}
      />
      <div
        className="panel-b side-record"
        ref={scroll}
        onScroll={() => {
          const body = scroll.current;
          if (body) following.current = body.scrollHeight - body.scrollTop - body.clientHeight < 48;
        }}
      >
        <SideRecordRows entries={entries} error={error} name={address} />
      </div>
    </>
  );
}
