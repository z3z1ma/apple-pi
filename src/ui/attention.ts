import { personalKey, forMe, humanAuthor, namedViewer, session } from "./identity.ts";
// How the page reaches the human: what waits for them, what each agent added since they last looked (kept in this
// browser, or in workspace preferences on desktop), which agents are quiet, the tab title and icon, and a notification when the
// page is not visible.
import type { Elicitation } from "../core/elicitation.ts";
import type { Consultation } from "../core/consultation.ts";
import type { ZodType } from "zod";
import { useContext, useEffect, useRef, useState } from "react";
import { operation, showRefusal } from "./api.ts";
import type { HostState, HumanRequest, OpenChoice, StoredEntry, TrajectoryInfo } from "./api.ts";
import { below, indexOf, Live, needOf, primaryAgents, quiet, topOf } from "./facts.ts";
import { decodePreference, nullableNumberMap, numberMap, savePreference, stringList } from "./preferences.ts";
import {
  archiveCandidates,
  heldCandidates,
  holdArchive,
  manualArchiveBlockReason,
  manualArchiveBlockReasons,
  markedDone,
} from "./archive-policy.ts";
import { viewTitle } from "./marks.tsx";
import { offerUndo } from "./presentation-undo.tsx";

export type Need = {
  key: string;
  kind: "Answer" | "Choose" | "Start" | "Decide";
  at: string;
  who: string | null;
  task: number | null;
  what: string;
  detail: string;
  act: () => void;
} & (
  | { request: HumanRequest }
  | { choice: OpenChoice }
  | { services: string[] }
  | { elicitation: Elicitation }
  | { consultation: Consultation }
);

// The Needs You sheet opens at the item with this key, or at the oldest.
export const openNeeds = (key?: string) => dispatchEvent(new CustomEvent("needs", { detail: key }));

// What waits for the human, oldest first, from host records only.
export function needsOf(state: HostState, choices: OpenChoice[]): Need[] {
  const under = (name: string | null) => {
    const t = indexOf(state).byName.get(name ?? "");
    const top = t && topOf(state, t);
    return top ? ` · under ${top.name}` : "";
  };
  const needs = [
    ...state.requests
      .filter((r) => forMe(r.responder_person_id))
      .map((r) => ({
        key: `request:${r.id}`,
        kind: "Answer" as const,
        at: r.created_at,
        who: r.sender,
        task: r.task_id,
        what: r.body,
        detail: `${r.sender ?? humanAuthor(r)}${under(r.sender)} · request ${r.id}${r.task_id !== null ? ` · task ${r.task_id}` : ""}`,
        request: r,
      })),
    ...(state.elicitations ?? [])
      .filter((e) => forMe(e.targetPerson?.id) && e.status === "pending")
      .map((e) => ({
        key: `elicitation:${e.id}`,
        kind: "Answer" as const,
        at: e.createdAt,
        who: e.requester,
        task: e.task,
        what: e.spec.title,
        detail: `elicitation ${e.id}${e.task !== null ? ` · task ${e.task}` : ""}`,
        elicitation: e,
      })),
    ...(state.consultations ?? [])
      .filter((c) => forMe(c.targetPerson?.id) && c.phase === "awaiting_decision" && c.elicitationId === null)
      .map((c) => ({
        key: `consultation:${c.id}`,
        kind: "Decide" as const,
        at: c.createdAt,
        who: c.requester,
        task: c.task,
        what: c.title,
        detail: `consultation ${c.id} · task ${c.task}`,
        consultation: c,
      })),
    ...choices.map((c) => ({
      key: `choice:${c.path}@${c.revision}`,
      kind: "Choose" as const,
      at: c.created_at,
      // A view written in a message is its author's question.
      who: c.text === null ? null : c.agent,
      task: c.task,
      what: c.questions.join(" · "),
      detail: `${c.task !== null ? `task ${c.task}` : c.agent} · ${viewTitle(c.path, c.text)} · waits for your choice`,
      choice: c,
    })),
  ];
  // Services that did not start after a crash or a restore wait for the human as one item.
  const waiting = state.extensions.filter((e) => e.kind === "service" && e.state === "waiting");
  if (waiting.length && session()?.person.role !== "member")
    needs.push({
      key: "services",
      kind: "Start" as const,
      at: state.host.started_at,
      who: null,
      task: null,
      what: `${waiting.length} service${waiting.length === 1 ? "" : "s"}`,
      detail: waiting.map((e) => `${e.owner} · ${e.name}`).join(" · "),
      services: waiting.map((e) => e.path),
    } as never);
  return needs
    .map((need) => ({ ...need, act: () => openNeeds(need.key) }) as Need)
    .sort((a, b) => a.at.localeCompare(b.at));
}

