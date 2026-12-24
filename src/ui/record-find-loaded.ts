import { recordedCommandNames } from "../core/operation-names.ts";
import type { StoredEntry } from "./api.ts";
import type { Scope, TextHit } from "./record-find-model.ts";

// Members can read the delivered entries, not query the owner's word index.
// Only consider message text, shell commands and published output; never walk
// arbitrary tool arguments, metadata or reasoning blocks.
function searchableMessage(entry: StoredEntry["entry"]) {
  if (entry.type === "custom_message") return { role: "user", content: entry.content } as const;
  if (entry.type !== "message" || !("content" in entry.message)) return null;
  const { role } = entry.message;
  if (role !== "user" && role !== "assistant" && role !== "toolResult") return null;
  return { role, content: entry.message.content };
}
const textScope = { user: "Messages", assistant: "Replies", toolResult: "Output" } as const;
function* fields({ entry }: StoredEntry, scope: Scope) {
  const message = searchableMessage(entry);
  if (!message) return;
  const { role, content } = message;
  const include = scope === "All" || scope === textScope[role];
  if (typeof content === "string" && include) yield { role, field: "content", text: content, commandIndex: null };
  if (Array.isArray(content)) yield* blockFields(content, role, include, scope === "All" || scope === "Commands");
}
type MessageContent = NonNullable<ReturnType<typeof searchableMessage>>["content"];
function* blockFields(
  content: Exclude<MessageContent, string>,
  role: string,
  includeText: boolean,
  includeCommands: boolean,
) {
  let command = 0;
  for (const block of content) {
    if (block.type === "text" && includeText) yield { role, field: "text", text: block.text, commandIndex: null };
    if (block.type !== "toolCall" || !recordedCommandNames.includes(block.name)) continue;
    const text = block.arguments.command;
    if (includeCommands && typeof text === "string") yield { role, field: "command", text, commandIndex: command };
    command++;
  }
}
export function loadedMatches(entries: StoredEntry[], scope: Scope, query: string) {
  const find = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  const hits: TextHit[] = [];
  for (let n = entries.length - 1; n >= 0; n--) {
    const item = entries[n]!;
    for (const { text, ...source } of fields(item, scope)) {
      const match = find.exec(text);
      if (!match) continue;
      const at = match.index;
      let line = 1;
      for (let i = text.indexOf("\n"); i !== -1 && i < at; i = text.indexOf("\n", i + 1)) line++;
      const end = at + match[0].length;
      hits.push({
        ...source,
        entry: item.entry.id,
        seq: item.seq,
        line,
        before: text.slice(Math.max(0, at - 80), at),
        matched: match[0],
        after: text.slice(end, end + 80),
        total: 0,
      });
      break;
    }
  }
  for (const hit of hits) hit.total = hits.length;
  return hits;
}
