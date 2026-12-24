// Entry completion is a search, not a transcript read. Return small labels, newest first,
// and leave the record itself at the host (especially large tool results and attachments).
import { setImmediate } from "node:timers/promises";
import type { Store } from "./store.ts";
import type { StoredEntry, EntryMention } from "./browser-contract.ts";

const LIMIT = 40;
const PAGE = 25;

export async function mentionEntries(store: Store, id: string, query: string, cancelled: () => boolean) {
  const numeric = /^#?\d+$/.test(query);
  const needle = numeric ? "" : query.toLowerCase();
  const pages = numeric ? numericPages(store, id, query.replace("#", "")) : rangePages(store, id);
  const found: EntryMention[] = [];
  while (!cancelled()) {
    const page = pages.next();
    if (page.done) break;
    for (const e of page.value.reverse()) {
      const match = entryMatch(e, needle);
      if (match) found.push(match);
      if (found.length === LIMIT) return found;
    }
    // A rare word or many nonprinting entries shouldn't monopolize the host.
    await setImmediate();
  }
  return found;
}

// Use the actual sequence cursor so gaps in imported history cost no extra pages.
function* rangePages(store: Store, id: string, low = 0, before = Number.MAX_SAFE_INTEGER) {
  while (before > low) {
    const count = Math.min(PAGE, before - low);
    const page = store.transcriptWindow(id, { before }, count);
    if (!page.length) return;
    before = page[0]!.seq;
    yield before < low ? page.filter((e) => e.seq >= low) : page;
    if (page.length < count) return;
  }
}

// A prefix like 17 is exactly #17, then ranges 170–179, 1700–1799, etc.
// Seek only those ranges, newest first after the pinned exact result. Bound the
// number of payloads per host turn even if the range contains no printable text.
function* numericPages(store: Store, id: string, digits: string) {
  const seq = Number(digits);
  if (!Number.isSafeInteger(seq) || String(seq) !== digits) return;
  const last = store.lastSeq(id);
  if (seq > last) return;
  yield store.entries(id, seq - 1, seq);
  if (!seq) return;
  const ranges: number[] = [];
  for (let scale = 10; seq * scale <= last; scale *= 10) ranges.push(scale);
  for (const scale of ranges.reverse()) {
    yield* rangePages(store, id, seq * scale, Math.min(last + 1, (seq + 1) * scale));
  }
}

function entryMatch(e: StoredEntry, needle: string): EntryMention | null {
  const label = entryText(e);
  const match = needle ? label.toLowerCase().indexOf(needle) : 0;
  if (!label || match < 0) return null;
  return { seq: e.seq, id: e.entry.id, label: excerpt(label, match) };
}

function excerpt(label: string, match: number) {
  if (label.length <= 300) return label;
  if (match < 220) return `${label.slice(0, 300)}…`;
  const start = Math.max(0, match - 30);
  const end = start + 190;
  return `${label.slice(0, 100)}… ${label.slice(start, end)}${end < label.length ? "…" : ""}`;
}

// An entry as one printed line: its words, or what it ran.
function entryText({ entry }: StoredEntry) {
  const content = (entry as any).message?.content ?? (entry as any).content;
  const call = (b: any) =>
    b.name === "bash"
      ? `Ran ${b.arguments?.command ?? ""}`
      : [b.name, ...Object.values(b.arguments ?? {}).filter((v) => typeof v === "string")].join(" ");
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((b: any) => (b.type === "text" ? b.text : b.type === "toolCall" ? call(b) : "")).join(" ")
        : "";
  return text.replace(/\s+/g, " ").trim();
}