const SEEN = "apple-pi-seen";
const READ = "apple-pi-read";
const stored = (key: string): Record<string, number> =>
  decodePreference(localStorage.getItem(personalKey(key)), numberMap, {});
let seen = stored(SEEN);
let read = stored(READ);
export function loadSeen() {
  seen = stored(SEEN);
  read = stored(READ);
}

// What the human has seen of an agent, by trajectory id: the last entry they saw in its record, and how many of the
// entries it wrote they had seen then.
export function markSeen(t: TrajectoryInfo, seq: number, written: number) {
  if ((seen[t.id] ?? -1) >= seq && (read[t.id] ?? 0) >= written) return;
  seen = { ...stored(SEEN), [t.id]: Math.max(seq, seen[t.id] ?? -1) };
  read = { ...stored(READ), [t.id]: written };
  savePreference(SEEN, seen);
  savePreference(READ, read);
  dispatchEvent(new Event("seen"));
}

// Whether the agent wrote an entry, as the host counts them in a trajectory's written.
const wrote = ({ source, entry }: StoredEntry) =>
  source !== "human" &&
  entry.type !== "model_change" &&
  entry.type !== "thinking_level_change" &&
  !(entry.type === "message" && (entry.message as { role: string }).role === "system");

// How many entries the agent had written through seq: the host's count at its last seq, corrected by the entries the
// page holds between that seq and this one, as entries and state arrive apart.
export const writtenThrough = (t: TrajectoryInfo, entries: StoredEntry[], seq: number) => {
  const last = t.last_seq ?? -1;
  return (
    t.written +
    entries.filter((e) => wrote(e) && e.seq > last && e.seq <= seq).length -
    entries.filter((e) => wrote(e) && e.seq > seq && e.seq <= last).length
  );
};

export function useSeen() {
  const [value, setValue] = useState({ seen, read });
  useEffect(() => {
    const update = () => setValue({ seen: (seen = stored(SEEN)), read: (read = stored(READ)) });
    addEventListener("seen", update);
    addEventListener("storage", update);
    return () => {
      removeEventListener("seen", update);
      removeEventListener("storage", update);
    };
  }, []);
  return value;
}

// Archive marks are kept in this browser with the agent’s last entry then, or null when the human took it back.
const LEGACY_PINS = "apple-pi-pins";
const DONE = "apple-pi-done";
const local = <T>(key: string, schema: ZodType<T>, fallback: T): T =>
  decodePreference(localStorage.getItem(personalKey(key)), schema, fallback);
const save = (key: typeof DONE | typeof SNOOZE, value: Record<string, number | null>) => (
  savePreference(key, value),
  dispatchEvent(new Event(key))
);

function useLocal<T>(key: string, schema: ZodType<T>, fallback: T) {
  const [value, setValue] = useState(() => local(key, schema, fallback));
  useEffect(() => {
    const update = () => setValue(local(key, schema, fallback));
    addEventListener(key, update);
    addEventListener("storage", update);
    return () => {
      removeEventListener(key, update);
      removeEventListener("storage", update);
    };
  }, [key]);
  return value;
}

// Pins belong to the workspace (like view pins), not to the browser origin or a reusable agent name.
const setPin = (id: string, pinned: boolean) =>
  operation("link", { from: "human", relation: pinned ? "pinned" : "unpinned", to: `trajectory:${id}` }).catch(
    (error: unknown) => {
      showRefusal(`Could not save pin: ${String(error)}`);
      return null;
    },
  );

export async function togglePin(t: TrajectoryInfo) {
  if (!(await setPin(t.id, !t.pinned))) return;
  if (t.pinned) offerUndo(`Unpinned ${t.name}`, () => void setPin(t.id, true));
}

export const pinsOf = (state: HostState | undefined) =>
  new Set(state?.trajectories.filter((t) => t.pinned).map((t) => t.name));

