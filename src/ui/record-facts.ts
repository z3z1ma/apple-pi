import { forMe, personAddress, session } from "./identity.ts";
import { splitRefs } from "../references.ts";
import type { CommandRecord, DecisionAnchor, DeliveryDetails, Inference, StackEdit, StoredEntry } from "./api.ts";
import type { End } from "./output.tsx";
import type { AgentSessionEvent, SessionEntry } from "@earendil-works/pi-coding-agent";

export const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));
export const blocksText = (content: unknown) =>
  typeof content === "string"
    ? content
    : (content as any[])
        .map((block) =>
          block.type === "text" ? block.text : block.type === "image" ? `[image, ${block.mimeType}]` : text(block),
        )
        .join("\n\n");

export const streamingText = (event: AgentSessionEvent | null | undefined) =>
  event?.type === "message_update"
    ? ((event.message as any).content as any[])
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n\n")
    : "";

export const FEW = 3;

// One item of the record: an entry, and for a tool call the entries holding its results.
export type Item = { entries: [StoredEntry, ...StoredEntry[]]; decisions?: DecisionAnchor[] };
export const assistantOf = (item: Item) => {
  const { entry } = item.entries[0];
  return entry.type === "message" && (entry.message as any).role === "assistant" ? (entry.message as any) : null;
};
export const callsOf = (message: any): any[] =>
  Array.isArray(message?.content) ? message.content.filter((block: any) => block.type === "toolCall") : [];
// A rewind keeps a complete message boundary, not a call that may have outstanding results.
export function rewindPoint(item: Item) {
  if (item.entries.length !== 1) return null;
  const stored = item.entries[0];
  const { entry } = stored;
  if (entry.type === "custom_message") return stored;
  if (entry.type !== "message") return null;
  const message = entry.message;
  if (message.role === "user") return stored;
  return message.role === "assistant" &&
    !callsOf(message).length &&
    (message.stopReason === "stop" || message.stopReason === "length") &&
    wordsOf(message)
    ? stored
    : null;
}

export function rewindCut(version: StackEdit) {
  const prefix = "context_rewind ";
  if (!version.note?.startsWith(prefix)) return null;
  try {
    const cut = JSON.parse(version.note.slice(prefix.length));
    return Number.isInteger(cut?.seq) && cut.seq >= 0 && cut.seq <= version.base_seq ? (cut.seq as number) : null;
  } catch {
    return null;
  }
}

export const wordsOf = (message: any): string =>
  typeof message?.content === "string"
    ? message.content
    : Array.isArray(message?.content)
      ? message.content
          .filter((b: any) => b.type === "text")
          .map((b: any) => b.text)
          .join("\n\n")
          .trim()
      : "";
// Attached messages deliver the original body in the first block; later text blocks describe model-side files.
// The record draws those attachments from their IDs instead of showing the host's internal paths and IDs.
export function deliveredWords(content: string | readonly { type: string }[], details: DeliveryDetails | undefined) {
  if (typeof content === "string") return content;
  return blocksText(
    details?.attachments?.length ? content.slice(0, 1) : content.filter((block) => block.type !== "image"),
  );
}

export const headText = (item: Item) => {
  const { entry } = item.entries[0];
  const value =
    entry.type === "custom_message"
      ? deliveredWords(entry.content, entry.details as DeliveryDetails | undefined)
      : entry.type === "message"
        ? blocksText((entry.message as any).content)
        : "";
  return value.replace(/^From: [^\n]*\n\n/, "");
};

// A display-only fallback for attachment-only messages.
export function attachmentSummary(details: DeliveryDetails | undefined): string {
  const count = details?.attachments?.length ?? 0;
  return count ? `${count} ${count === 1 ? "attachment" : "attachments"}` : "";
}

