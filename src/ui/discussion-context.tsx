import { createContext, useContext, useState } from "react";
import { wordsOf } from "./record-facts.ts";
import { displayElicitationValue } from "./elicitation-value.ts";
import type { NetworkDecision } from "../core/network.ts";
import type { Attachment } from "../core/attachments.ts";
import { checkFiles, uploadDraftFile } from "./composer-attachments.tsx";
import type { Destination, RemoteEntry } from "./network-api.ts";
import { readCopy } from "./network-evidence.tsx";
import "./discussion-context.css";

export const DiscussionEntries = createContext<RemoteEntry[] | undefined>(undefined);

type Source = { seq: number } | { contribution: number };
type Item = { by: string; text: string; source: Source; file?: Attachment };

function add(items: Item[], source: Source, by: string, text: string, files: Attachment[] = []) {
  if (text.trim()) items.push({ by, text, source });
  for (const file of files) items.push({ by, text: file.name, source, file });
}
// Match the visible transcript. Do not forward tool arguments, hidden headers
// or file paths from a delivery envelope.
function message({ seq, entry, source }: RemoteEntry, items: Item[]) {
  if (entry.type === "message") {
    if (entry.message.role === "assistant") add(items, { seq }, `Agent · #${seq}`, wordsOf(entry.message));
    return;
  }
  if (source !== "peer" && source !== "human") return;
  const name = source === "human" ? "Owner" : participant(entry);
  const split = entry.content.startsWith("From: ") ? entry.content.indexOf("\n\n") : -1;
  const text = split < 0 ? entry.content : entry.content.slice(split + 2);
  add(items, { seq }, `${name} · #${seq}`, text, entry.details?.sharedAttachments);
}
function participant({ details }: Extract<RemoteEntry["entry"], { type: "custom_message" }>) {
  const who = details?.networkOwner ?? details?.sender ?? "Participant";
  return details?.advisor ? `${who} with ${details.advisor}` : who;
}
function material(entries?: RemoteEntry[], decision?: NetworkDecision) {
  const items: Item[] = [];
  if (decision) addPerspectives(decision, items);
  for (const entry of (entries ?? []).slice(-50).reverse()) message(entry, items);
  return items;
}
function addPerspectives(decision: NetworkDecision, items: Item[]) {
  const fields = decision.spec?.fields ?? [];
  for (const c of decision.contributions?.slice(-20).reverse() ?? []) {
    const lines = [c.body];
    for (const field of fields) {
      if (c.answer && Object.hasOwn(c.answer, field.id))
        lines.push(`${field.label} ${displayElicitationValue(field, c.answer[field.id]!)}`);
    }
    add(items, { contribution: c.id }, `${c.author.name} · Perspective #${c.id}`, lines.join("\n"), c.attachments);
  }
}
async function importFiles(to: Destination, items: Item[]) {
  const files: Attachment[] = [];
  for (const { file, source } of items) {
    if (!file) continue;
    const blob = await readCopy(file, { to, ...source });
    const copy = new File([blob], file.name, { type: file.mimeType });
    checkFiles([copy], files);
    files.push(await uploadDraftFile(copy));
  }
  return files.map((f) => f.id);
}

// Freeze the list on dialog open. New messages must not reorder a choice under
// the pointer, replace a checked excerpt, or silently expand the request.
export function useDiscussion(to: Destination | undefined, decision: NetworkDecision | undefined, disabled: boolean) {
  const entries = useContext(DiscussionEntries);
  const [items] = useState(() => (to ? material(entries, decision) : []));
  const [chosen, set] = useState<Item[]>([]);
  const context = chosen
    .filter((item) => !item.file)
    .map(({ by, text }) => `${by}:\n${text}`)
    .join("\n\n");
  const count = chosen.filter((item) => item.file).length;
  const picker = items.length > 0 && (
    <details className="discussion-context">
      <summary>From this discussion{chosen.length ? ` · ${chosen.length} selected` : ""}</summary>
      <p>Choose what to include. Files are copied to your workspace.</p>
      <div className="discussion-items">
        {items.map((item, i) => (
          <label key={i}>
            <input
              type="checkbox"
              disabled={disabled}
              checked={chosen.includes(item)}
              onChange={(e) => set(e.currentTarget.checked ? [...chosen, item] : chosen.filter((x) => x !== item))}
            />
            <span>
              <small>
                <bdi>{item.by}</bdi>
                {item.file && " · File"}
              </small>
              <span dir="auto">{chosen.includes(item) ? item.text : item.text.slice(0, 300)}</span>
            </span>
          </label>
        ))}
      </div>
    </details>
  );
  return { picker, context, count, files: async () => (to ? importFiles(to, chosen) : []), clear: () => set([]) };
}