// Upgrade the old origin-local name list once, without overriding a recorded pin or unpin.
export async function importLegacyPins(state: HostState) {
  const legacy = local(LEGACY_PINS, stringList, []);
  if (!legacy.length) return;
  const pending = state.trajectories.filter((t) => legacy.includes(t.name) && t.pinned == null);
  const results = await Promise.all(pending.map((t) => setPin(t.id, true)));
  if (results.every(Boolean)) localStorage.removeItem(personalKey(LEGACY_PINS));
}

// Explicit archive takes the eligible part of a subtree off the floor and rail without acknowledging unread entries.
// A protected descendant stays visible; the caller reports why. Pins are removed only for agents actually archived.
async function markDone(state: HostState, name: string, choices: readonly OpenChoice[]) {
  const all = state.trajectories.filter((t) => t.name === name).flatMap((t) => [t, ...below(state, t.name)]);
  const reasons = manualArchiveBlockReasons(state, namedViewer() ? pinsOf(state) : new Set(), choices);
  const blocked = all.flatMap((t) => {
    const reason = reasons.get(t.name);
    return reason ? [{ name: t.name, reason }] : [];
  });
  const eligible = all.filter((t) => !blocked.some((b) => b.name === t.name));
  const removed = eligible.filter((t) => t.pinned);
  const results = await Promise.all(removed.map((t) => setPin(t.id, false)));
  const unpinned = removed.filter((_, i) => results[i]);
  const archived = eligible.filter((t) => !t.pinned || unpinned.includes(t));
  const done = local(DONE, nullableNumberMap, {});
  save(DONE, { ...done, ...Object.fromEntries(archived.map((t) => [t.id, t.last_seq ?? -1])) });
  if (archived.length)
    offerUndo(`Put ${name} on leave`, () => {
      const current = local(DONE, nullableNumberMap, {});
      for (const t of archived) {
        if (current[t.id] !== (t.last_seq ?? -1)) continue;
        if (Object.hasOwn(done, t.id)) current[t.id] = done[t.id]!;
        else delete current[t.id];
      }
      save(DONE, current);
      for (const t of unpinned) void setPin(t.id, true);
    });
  return [
    ...blocked,
    ...removed.filter((t) => !unpinned.includes(t)).map((t) => ({ name: t.name, reason: "Could not remove pin" })),
  ];
}

export const choicesOf = (needs: Need[]) => needs.flatMap((need) => ("choice" in need ? [need.choice] : []));

export async function archiveAgent(state: HostState, name: string, needs: Need[]) {
  const t = state.trajectories.find((t) => t.name === name);
  if (!t) return;
  const choices = choicesOf(needs);
  const reason = manualArchiveBlockReason(state, t, namedViewer() ? pinsOf(state) : new Set(), choices);
  if (reason) return showRefusal(`Cannot put ${name} on leave: ${reason}`);
  const blocked = await markDone(state, name, choices);
  if (blocked.length)
    showRefusal(`Put ${name} on leave; kept visible: ${blocked.map((b) => `${b.name} (${b.reason})`).join(", ")}`);
}

// An explicit restore overrides automatic aging until the human archives the agent again.
export const notDone = (id: string) => save(DONE, { ...local(DONE, nullableNumberMap, {}), [id]: null });

export const isArchived = (tiers: Tiers, t: TrajectoryInfo) => tiers.done.has(t.name) || tiers.autoArchived.has(t.name);

export type Tiers = {
  snoozed: Map<string, number>;
  quiet: Set<string>;
  unseen: Map<string, number>;
  done: Set<string>;
  autoArchived: Set<string>;
};

// A low-frequency clock independent of host events. Catch up immediately after sleep or a background tab.
function useArchiveClock() {
  const live = useContext(Live);
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    const refresh = () => setClock(Date.now());
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [live]);
  return clock;
}

const SNOOZE = "apple-pi-snooze";

export function snoozeAgent(id: string, name: string, until: number | null) {
  const current = local(SNOOZE, numberMap, {});
  const before = current[id];
  if (until === null) delete current[id];
  else current[id] = until;
  save(SNOOZE, current);
  if (until !== null)
    offerUndo(`Snoozed ${name}`, () => {
      const latest = local(SNOOZE, numberMap, {});
      if (latest[id] !== until) return;
      if (before === undefined) delete latest[id];
      else latest[id] = before;
      save(SNOOZE, latest);
    });
}

