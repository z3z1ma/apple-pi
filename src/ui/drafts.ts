import { personalKey } from "./identity.ts";
import { networkPeer } from "./network-scope.ts";
import { networkFrame, networkSplit, pane } from "./pane.ts";
import type { Attachment } from "../core/attachments.ts";
import type { Draft, Proposal } from "./views/host.tsx";

// The composer writes these tab-local drafts; the palette reads the same records by place.
export type Fresh = {
  // Only an untouched suggestion can follow a change of project automatically.
  suggested?: boolean | undefined;
  reviewRoot?: string | undefined;
  partial?: boolean;
  cwd: string;
  name: string;
  model: string;
  effort: string;
  additionalModels?: string[];
};
export type Act = Proposal & { id: string; endpoint?: string; refused?: string; uncertain?: boolean };
// Persist the view override with its words, including an intentional empty audience.
// Keep only attribution, not another copy of the text or the entire source view.
export type Placement = Pick<Draft, "path" | "revision" | "to"> & {
  title: string;
  lines: string;
  refs: string[];
  recipientIds?: Record<string, string>;
};
export type Message = {
  // Tab-local label on one real reference. Never part of the delivery body.
  reply?: { ref: string; seq: number; preview: string; attached: boolean } | undefined;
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
// The two workspace documents share sessionStorage but storage events arrive
// asynchronously. A late effect in either pane could overwrite a newer edit or
// even resurrect a sent message. Commit at the edit, then notify both roots.
const MAIN = PREVIEW + "apple-pi-draft:";
const SPLIT = PREVIEW + "apple-pi-split-draft:";
const REMOTE_SPLIT = PREVIEW + "apple-pi-network-split-draft:";
const blank = JSON.stringify(EMPTY);
function decode(raw: string | null): Message {
  return { ...EMPTY, ...JSON.parse(raw ?? "null") };
}

// Renaming a key must also work in a full tab. These synchronous storage
// operations cannot interleave with another workspace in the same tab.
function move(from: string, to: string, raw: string) {
  sessionStorage.removeItem(from);
  try {
    sessionStorage.setItem(to, raw);
  } catch (error) {
    sessionStorage.setItem(from, raw);
    throw error;
  }
}
function backupKey(split: string) {
  return split.replace(PREVIEW + "apple-pi-", PREVIEW + "old-");
}
function migrate(key: string, splits: string[]) {
  const earlier: string[] = [];
  for (const split of splits) {
    const backup = backupKey(split);
    if (sessionStorage.getItem(backup)) earlier.push(backup);
    const raw = sessionStorage.getItem(split);
    if (!raw) continue;
    const main = sessionStorage.getItem(key);
    if (!main || main === blank) move(split, key, raw);
    else if (main === raw || raw === blank) sessionStorage.removeItem(split);
    else if (!earlier.includes(backup)) {
      // Never merge different audiences, actions or retry IDs into one send.
      move(split, backup, raw);
      earlier.push(backup);
    } else earlier.push(split);
  }
  return earlier;
}

type DraftSnapshot = {
  message: Message;
  stored: boolean;
  earlier: boolean;
  sending: symbol | null;
  uploading: symbol | null;
  error: string;
};
type Range = {
  start: number;
  end: number;
  direction: HTMLTextAreaElement["selectionDirection"];
  top: number;
};
function makeDraft(key: string, splits: string[]) {
  const earlier = migrate(key, splits);
  let state: DraftSnapshot = {
    message: decode(sessionStorage.getItem(key)),
    stored: true,
    earlier: !!earlier.length,
    sending: null,
    uploading: null,
    error: "",
  };
  let range: Range | undefined;
  const listeners = new Set<() => void>();
  function publish(change: Partial<DraftSnapshot>) {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }
  function save(next: Message, owner: symbol | null = null) {
    if (state.sending !== owner) return false;
    if (next.reply && !next.refs.includes(next.reply.ref)) next = { ...next, reply: undefined };
    const raw = JSON.stringify(next);
    let stored = true;
    try {
      if (raw === blank) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, raw);
    } catch {
      // Keep even a paste larger than the tab quota in the live draft.
      stored = false;
    }
    if (state.message.text !== next.text) range = undefined;
    // Don't retain a closed iframe through its Object/Array prototypes.
    publish({ stored, message: next instanceof Object ? next : decode(raw) });
    return stored;
  }
  function restore(expected: Message) {
    const from = earlier[0];
    if (!from || state.sending || state.uploading || expected !== state.message) return;
    const raw = sessionStorage.getItem(from);
    if (raw) move(from, key, raw);
    earlier.shift();
    range = undefined;
    publish({ message: decode(raw), stored: true, earlier: !!earlier.length });
  }
  // Closing an iframe can abandon its fetch without settling the promise.
  // Unlock on teardown; the durable delivery/launch/action guard stays put.
  function begin(kind: "sending" | "uploading", source: Window, expected = state.message) {
    if (state.sending || state.uploading || state.message !== expected) return;
    const token = Symbol(kind);
    function finish(error = "") {
      source.removeEventListener("pagehide", leave);
      if (state[kind] === token) publish({ [kind]: null, ...(kind === "uploading" && { error }) });
    }
    function leave() {
      finish("Attachment interrupted. Check the files before sending.");
    }
    source.addEventListener("pagehide", leave);
    publish({ [kind]: token, ...(kind === "uploading" && { error: "" }) });
    return { token, finish };
  }
  const draft = {
    snapshot: () => state,
    // A restored Back/Forward document may predate a send or edit elsewhere
    // in this tab. Never let its old snapshot resurrect the previous words.
    resume() {
      if (!state.stored) return;
      const recovered = migrate(key, splits);
      const current = decode(sessionStorage.getItem(key));
      earlier.splice(0, earlier.length, ...recovered);
      range = undefined;
      publish({ message: current, earlier: !!earlier.length });
    },
    preview: () =>
      earlier.length && !sessionStorage.getItem(key) && state.stored
        ? decode(sessionStorage.getItem(earlier[0]!))
        : state.message,
    subscribe: (listener: () => void, source: Window) => {
      listeners.add(listener);
      // Removing a split destroys its document without a React unmount.
      function unsubscribe(event?: PageTransitionEvent) {
        if (event?.persisted) return;
        source.removeEventListener("pagehide", unsubscribe);
        listeners.delete(listener);
      }
      source.addEventListener("pagehide", unsubscribe);
      return unsubscribe;
    },
    get range(): Range | undefined {
      return range;
    },
    set range(next: Range) {
      range = { ...next };
    },
    save,
    restore,
    begin,
    dismiss: () => publish({ error: "" }),
  };
  return draft;
}

