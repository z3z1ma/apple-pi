import type { ReactNode } from "react";
import { bareName, isHumanName } from "../core/trajectory-name.ts";
import { backgroundKind } from "./chat-focus.ts";
import type { CommandRecord } from "./api.ts";
import { assistantOf, callsOf, factsOf, type Item } from "./record-facts.ts";
import "./chat-focus.css";

export function ChatMode({ full, onChange }: { full: boolean; onChange: (full: boolean) => void }) {
  return (
    <div className="chat-mode" role="group" aria-label="Record view">
      <button type="button" aria-pressed={!full} onClick={() => onChange(false)}>
        Conversation
      </button>
      <button type="button" aria-pressed={full} onClick={() => onChange(true)}>
        Full record
      </button>
    </div>
  );
}

const peerName = (name: unknown) => typeof name === "string" && Boolean(bareName(name)) && !isHumanName(bareName(name));

function sendsToPeer(item: Item, call: ReturnType<typeof callsOf>[number]) {
  if (call.name !== "send") return false;
  const { to, request, answers, broadcast } = call.arguments ?? {};
  if (peerName(request) || (Array.isArray(to) && to.some(peerName))) return true;
  if (!broadcast && answers === undefined) return false;
  // Task broadcasts and implicit answers can have peer recipients without naming them in the call.
  return item.entries.some(({ entry }) => {
    if (entry.type !== "message" || entry.message.role !== "toolResult" || entry.message.toolCallId !== call.id)
      return false;
    const receipt = entry.message.content.find((block) => block.type === "text")?.text ?? "";
    return !entry.message.isError && /^Accepted message \d+ for [^\n]+ \((?:wakes|at next turn)\)/.test(receipt);
  });
}

function messageCount(items: Item[]) {
  let count = 0;
  for (const item of items) {
    if (item.entries[0].source === "peer") count++;
    count += callsOf(assistantOf(item)).filter((call) => sendsToPeer(item, call)).length;
  }
  return count;
}

export const backgroundLabel = (kind: ReturnType<typeof backgroundKind>) =>
  ({ peer: "Agent coordination", monitor: "Monitor activity", mixed: "Background activity" })[kind];

const plural = (count: number, noun: string, many = `${noun}s`) => `${count} ${count === 1 ? noun : many}`;

function activityCounts(messages: number, monitorLines: number, calls: number, items: number) {
  const counts = [
    messages && plural(messages, "message"),
    monitorLines && plural(monitorLines, "monitor line"),
    calls && plural(calls, "tool call"),
  ].filter(Boolean);
  return counts.length ? counts : [plural(items, "activity entry", "activity entries")];
}

function CoordinationFacts({
  messages,
  monitorLines,
  items,
  turns,
  working,
  facts,
}: {
  messages: number;
  monitorLines: number;
  items: number;
  turns: number | undefined;
  working: boolean;
  facts: ReturnType<typeof factsOf>;
}) {
  return (
    <>
      {activityCounts(messages, monitorLines, facts.calls, items).map((count) => (
        <span key={count}>{count}</span>
      ))}
      {turns !== undefined && <span>{plural(turns, "turn")}</span>}
      {facts.failed.length > 0 && <span className="fail-fact">{facts.failed.length} failed</span>}
      {(working || facts.running.length > 0) && <span className="coordination-working">working</span>}
    </>
  );
}

export function CoordinationFold({
  items,
  turns,
  fallback,
  open,
  working,
  onToggle,
  children,
  records,
  now,
}: {
  items: Item[];
  turns?: number | undefined;
  fallback?: "peer" | "monitor" | undefined;
  open: boolean;
  working: boolean;
  onToggle: () => void;
  children: ReactNode;
  records: Map<string, CommandRecord>;
  now: number;
}) {
  if (!items.length) return null;
  const first = items[0]!.entries[0].seq;
  const last = items.reduce((seq, item) => Math.max(seq, item.entries.at(-1)!.seq), first);
  const messages = messageCount(items);
  const monitorLines = items.filter((item) => item.entries[0].source === "watcher").length;
  const label = backgroundLabel(backgroundKind(items, fallback));
  const facts = factsOf(items, records, now);
  return (
    <div className="coordination" data-open={open}>
      <article
        className="entry coordination-summary"
        data-seq={open ? undefined : first}
        data-last={open ? undefined : last}
      >
        <div className="mg">
          <b>#{first}</b>
        </div>
        <button type="button" className="coordination-fold" aria-expanded={open} onClick={onToggle}>
          <span className="sq" aria-hidden="true" />
          <b>{label}</b>
          <CoordinationFacts
            messages={messages}
            monitorLines={monitorLines}
            items={items.length}
            turns={turns}
            working={working}
            facts={facts}
          />
        </button>
      </article>
      {open && children}
    </div>
  );
}