export function snoozeBlocked(state: HostState, t: TrajectoryInfo, needs: Need[]) {
  return needOf(state, t) <= 2 || needs.some((need) => needForAgent(state, t, need));
}

function needForAgent(state: HostState, t: TrajectoryInfo, need: Need) {
  if (need.who === t.name) return true;
  if (!("choice" in need)) return false;
  if (need.choice.agent !== null) return need.choice.agent === t.name;
  const task = state.tasks.find((task) => task.id === need.task);
  return Boolean(task?.participants.some((p) => p.name === t.name));
}

function useSnooze(state: HostState | undefined, needs: Need[], clock: number) {
  const marks = useLocal(SNOOZE, numberMap, {});
  const active = new Map<string, number>();
  const expired: TrajectoryInfo[] = [];
  // An urgent event breaks the deferral permanently, rather than re-snoozing once answered.
  for (const t of state?.trajectories ?? []) {
    const until = marks[t.id];
    if (until === undefined) continue;
    if (until <= clock || snoozeBlocked(state!, t, needs)) expired.push(t);
    else active.set(t.name, until);
  }
  useEffect(() => {
    if (!expired.length) return;
    const latest = local(SNOOZE, numberMap, {});
    const remove = expired.filter((t) => latest[t.id] === marks[t.id]);
    if (!remove.length) return;
    for (const t of remove) delete latest[t.id];
    save(SNOOZE, latest);
  });
  return active;
}

// Quiet additions wait for navigation. Archive additions also happen on a clock, even in a long-lived idle tab.
// Restorations and protection changes take effect immediately. Auto archive never marks entries read.
export function useTiers(state: HostState | undefined, needs: Need[] = []): Tiers | null {
  const { read } = useSeen();
  const pins = pinsOf(state);
  const marked = useLocal(DONE, nullableNumberMap, {});
  // Upgrade name-keyed preferences only when they still describe this exact record.
  // A reused name must not inherit an old archive mark. New marks always use the immutable agent id.
  useEffect(() => {
    if (!state) return;
    const existing = local(DONE, nullableNumberMap, {});
    const legacy = state.trajectories.filter((t) => t.id !== t.name && Object.hasOwn(existing, t.name));
    if (!legacy.length) return;
    for (const t of legacy) {
      const mark = existing[t.name];
      if (!Object.hasOwn(existing, t.id) && (mark === null || mark === (t.last_seq ?? -1))) existing[t.id] = mark;
      delete existing[t.name];
    }
    save(DONE, existing);
  }, [state]);
  const clock = useArchiveClock();
  const snoozed = useSnooze(state, needs, clock);
  const held = useRef<{
    at: string;
    clock: number;
    quietAt: string;
    quiet: Set<string>;
    auto: Map<string, string>;
  } | null>(null);
  if (!state) return null;
  const { unseen, now } = attentionCounts(state, read);
  const at = location.pathname;
  const previous = held.current?.at === at ? held.current : null;
  const quietAt = at + location.search;
  const kept = heldCandidates(held.current?.quietAt === quietAt ? held.current.quiet : undefined, now);
  const choices = needs.flatMap((need) => ("choice" in need ? [need.choice] : []));
  const snapshot = previous?.clock === clock ? previous.auto : undefined;
  const auto = holdArchive(
    state,
    archiveCandidates(state, unseen, new Set([...pins, ...snoozed.keys()]), marked, choices, Date.now()),
    snapshot,
  );
  held.current = { at, clock, quietAt, quiet: kept, auto };

  // Viewing an archived record exposes it in the rail without permanently undoing its archive status.
  const current = state.trajectories.find(
    (t) =>
      at === `/agent/${encodeURIComponent(t.name)}` ||
      at === `/t/${encodeURIComponent(t.name)}` ||
      at.startsWith(`/view/${encodeURIComponent(t.name)}/`),
  )?.name;
  const manual = markedDone(state, pins, marked, choices);
  const autoArchived = new Set([...auto.keys()].filter((name) => !manual.has(name)));
  return {
    snoozed,
    quiet: kept,
    unseen,
    done: new Set([...manual, ...[...autoArchived].filter((name) => name !== current)]),
    autoArchived,
  };
}

