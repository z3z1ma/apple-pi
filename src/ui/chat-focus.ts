// A presentation-only projection: never change the recorded turns, items, or entry IDs.
import { bareName, isHumanName } from "../core/trajectory-name.ts";
import type { CommandRecord, StoredEntry } from "./api.ts";
import {
  assistantOf,
  blocksText,
  callsOf,
  endOf,
  finalOf,
  fromHuman,
  networkSender,
  wordsOf,
  type Item,
  type Turn,
} from "./record-facts.ts";

type Records = ReadonlyMap<string, CommandRecord>;
export type ConversationTurnPart = { kind: "turn"; turn: Turn } | { kind: "coordination"; key: number; turns: Turn[] };
export type ConversationItemPart = { kind: "item"; item: Item } | { kind: "coordination"; key: number; items: Item[] };

const humanName = (name: unknown) =>
  typeof name === "string" && (isHumanName(bareName(name)) || bareName(name).startsWith("person:"));

// The host routes an unaddressed answer to the request's sender. The tool receipt always lists
// the human first when that is the audience; a duplicate, missing or unrecognised receipt is ambiguous.
function answeredPeer(item: Item, id: string) {
  for (const { entry } of item.entries) {
    if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
    const result = entry.message;
    if (result.toolCallId !== id || result.isError) continue;
    const receipt = result.content.find((block) => block.type === "text")?.text ?? "";
    return /^Accepted message \d+ (?:for [\p{L}\p{N}_.-]+ \((?:wakes|at next turn)\)(?:\.|, | and )|as a task record; no recipients\.)/u.test(
      receipt,
    );
  }
  return false;
}

function ambiguousAddress(to: unknown, task: unknown, request: unknown) {
  return (
    (to !== undefined && (!Array.isArray(to) || !to.every((name) => typeof name === "string"))) ||
    (request !== undefined && typeof request !== "string") ||
    (task !== undefined && typeof task !== "number")
  );
}

function humanSend(item: Item, call: { id: string; arguments?: Record<string, unknown> }) {
  const { to, task, request, answers } = call.arguments ?? {};
  if (humanName(request) || (Array.isArray(to) && to.some(humanName))) return true;
  // Malformed addresses and unknown routing should not disappear behind a coordination group.
  if (ambiguousAddress(to, task, request)) return true;
  if ((Array.isArray(to) && to.length) || typeof task === "number") return false;
  if (answers !== undefined) return !answeredPeer(item, call.id);
  return !request;
}

// The host, not the message body, assigns this sender. A collaborator is
// conversationally visible but remains a peer for authority, editing and routing.
export function conversationalHuman(item: Item) {
  if (fromHuman(item)) return true;
  const { source, entry } = item.entries[0];
  return source === "peer" && Boolean(networkSender(entry)?.endsWith("/human"));
}

// An acknowledged, empty completion has no words or evidence to add to the conversation.
// Keep failures, pending receipts and any explicit hand-off visible.
function emptyFinish(item: Item, call: { id: string; arguments?: Record<string, unknown> }) {
  const args = call.arguments ?? {};
  return (
    Object.keys(args).every((k) => k === "outcome" && args[k] === "success") &&
    !wordsOf(assistantOf(item)) &&
    item.entries.some(
      ({ entry }) =>
        entry.type === "message" &&
        entry.message.role === "toolResult" &&
        entry.message.toolCallId === call.id &&
        !entry.message.isError,
    )
  );
}

// True for direct human messages, human-directed sends/requests, and ambiguously routed sends.
export const humanVisibleCalls = (item: Item) =>
  callsOf(assistantOf(item)).filter(
    (call) =>
      (call.name === "exit" && !emptyFinish(item, call)) ||
      call.name === "elicit" ||
      (call.name === "send" && humanSend(item, call)),
  );
export const humanFacing = (item: Item) =>
  conversationalHuman(item) || Boolean(item.decisions?.length) || humanVisibleCalls(item).length > 0;

// Host notices (task updates, debt replies, context adoption) are routine traffic. The kind
// identifies interruptions; legacy stop/error facts use stable host-generated text patterns.
function criticalNote({ source, entry }: StoredEntry) {
  if (entry.type === "custom") return entry.customType === "host_error";
  if (source !== "note" || entry.type !== "custom_message") return false;
  const kind = (entry.details as { kind?: string } | undefined)?.kind;
  if (kind === "interruption") return true;
  if (kind === "notice") return false;
  const firstLine = blocksText(entry.content)
    .split("\n", 1)[0]!
    .replace(/^Host: /, "");
  return (
    /^(?:(?:The human|[\p{L}\p{N}_.-]+) stopped |The human rewound your conversation |[\p{L}\p{N}_.-]+'s inference \d+ failed|Rejected the (?:context|model)\.json edit|The provider rejected stack version)/u.test(
      firstLine,
    ) ||
    /^(?:Process|Command) \d+ (?!exited with code 0\.(?!.*fork point))/.test(firstLine) ||
    /\bnow (?:has|have) no responder\./.test(firstLine)
  );
}

