import { personalKey } from "./identity.ts";
import { networkSplit, pane } from "./pane.ts";
import type { Attachment } from "../core/attachments.ts";
import type { Proposal } from "./views/host.tsx";

// The composer writes these tab-local drafts; the palette reads the same records by place.
export type Fresh = { cwd: string; name: string; model: string; effort: string; additionalModels?: string[] };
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
  portable?: boolean;
  fixedTo?: string[];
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
// A machine can be open in both columns, each with its own nested inspector.
const PREFIX = networkSplit ? "apple-pi-network-split-draft:" : pane ? "apple-pi-split-draft:" : "apple-pi-draft:";
// A paste may exceed the tab storage quota. Keep its actual words in memory until it fits or is attached.
const volatile = new Map<string, Message>();

export function readDraft(context: string): Message {
  const saved =
    volatile.get(context) ??
    (JSON.parse(sessionStorage.getItem(personalKey(PREFIX + context)) ?? "null") as Partial<Message> | null);
  return { ...EMPTY, ...saved };
}

export function saveDraft(context: string, message: Message): boolean {
  const json = JSON.stringify(message);
  try {
    if (json === JSON.stringify(EMPTY)) sessionStorage.removeItem(personalKey(PREFIX + context));
    else sessionStorage.setItem(personalKey(PREFIX + context), json);
    volatile.delete(context);
    return true;
  } catch {
    volatile.set(context, message);
    return false;
  }
}

export function listDrafts() {
  const saved = Object.keys(sessionStorage)
    .filter((key) => key.startsWith(personalKey(PREFIX)))
    .map((key) => key.slice(personalKey(PREFIX).length));
  return [...new Set([...saved, ...volatile.keys()])].map((context) => ({ context, draft: readDraft(context) }));
}

// Parked human words are independent of per-place drafts. They are tab-local, never operations.
export type Parked = {
  id: string;
  context: string;
  message: Message;
  delivery: { to: string[]; task: number | null; broadcast: boolean };
  placed: import("./views/host.tsx").Draft | null;
};
const STASH = "apple-pi-prompt-stash";
export function listStash(): Parked[] {
  return JSON.parse(sessionStorage.getItem(personalKey(STASH)) ?? "[]");
}
export function parkDraft(draft: Omit<Parked, "id">) {
  const record = { ...draft, id: crypto.randomUUID() };
  sessionStorage.setItem(personalKey(STASH), JSON.stringify([record, ...listStash()]));
  return record;
}
export function removeParked(id: string) {
  const rest = listStash().filter((draft) => draft.id !== id);
  if (rest.length) sessionStorage.setItem(personalKey(STASH), JSON.stringify(rest));
  else sessionStorage.removeItem(personalKey(STASH));
}
export function portableDraft(parked: Parked): Message {
  return {
    ...parked.message,
    portable: true,
    fixedTo: parked.delivery.to,
    task: parked.delivery.task,
    broadcast: parked.delivery.broadcast,
    to: [],
    acts: [],
  };
}