function attentionCounts(state: HostState, read: Record<string, number>) {
  const unseen = new Map<string, number>();
  const now = new Set<string>();
  for (const t of primaryAgents(state)) {
    const count = Math.max(0, t.written - (read[t.id] ?? 0));
    unseen.set(t.name, count);
    if (quiet(state, t, count)) now.add(t.name);
  }
  return { unseen, now };
}

function resolved(color: string) {
  const probe = document.createElement("i");
  probe.style.color = color;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

function icon(waiting: boolean) {
  const ink = resolved("var(--fg)");
  const dot = waiting ? `<circle cx="25" cy="7" r="7" fill="${resolved("var(--attn-mark)")}"/>` : "";
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13.5" fill="none" stroke="${ink}" stroke-width="2.5"/><path d="M10 11h12M13 11v11M19 11v11" stroke="${ink}" stroke-width="2.5" stroke-linecap="round"/>${dot}</svg>`,
  )}`;
}

// The tab title counts what needs the human; the icon carries a saffron dot while anything does.
export function useTabSignals(count: number) {
  useEffect(() => {
    document.title = count > 0 ? `(${count}) Apple Pi` : "Apple Pi";
    let link = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.append(link);
    }
    link.href = icon(count > 0);
  }, [count]);
}

// WKWebView does not implement the browser Notifications API. The packaged app
// provides a narrow, origin-checked bridge on the main frame only.
type NativeNotifications = { postMessage: (message: string) => Promise<unknown> };
const native =
  window === window.top
    ? (window as Window & { webkit?: { messageHandlers?: { applePiNotifications?: NativeNotifications } } }).webkit
        ?.messageHandlers?.applePiNotifications
    : undefined;

async function permissionFor(command: "status" | "request"): Promise<NotificationPermission | null> {
  try {
    if (native) {
      const result = await native.postMessage(command);
      return result === "default" || result === "granted" || result === "denied" ? result : null;
    }
    if (typeof Notification === "undefined") return null;
    return command === "status" ? Notification.permission : await Notification.requestPermission();
  } catch {
    return null;
  }
}

function browserNotice(need: Need) {
  const notice = new Notification(`${need.kind}${need.who ? ` · ${need.who}` : ""}`, {
    body: need.what,
    tag: personalKey(need.key),
  });
  notice.onclick = () => {
    focus();
    need.act();
    notice.close();
  };
}

// Only fresh needs while away. Keep opaque click tokens in this page, so an
// old notification cannot accidentally open an item in another workspace.
export function useNotifications(needs: Need[], ready: boolean) {
  const known = useRef<Set<string> | null>(null);
  const tokens = useRef(new Map<string, string>());
  useEffect(() => {
    if (!native || !ready) return;
    const clicked = (event: Event) => {
      const key = tokens.current.get((event as CustomEvent<string>).detail);
      if (key) openNeeds(key);
    };
    addEventListener("apple-pi-notification", clicked);
    return () => removeEventListener("apple-pi-notification", clicked);
  }, [ready]);
  useEffect(() => {
    if (!ready) return;
    const fresh = known.current ? needs.filter((need) => !known.current!.has(need.key)) : [];
    known.current = new Set(needs.map((need) => need.key));
    for (const [token, key] of tokens.current) if (!known.current.has(key)) tokens.current.delete(token);
    const away = () => document.visibilityState !== "visible" || (native && !document.hasFocus());
    if (!fresh.length || !away()) return;
    void permissionFor("status").then((permission) => {
      if (permission !== "granted" || !away()) return;
      for (const need of fresh) {
        if (!known.current?.has(need.key)) continue;
        if (native) {
          const token = crypto.randomUUID();
          tokens.current.set(token, need.key);
          void native.postMessage(token).catch(() => tokens.current.delete(token));
        } else browserNotice(need);
      }
    });
  }, [needs, ready]);
}

export function useNotifyPermission() {
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  useEffect(() => {
    const refresh = () => void permissionFor("status").then(setPermission);
    refresh();
    addEventListener("focus", refresh);
    return () => removeEventListener("focus", refresh);
  }, []);
  const ask = () => permissionFor("request").then(setPermission);
  return { native: Boolean(native), permission, ask };
}