// Signal-bearing rows stay outside the coordination fold so the reader sees the fault or stop.
function conversationSignal(item: Item, records?: Records) {
  const message = assistantOf(item);
  if (message?.errorMessage || (message?.stopReason && !["stop", "toolUse"].includes(message.stopReason))) return true;
  if (callsOf(message).some((call) => records && endOf(records.get(call.id))?.ok === false)) return true;
  return item.entries.some(
    (stored) =>
      criticalNote(stored) ||
      (stored.entry.type === "message" && stored.entry.message.role === "toolResult" && stored.entry.message.isError),
  );
}

const fromPeer = (item: Item) => item.entries[0].source === "peer" && !conversationalHuman(item);
const fromWatcher = (item: Item) => item.entries[0].source === "watcher";

export const backgroundHead = (item: Item | null) => Boolean(item && (fromPeer(item) || fromWatcher(item)));

export const backgroundContext = (turn: Turn) => backgroundHead(turn.head) && !turn.items.some(conversationalHuman);

// Label groups by their actual traffic, using the triggering context only when no traffic occurs in a piece.
export function backgroundKind(items: Item[], fallback: "peer" | "monitor" = "peer"): "peer" | "monitor" | "mixed" {
  const monitor = items.some(fromWatcher);
  const peer = items.some(
    (item) =>
      fromPeer(item) || callsOf(assistantOf(item)).some((call) => call.name === "send" && !humanSend(item, call)),
  );
  return monitor && peer ? "mixed" : monitor ? "monitor" : peer ? "peer" : fallback;
}

function coordinationItem(item: Item, records?: Records) {
  if (humanFacing(item) || conversationSignal(item, records)) return false;
  if (backgroundHead(item)) return true;
  // Mixed assistant items are indivisible. Never hide other work just because it includes a send.
  const calls = callsOf(assistantOf(item));
  return calls.length > 0 && calls.every((call) => call.name === "send");
}

export function conversationItems(items: Item[], inBackground = false, records?: Records): ConversationItemPart[] {
  const parts: ConversationItemPart[] = [];
  for (const item of items) {
    const compact = inBackground
      ? !humanFacing(item) && !conversationSignal(item, records)
      : coordinationItem(item, records);
    if (!compact) parts.push({ kind: "item", item });
    else {
      const last = parts.at(-1);
      if (last?.kind === "coordination") last.items.push(item);
      else parts.push({ kind: "coordination", key: item.entries[0].seq, items: [item] });
    }
  }
  return parts;
}

// A conversation gap joins *all* adjacent hidden work, regardless of why it would have been
// folded in Tools mode. Visible human-facing words (and critical non-tool signals) are the boundaries.
type ActivityKind = "coordination" | "tools" | "mixed";
export type ConversationGapPart =
  | { kind: "item"; item: Item }
  | { kind: "activity"; activity: ActivityKind; key: number; items: Item[] };

export function visibleWork(item: Item, records: Records | undefined, concise: boolean) {
  return (
    humanFacing(item) ||
    (concise && Boolean(wordsOf(assistantOf(item)))) ||
    (conversationSignal(item, records) && (!concise || !callsOf(assistantOf(item)).length))
  );
}

function gapKind(item: Item, inBackground: boolean, records?: Records): ActivityKind | null {
  const coordinated = inBackground
    ? !humanFacing(item) && !conversationSignal(item, records)
    : coordinationItem(item, records);
  return coordinated ? "coordination" : visibleWork(item, records, true) ? null : "tools";
}

export function conversationGaps(items: Item[], inBackground = false, records?: Records): ConversationGapPart[] {
  const parts: ConversationGapPart[] = [];
  for (const item of items) {
    const activity = gapKind(item, inBackground, records);
    if (activity === null) {
      parts.push({ kind: "item", item });
      continue;
    }
    const last = parts.at(-1);
    if (last?.kind === "activity") {
      last.items.push(item);
      if (last.activity !== activity) last.activity = "mixed";
    } else parts.push({ kind: "activity", activity, key: item.entries[0].seq, items: [item] });
  }
  return parts;
}

// Keep the triggering human message and final response outside the gaps. A peer-triggering
// message can join the first gap instead of being its own disclosure when a human steers the turn.
export function conversationTurnWork(turn: Turn) {
  if (backgroundContext(turn)) return turn.items;
  const final = finalOf(turn);
  return turn.items.filter((item) => item !== final && (item !== turn.head || backgroundHead(item)));
}

export function conversationTurns(turns: Turn[], records?: Records): ConversationTurnPart[] {
  const parts: ConversationTurnPart[] = [];
  for (const turn of turns) {
    const compact =
      backgroundHead(turn.head) && turn.items.every((item) => !humanFacing(item) && !conversationSignal(item, records));
    if (!compact) parts.push({ kind: "turn", turn });
    else {
      const last = parts.at(-1);
      if (last?.kind === "coordination") last.turns.push(turn);
      else parts.push({ kind: "coordination", key: turn.key, turns: [turn] });
    }
  }
  return parts;
}
