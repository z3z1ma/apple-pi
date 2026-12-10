import type { Attachment } from "../core/attachments.ts";
import type { Proposal } from "./views/host.tsx";

// The composer writes these tab-local drafts; the palette reads the same records by place.
export type Fresh = { name: string; model: string; effort: string };
export type Act = Proposal & { id: string; refused?: string };
export type Message = {
  text: string;
  to: string[];
  task: number | null;
  broadcast: boolean | null;
  refs: string[];
  attachments: Attachment[];
  fresh: Fresh | null;
  acts: Act[];
};

export const EMPTY: Message = {
  text: "",
  to: [],
  task: null,
  broadcast: null,
  refs: [],
  attachments: [],
  fresh: null,
  acts: [],
};
const PREFIX = "apple-pi-draft:";

export function readDraft(context: string): Message {
  const saved = JSON.parse(sessionStorage.getItem(PREFIX + context) ?? "null") as Partial<Message> | null;
  return { ...EMPTY, ...saved };
}

export function saveDraft(context: string, message: Message): void {
  const json = JSON.stringify(message);
  if (json === JSON.stringify(EMPTY)) sessionStorage.removeItem(PREFIX + context);
  else sessionStorage.setItem(PREFIX + context, json);
}

export function listDrafts() {
  return Object.keys(sessionStorage)
    .filter((key) => key.startsWith(PREFIX))
    .map((key) => {
      const context = key.slice(PREFIX.length);
      return { context, draft: readDraft(context) };
    });
}