// Pass only through the same-origin workspace frame chain, never across
// tabs or over a broadcast channel. The outer document owns the records.
function registry() {
  const drafts = new Map<string, ReturnType<typeof makeDraft>>();
  if (typeof window !== "undefined")
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) for (const draft of drafts.values()) draft.resume();
    });
  return {
    get(key: string, splits: string[]) {
      let draft = drafts.get(key);
      if (!draft) {
        draft = makeDraft(key, [...splits]);
        drafts.set(key, draft);
      }
      return draft;
    },
    volatileKeys: () => [...drafts.keys()].filter((key) => !drafts.get(key)!.snapshot().stored),
  };
}
type Shell = Window & { workspaceDrafts?: ReturnType<typeof registry> };
const local = registry();
function sharedDrafts() {
  if (typeof window === "undefined") return local;
  const parent = (pane || networkFrame) && window.frameElement ? (window.parent as Shell).workspaceDrafts : undefined;
  return ((window as Shell).workspaceDrafts = parent ?? local);
}
const shared = sharedDrafts();
function splitKeys(context: string) {
  return (networkPeer ? [SPLIT, REMOTE_SPLIT] : [SPLIT]).map((prefix) => personalKey(prefix + context));
}
export function draftStore(context: string) {
  return context.startsWith("agent:")
    ? shared.get(personalKey(MAIN + context), splitKeys(context))
    : local.get(personalKey(PREFIX + context), []);
}
export function readDraft(context: string): Message {
  return { ...draftStore(context).snapshot().message };
}
export function listDrafts() {
  const keys = new Set([...Object.keys(sessionStorage), ...shared.volatileKeys(), ...local.volatileKeys()]);
  const contexts = new Set<string>();
  const prefix = personalKey(PREFIX);
  const splits = splitKeys("");
  const agents = [personalKey(MAIN), ...splits, ...splits.map(backupKey)];
  for (const key of keys) {
    if (key.startsWith(prefix)) contexts.add(key.slice(prefix.length));
    for (const start of agents) if (key.startsWith(start + "agent:")) contexts.add(key.slice(start.length));
  }
  return [...contexts].map((context) => ({ context, draft: draftStore(context).preview() }));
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
