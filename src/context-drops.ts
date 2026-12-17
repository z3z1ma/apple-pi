import type { Message } from "@earendil-works/pi-ai";
import { entryMessages } from "./stack.ts";
import type { Store } from "./store.ts";

function key(message: Message) {
  if (message.role !== "user" && message.role !== "toolResult") return JSON.stringify(message);
  const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
  return JSON.stringify({
    ...message,
    content: content.filter((block) => block.type !== "text" || !block.text.startsWith("[host] inference ")),
  });
}

// A carried entry must at least have its first message's timestamp in the previous stack.
// This is only a filter: missing or malformed timestamps share a bucket, and we always
// compare the full normalized messages (including duplicates and multi-message entries).
const bucket = (message: Message) => (Number.isFinite(message.timestamp) ? message.timestamp : null);
type Index = { through: number; byTime: Map<number | null, number[]> };

function candidates(index: Index, times: Set<number | null>, through: number) {
  const seqs: number[] = [];
  for (const time of times) {
    for (const seq of index.byTime.get(time) ?? []) if (seq <= through) seqs.push(seq);
  }
  return seqs.sort((a, b) => a - b);
}

export function droppedEntries(store: Store) {
  // Entries are append-only. Keep only numeric metadata, bounded across all trajectories.
  const indexes = new Map<string, Index>();
  let size = 0;
  function extend(id: string, index: Index, through: number, additions: [number | null, number][]) {
    if (store.inTransaction() || through <= index.through) return;
    size += additions.length + 1;
    if (size > 100_000) {
      indexes.clear();
      size = 0;
      return;
    }
    for (const [time, seq] of additions) {
      const list = index.byTime.get(time) ?? [];
      list.push(seq);
      index.byTime.set(time, list);
    }
    index.through = through;
    indexes.set(id, index);
  }

  return (id: string, previous: Message[], messages: Message[], through: number) => {
    if (previous === messages) return [];
    const before = new Set(previous.map(key));
    const after = new Set(messages.map(key));
    const times = new Set(previous.map(bucket));
    const index = indexes.get(id) ?? { through: -1, byTime: new Map<number | null, number[]>() };
    const dropped: number[] = [];
    const check = (seq: number, own: Message[]) => {
      if (!own.length || !times.has(bucket(own[0]!))) return;
      const keys = own.map(key);
      if (keys.every((k) => before.has(k)) && keys.some((k) => !after.has(k))) dropped.push(seq);
    };
    // Reintroduced messages (edits, rewinds, rollbacks) can drop again. Read contiguous
    // candidates together, then visit the as-yet unindexed tail only once.
    const seqs = candidates(index, times, through);
    for (let i = 0; i < seqs.length; i++) {
      const start = seqs[i]!;
      while (seqs[i + 1] === seqs[i]! + 1) i++;
      for (const { seq, entry } of store.entries(id, start - 1, seqs[i])) check(seq, entryMessages(entry));
    }
    const additions: [number | null, number][] = [];
    for (const { seq, entry } of store.entries(id, index.through, through)) {
      const own = entryMessages(entry);
      check(seq, own);
      if (own.length) additions.push([bucket(own[0]!), seq]);
    }
    extend(id, index, through, additions);
    return dropped;
  };
}