// An entry as the record prints it on one line: its words, then what it ran or called.
export function entryLine(stored: StoredEntry) {
  const item: Item = { entries: [stored] };
  const message = assistantOf(item);
  const calls = callsOf(message).map((call) =>
    call.name === "bash" ? `Ran ${call.arguments?.command ?? ""}` : `Called ${call.name}`,
  );
  const words = splitRefs(message ? wordsOf(message) : headText(item)).words;
  const attachmentFallback =
    stored.entry.type === "custom_message"
      ? attachmentSummary(stored.entry.details as DeliveryDetails | undefined)
      : "";
  return [words.trim() || attachmentFallback, ...calls].filter(Boolean).join(" · ").replace(/\s+/g, " ").trim();
}

// A duration as a reader says it: 41s, 3m 12s, 2h 5m.
export const lasted = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60
    ? `${s}s`
    : s < 3600
      ? `${Math.floor(s / 60)}m ${s % 60}s`
      : `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
};

export const VERB: Record<CommandRecord["state"], string> = {
  queued: "Queued",
  running: "Running",
  exited: "Ran",
  timed_out: "Timed out",
  failed: "Could not start",
  cancelled: "Cancelled",
  interrupted: "Interrupted",
};

export function endOf(record?: CommandRecord): End | undefined {
  if (!record || record.state === "queued" || record.state === "running") return undefined;
  if (record.state === "exited") return { ok: record.exit_code === 0, label: `exit ${record.exit_code}` };
  return { ok: false, label: (VERB[record.state] ?? record.state).toLowerCase() };
}

function ownerOf(stored: StoredEntry, last: Item | undefined, owner: Map<string, Item>) {
  const message = stored.entry.type === "message" ? (stored.entry.message as any) : null;
  if (message?.role === "toolResult") return owner.get(message.toolCallId);
  const previous = last?.entries[0].entry;
  if (stored.source === "note" && previous?.type === "message" && (previous.message as any).stopReason === "aborted")
    return last;
  return undefined;
}

export function itemsOf(entries: StoredEntry[]) {
  const items: Item[] = [];
  const owner = new Map<string, Item>();
  for (const stored of entries) {
    const item = ownerOf(stored, items.at(-1), owner);
    if (item) {
      item.entries.push(stored);
      continue;
    }
    const next: Item = { entries: [stored] };
    items.push(next);
    for (const call of callsOf(assistantOf(next))) owner.set(call.id, next);
  }
  return items;
}

function messageKind(message: any, records: CommandRecord[]) {
  if (message.role === "toolResult") return "result";
  if (message.role === "user") return "you";
  if (message.stopReason === "aborted" && !message.content?.length) return "stop";
  const calls = callsOf(message);
  const first = calls[0];
  const record = first && records.find((r) => r.call_id === first.id);
  if (record) return `${first.name} · load ${record.load}`;
  return calls.length ? calls.map((c) => c.name).join(" · ") : "prose";
}

export function kindOf(item: Item, records: CommandRecord[]): string {
  const { entry, source } = item.entries[0];
  if (entry.type === "custom_message")
    return source === "note" ? "host" : source === "watcher" ? "watcher" : source === "peer" ? "peer" : "message";
  if (entry.type !== "message") return entry.type.replaceAll("_", " ");
  return messageKind(entry.message, records);
}

const wakes = (item: Item) => {
  const { entry, source } = item.entries[0];
  return (
    (entry.type === "custom_message" && (source === "human" || source === "peer" || source === "watcher")) ||
    (entry.type === "message" && (entry.message as any).role === "user")
  );
};
// Local trajectory names cannot contain a slash. Trust only the host-assigned
// delivery sender, not an apparent attribution in the message body.
export function networkSender(entry: StoredEntry["entry"]) {
  if (entry.type !== "custom_message") return undefined;
  const sender = (entry.details as DeliveryDetails | undefined)?.sender;
  return sender?.includes("/") ? sender : undefined;
}

export const fromHuman = (item: Item) =>
  item.entries[0].source === "human" ||
  (item.entries[0].entry.type === "message" && (item.entries[0].entry.message as any).role === "user");
export const asksHuman = (item: Item) =>
  Boolean(
    item.decisions?.some(
      (d) =>
        forMe(d.targetPerson?.id) &&
        d.status === "pending" &&
        (d.type === "elicitation" || d.phase === "awaiting_decision"),
    ),
  ) ||
  callsOf(assistantOf(item)).some((call) => {
    const viewer = session()?.person;
    const request = call.arguments?.request;
    return call.name === "send" && (request === "human" || (viewer && request === personAddress(viewer.id)));
  });
// A call made without words, whose item holds nothing but the call and its results.
const quiet = (item: Item) => {
  const message = assistantOf(item);
  return (
    !item.decisions?.length &&
    callsOf(message).length > 0 &&
    !wordsOf(message) &&
    item.entries.slice(1).every((e) => e.entry.type === "message")
  );
};
// A turn: a message that woke the agent and everything it did until it settled. Items before the first such
// message form a turn without a head.
export type Turn = { key: number; head: Item | null; items: Item[] };

export function turnsOf(items: Item[]) {
  const turns: Turn[] = [];
  let settled = true;
  for (const item of items) {
    if (!turns.length || (settled && wakes(item)))
      turns.push({ key: item.entries[0].seq, head: wakes(item) ? item : null, items: [] });
    turns.at(-1)!.items.push(item);
    const message = assistantOf(item);
    if (message) settled = callsOf(message).length === 0;
  }
  return turns;
}

// The agent's last words in a turn: its final message when that message makes no call.
export const finalOf = (turn: Turn) => {
  const last = turn.items.at(-1)!;
  return last !== turn.head && assistantOf(last) && !callsOf(assistantOf(last)).length ? last : null;
};

type Part = { item: Item } | { group: Item[] };

export function partsOf(items: Item[]) {
  const parts: Part[] = [];
  for (const item of items) {
    const last = parts.at(-1);
    if (quiet(item) && last && "group" in last) last.group.push(item);
    else if (quiet(item) && last && "item" in last && quiet(last.item))
      parts[parts.length - 1] = { group: [last.item, item] };
    else parts.push({ item });
  }
  return parts;
}

// What a run of items did, from host facts: its calls, which failed or still run, how long it took.
function callStatus(item: Item, id: string, record: CommandRecord | undefined) {
  const result = item.entries.find((e) => (e.entry as any).message?.toolCallId === id);
  if (record?.state === "running" || record?.state === "queued" || !result) return "running";
  if ((result.entry as any).message.isError || endOf(record)?.ok === false) return "failed";
  return "ok";
}

export function factsOf(items: Item[], records: Map<string, CommandRecord>, now: number) {
  let calls = 0;
  let bash = 0;
  const failed = new Set<Item>();
  const running = new Set<Item>();
  const said: string[] = [];
  for (const item of items) {
    for (const call of callsOf(assistantOf(item))) {
      calls++;
      if (call.name === "bash") bash++;
      said.push(call.name === "bash" ? String(call.arguments?.command ?? "") : call.name);
      const status = callStatus(item, call.id, records.get(call.id));
      if (status === "running") running.add(item);
      else if (status === "failed") failed.add(item);
    }
  }
  const from = Date.parse(items[0]!.entries[0].entry.timestamp);
  const to = running.size ? now : Date.parse(items.at(-1)!.entries.at(-1)!.entry.timestamp);
  return { calls, bash, failed: [...failed], running: [...running], said, took: lasted(to - from) };
}

export type Edit = { version: StackEdit; before?: Inference | undefined; after?: Inference | undefined };

// The notes Pi writes before an agent's first message: its model, thinking level, system prompt and tools.
export const setupEntry = (entry: SessionEntry) =>
  entry.type === "model_change" ||
  entry.type === "thinking_level_change" ||
  (entry.type === "message" && (entry.message as any).role === "system");
