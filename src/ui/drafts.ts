import { personalKey } from "./identity.ts";
import { networkSplit, pane } from "./pane.ts";
import type { Attachment } from "../core/attachments.ts";
import type { Draft, Proposal } from "./views/host.tsx";

// The composer writes these tab-local drafts; the palette reads the same records by place.
export type Fresh = { cwd: string; name: string; model: string; effort: string; additionalModels?: string[] };
export type Act = Proposal & { id: string; refused?: string; uncertain?: boolean };
// Persist the view override with its words, including an intentional empty audience.
// Keep only attribution, not another copy of the text or the entire source view.
export type Placement = Pick<Draft, "path" | "revision" | "to"> & {
  title: string;
  lines: string;
  refs: string[];
  recipientIds?: Record<string, string>;
};
export type Message = {
  launchCheck?: { name: string; model: string; at: number } | undefined;
  deliveryCheck?: { payload: string; id: string } | undefined;
  placed?: Placement | null;
  pageId?: string; // First edit in an agent:<name> draft. Empty means unverified.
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
  // Names are for display; an explicit local recipient must keep its selected identity.
  recipientIds?: Record<string, string>;
};

// A launch owns its own tab- and pane-local draft, not the conversation beneath it.
export const LAUNCH = "launch:new";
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
// Classic cannot honor pinned recipients or view overrides. Its keys are read-only
// presence checks here: never copy a draft across formats or expose a new one to rollback.
const CLASSIC_PREFIX = networkSplit
  ? "apple-pi-network-split-draft:"
  : pane
    ? "apple-pi-split-draft:"
    : "apple-pi-draft:";
const PREVIEW = "preview-v2:";
const PREFIX = PREVIEW + CLASSIC_PREFIX;
const CLASSIC_STASH = "apple-pi-prompt-stash";
export function classicNotice(context: string) {
  if (Object.hasOwn(sessionStorage, personalKey(CLASSIC_PREFIX + context))) return "draft";
  return Object.hasOwn(sessionStorage, personalKey(CLASSIC_STASH)) ? "stash" : null;
}
// A paste may exceed the tab storage quota. Keep its actual words in memory until it fits or is attached.
const volatile = new Map<string, Message>();

export function readDraft(context: string): Message {
  const saved =
    volatile.get(context) ??
    (JSON.parse(sessionStorage.getItem(personalKey(PREFIX + context)) ?? "null") as Partial<Message> | null);
  return { ...EMPTY, ...saved };
}

// Coordinates belong to one version of a tab-local draft. A background
// send, stash or replacement invalidates them, without caching its words.
export const draftRanges = new Map<
  string,
  {
    start: number;
    end: number;
    direction: HTMLTextAreaElement["selectionDirection"];
    top: number;
  }
>();
export function saveDraft(context: string, message: Message): boolean {
  draftRanges.delete(context);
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
  savedAt?: number;
  id: string;
  context: string;
  message: Message;
  delivery: { to: string[]; task: number | null; broadcast: boolean };
  placed: Draft | null; // Legacy records kept placement separate from the message.
};
const STASH = PREVIEW + CLASSIC_STASH;
export function listStash(): Parked[] {
  return JSON.parse(sessionStorage.getItem(personalKey(STASH)) ?? "[]");
}
export function stashChanged(event: StorageEvent) {
  return event.storageArea === sessionStorage && (event.key === null || event.key === personalKey(STASH));
}
export function parkDraft(draft: Omit<Parked, "id">) {
  const record = { ...draft, savedAt: Date.now(), id: crypto.randomUUID() };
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
