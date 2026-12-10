// Entry completion is a search, not a transcript read. Return small labels, newest first,
// and leave the record itself at the host (especially large tool results and attachments).
import { setImmediate } from "node:timers/promises";
import type { Store } from "./store.ts";
import type { StoredEntry, EntryMention } from "./browser-contract.ts";

const LIMIT = 40;
const PAGE = 25;

export async function mentionEntries(store: Store, id: string, query: string, cancelled: () => boolean) {
  const needle = query.toLowerCase();
  const exact = exactMention(store, id, needle);
  const found: EntryMention[] = exact ? [exact] : [];
  let before = Number.MAX_SAFE_INTEGER;
  while (found.length < LIMIT && !cancelled()) {
    const page = store.transcriptWindow(id, { before }, PAGE);
    if (!page.length) break;
    before = page[0]!.seq;
    for (const e of page.reverse()) {
      const match = entryMatch(e, needle, exact?.seq);
      if (!match) continue;
      found.push(match);
      if (found.length === LIMIT) break;
    }
    if (page.length < PAGE) break;
    // Yield between batches: a rare word in a long history shouldn't monopolize the host.
    await setImmediate();
  }
  return found;
}

// A full sequence number always remains reachable even when its prefix matches many newer entries.
function exactMention(store: Store, id: string, needle: string) {
  if (!/^#?\d+$/.test(needle)) return null;
  const seq = Number(needle.replace("#", ""));
  if (!Number.isSafeInteger(seq)) return null;
  const exact = store.entries(id, seq - 1, seq)[0];
  return exact ? entryMatch(exact, needle) : null;
}

function entryMatch(e: StoredEntry, needle: string, exclude?: number): EntryMention | null {
  if (e.seq === exclude) return null;
  const numeric = /^#?\d+$/.test(needle);
  if (numeric && !String(e.seq).startsWith(needle.replace("#", ""))) return null;
  const label = entryText(e);
  const match = numeric ? 0 : label.toLowerCase().indexOf(needle);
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
