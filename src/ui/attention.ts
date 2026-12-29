import { networkPeer } from "./network-scope.ts";
import { personalKey, forMe, namedViewer, session } from "./identity.ts";
// How the page reaches the human: what waits for them, what each agent added since they last looked (kept in this
// browser, or in workspace preferences on desktop), which agents are quiet, the tab title and icon, and a notification when the
// page is not visible.
import { deferredNeeds } from "../core/desktop-preferences.ts";
import type { Elicitation } from "../core/elicitation.ts";
import type { Consultation } from "../core/consultation.ts";
import type { ZodType } from "zod";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { operation, peerOperation, showRefusal } from "./api.ts";
import type { HostState, StoredEntry, TrajectoryInfo } from "./api.ts";
import { below, Live, needOf, quiet } from "./facts.ts";
import {
  preferenceId,
  decodePreference,
  nullableNumberMap,
  numberMap,
  savePreference,
  stringList,
} from "./preferences.ts";
import {
  archiveCandidates,
  heldCandidates,
  holdArchive,
  manualArchiveBlockReasons,
  markedDone,
} from "./archive-policy.ts";
import { paths } from "./route.ts";
import { offerUndo } from "./presentation-undo.tsx";

type PendingNeed = {
  key: string;
  kind: "Answer" | "Start" | "Decide" | "Weigh in";
  at: string;
  who: string | null;
  task: number | null;
  what: string;
  detail: string;
  peerDeferred?: boolean;
} & ({ services: string[] } | { elicitation: Elicitation } | { consultation: Consultation });

export type Need = PendingNeed & { identity: string; act: () => void };

// The Needs You sheet opens at the item with this key, or the oldest active item before deferred ones.
export const openNeeds = (key?: string) =>
  document.dispatchEvent(new CustomEvent("needs", { bubbles: true, detail: key }));

// What waits for the human, oldest first, from host records only.
function decisionNeed(e: Elicitation) {
  if (e.status !== "pending") return [];
  const invited = e.invitedPeople?.find(({ id }) => forMe(id));
  const decides = forMe(e.targetPerson?.id);
  if (!decides && !invited) return [];
  return [
    {
      key: `elicitation:${e.id}`,
      kind: decides ? ("Answer" as const) : ("Weigh in" as const),
      at: decides ? e.createdAt : invited!.createdAt,
      who: e.requester,
      task: e.task,
      what: decides ? e.spec.title : `Weigh in · ${e.spec.title}`,
      detail: `decision ${e.id}${e.task !== null ? ` · task ${e.task}` : ""}`,
      elicitation: e,
    },
  ];
}

export function needsOf(state: HostState): Need[] {
  const needs: PendingNeed[] = [
    ...(state.elicitations ?? []).flatMap(decisionNeed),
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
  ];
  // Services that did not start after an interrupted shutdown wait for the human as one item.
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
    });
  return needs
    .map((need) => ({ ...need, identity: noticeIdentity(state.host, need), act: () => openNeeds(need.key) }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

const SEEN = "apple-pi-seen";
const READ = "apple-pi-read";
const DONE = "apple-pi-done";
const DEFERRED = "apple-pi-deferred";
const SNOOZE = "apple-pi-snooze";
const LEGACY_PINS = "apple-pi-pins";
const local = <T>(key: string, schema: ZodType<T>, fallback: T, peer?: string): T =>
  decodePreference(localStorage.getItem(personalKey(key, peer)), schema, fallback);

// The rail and embedded workspace share storage. Native storage events only reach the
// *other* documents; notify subscribers in the writing document with the same scoped key.
function useLocal<V extends number | null>(key: string, schema: ZodType<Record<string, V>>, peer?: string) {
  const scoped = personalKey(key, peer);
  const subscribe = useCallback(
    (notify: () => void) => {
      const changed = (event: StorageEvent) => {
        if (event.key === scoped || event.key === null) notify();
      };
      addEventListener(scoped, notify);
      addEventListener("storage", changed);
      return () => {
        removeEventListener(scoped, notify);
        removeEventListener("storage", changed);
      };
    },
    [scoped],
  );
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(scoped));
  return useMemo(() => decodePreference(raw, schema, {}), [raw, schema]);
}

function save(key: typeof DONE | typeof SNOOZE, value: Record<string, number | null>, peer?: string) {
  savePreference(key, value, peer);
  dispatchEvent(new Event(personalKey(key, peer)));
}

// Never mirror service paths to desktop preferences.
function deferralKey(need: Need) {
  return "services" in need ? `services:${preferenceId(JSON.stringify(need.services))}` : need.key;
}

export function useDeferredNeeds(needs: Need[], peer?: string) {
  const marks = useLocal(DEFERRED, deferredNeeds, peer);
  return useMemo(
    () =>
      new Set(
        needs
          .filter((need) => need.peerDeferred ?? marks[deferralKey(need)] === Date.parse(need.at))
          .map((need) => need.key),
      ),
    [marks, needs],
  );
}

export function deferNeed(need: Need, defer: boolean) {
  const marks = local(DEFERRED, deferredNeeds, {});
  const key = deferralKey(need);
  if (defer) marks[key] = Date.parse(need.at);
  else delete marks[key];
  savePreference(DEFERRED, marks);
  dispatchEvent(new Event(personalKey(DEFERRED)));
}

// Always merge with the latest receipts. A slower frame may still be looking at an earlier entry.
export function markSeen(t: TrajectoryInfo, seq: number, written: number, peer?: string) {
  const seen = local(SEEN, numberMap, {}, peer);
  const read = local(READ, numberMap, {}, peer);
  if ((seen[t.id] ?? -1) >= seq && (read[t.id] ?? 0) >= written) return;
  seen[t.id] = Math.max(seq, seen[t.id] ?? -1);
  read[t.id] = Math.max(written, read[t.id] ?? 0);
  savePreference(SEEN, seen, peer);
  savePreference(READ, read, peer);
  dispatchEvent(new Event(personalKey(SEEN, peer)));
  dispatchEvent(new Event(personalKey(READ, peer)));
}

// Whether the agent wrote an entry, as the host counts them in a trajectory's written.
const wrote = ({ source, entry }: StoredEntry) =>
  source !== "human" &&
  entry.type !== "model_change" &&
  entry.type !== "thinking_level_change" &&
  !(entry.type === "message" && (entry.message as { role: string }).role === "system");

// A linked window may end far before the host's last entry. Count every unknown
// slot after seq as a possible write: a high receipt cannot be undone by paging.
export const writtenThrough = (t: TrajectoryInfo, entries: StoredEntry[], seq: number) => {
  // The page includes inherited history; the host counts only this fork's own entries.
  const inherited = t.inheritedThrough ?? t.parent_seq ?? -1;
  if (seq <= inherited) return 0;
  const last = t.last_seq ?? inherited;
  if (seq >= last) return t.written + entries.filter((e) => e.seq > last && e.seq <= seq && wrote(e)).length;
  const knownThrough = entries.filter((e) => e.seq > inherited && e.seq <= seq && wrote(e)).length;
  const exceptions = entries.filter((e) => e.seq > seq && e.seq <= last && !wrote(e)).length;
  const possibleLater = last - seq - exceptions;
  return Math.max(knownThrough, t.written - possibleLater);
};

export function useSeen() {
  return { seen: useLocal(SEEN, numberMap), read: useLocal(READ, numberMap) };
}

const label = (text: string, peer?: string) => (peer ? `${text} · ${peer}` : text);

// Pins belong to the workspace (like view pins), not to the browser origin or a reusable agent name.
function setPin(id: string, pinned: boolean, peer?: string) {
  const params = { from: "human", relation: pinned ? "pinned" : "unpinned", to: `trajectory:${id}` };
  const request = peer ? peerOperation(peer, "record", params) : operation("record", params);
  return request.catch((error: unknown) => {
    showRefusal(label(`Could not save pin: ${String(error)}`, peer));
    return null;
  });
}

export async function togglePin(t: TrajectoryInfo, peer?: string) {
  if (!(await setPin(t.id, !t.pinned, peer))) return;
  if (t.pinned) offerUndo(label(`Unpinned ${t.name}`, peer), () => void setPin(t.id, true, peer));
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
async function markDone(all: TrajectoryInfo[], name: string, reasons: ReadonlyMap<string, string>, peer?: string) {
  const blocked = all.flatMap((t) => {
    const reason = reasons.get(t.name);
    return reason ? [{ name: t.name, reason }] : [];
  });
  const eligible = all.filter((t) => !reasons.has(t.name));
  const removed = eligible.filter((t) => t.pinned);
  const results = await Promise.all(removed.map((t) => setPin(t.id, false, peer)));
  const unpinned = removed.filter((_, i) => results[i]);
  const archived = eligible.filter((t) => !t.pinned || unpinned.includes(t));
  const done = local(DONE, nullableNumberMap, {}, peer);
  save(DONE, { ...done, ...Object.fromEntries(archived.map((t) => [t.id, t.last_seq ?? -1])) }, peer);
  if (archived.length)
    offerUndo(label(`Put ${name} on leave`, peer), () => {
      const current = local(DONE, nullableNumberMap, {}, peer);
      for (const t of archived) {
        if (current[t.id] !== (t.last_seq ?? -1)) continue;
        if (Object.hasOwn(done, t.id)) current[t.id] = done[t.id]!;
        else delete current[t.id];
        if (t.pinned) void setPin(t.id, true, peer);
      }
      save(DONE, current, peer);
    });
  const skipped = [
    ...blocked,
    ...removed.filter((t) => !unpinned.includes(t)).map((t) => ({ name: t.name, reason: "Could not remove pin" })),
  ];
  if (skipped.length) {
    const summary = archived.length ? `Put ${name} on leave` : `Could not put ${name} on leave`;
    showRefusal(label(`${summary}; kept visible: ${skipped.map((b) => `${b.name} (${b.reason})`).join(", ")}`, peer));
  }
}

export async function archiveAgent(state: HostState, name: string, peer?: string) {
  const t = state.trajectories.find((t) => t.name === name);
  if (!t) return;
  const reasons = leaveReasons(state);
  const reason = reasons.get(name);
  if (reason) return showRefusal(label(`Cannot put ${name} on leave: ${reason}`, peer));
  await markDone([t, ...below(state, t.name)], name, reasons, peer);
}

function leaveReasons(state: HostState) {
  return manualArchiveBlockReasons(state, namedViewer() ? pinsOf(state) : new Set());
}

export function descendantLeave(state: HostState, lead: TrajectoryInfo, active: TrajectoryInfo[], peer?: string) {
  const reasons = leaveReasons(state);
  const count = active.filter((t) => !reasons.has(t.name)).length;
  const reason = active.length
    ? "All remaining descendants need attention or are protected."
    : "All descendants are already on leave.";
  return {
    count,
    reason: count ? null : reason,
    leave: () => markDone(active, `descendants of ${lead.name}`, reasons, peer),
  };
}

// An explicit restore overrides automatic aging until the human archives the agent again.
export const notDone = (id: string, peer?: string) =>
  save(DONE, { ...local(DONE, nullableNumberMap, {}, peer), [id]: null }, peer);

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

export function snoozeAgent(id: string, name: string, until: number | null, peer?: string) {
  const current = local(SNOOZE, numberMap, {}, peer);
  const before = current[id];
  if (until === null) delete current[id];
  else current[id] = until;
  save(SNOOZE, current, peer);
  if (until !== null)
    offerUndo(label(`Snoozed ${name}`, peer), () => {
      const latest = local(SNOOZE, numberMap, {}, peer);
      if (latest[id] !== until) return;
      if (before === undefined) delete latest[id];
      else latest[id] = before;
      save(SNOOZE, latest, peer);
    });
}

export function snoozeBlocked(state: HostState, t: TrajectoryInfo, needs: Need[]) {
  return needOf(state, t) <= 2 || needs.some((need) => need.who === t.name);
}

function useSnooze(state: HostState | undefined, needs: Need[], clock: number, peer?: string) {
  const marks = useLocal(SNOOZE, numberMap, peer);
  const { active, expired } = useMemo(() => {
    const active = new Map<string, number>();
    const expired: TrajectoryInfo[] = [];
    // An urgent event breaks the deferral permanently, rather than re-snoozing once answered.
    for (const t of state?.trajectories ?? []) {
      const until = marks[t.id];
      if (until === undefined) continue;
      if (until <= clock || snoozeBlocked(state!, t, needs)) expired.push(t);
      else active.set(t.name, until);
    }
    return { active, expired };
  }, [state, marks, needs, clock]);
  useEffect(() => {
    if (!expired.length) return;
    const latest = local(SNOOZE, numberMap, {}, peer);
    const remove = expired.filter((t) => latest[t.id] === marks[t.id]);
    if (!remove.length) return;
    for (const t of remove) delete latest[t.id];
    save(SNOOZE, latest, peer);
  }, [expired, marks, peer]);
  return active;
}

const noNeeds: Need[] = [];

// Quiet additions wait for navigation. Archive additions also happen on a clock, even in a long-lived idle tab.
// Restorations and protection changes take effect immediately. Auto archive never marks entries read.
export function useTiers(state: HostState | undefined, requests?: Need[], peer?: string): Tiers | null {
  const needs = useMemo(() => requests ?? (state ? needsOf(state) : noNeeds), [requests, state]);
  const read = useLocal(READ, numberMap, peer);
  const marked = useLocal(DONE, nullableNumberMap, peer);
  // Upgrade name-keyed preferences only when they still describe this exact record.
  // A reused name must not inherit an old archive mark. New marks always use the immutable agent id.
  useEffect(() => {
    // Most snapshots have only immutable IDs. Only re-read and validate the
    // entire storage record when we might actually need to merge a write.
    if (!state?.trajectories.some((t) => t.id !== t.name && Object.hasOwn(marked, t.name))) return;
    const existing = local(DONE, nullableNumberMap, {}, peer);
    const legacy = state.trajectories.filter((t) => t.id !== t.name && Object.hasOwn(existing, t.name));
    if (!legacy.length) return;
    for (const t of legacy) {
      const mark = existing[t.name];
      if (!Object.hasOwn(existing, t.id) && (mark === null || mark === (t.last_seq ?? -1))) existing[t.id] = mark;
      delete existing[t.name];
    }
    save(DONE, existing, peer);
  }, [state, peer]);
  const clock = useArchiveClock();
  const snoozed = useSnooze(state, needs, clock, peer);
  const held = useRef<{
    at: string;
    clock: number;
    quietAt: string;
    quiet: Set<string>;
    auto: Map<string, string>;
  } | null>(null);
  const at = location.pathname;
  const quietAt = at + location.search;
  return useMemo(() => {
    if (!state) return null;
    const pins = pinsOf(state);
    const { unseen, now, protectedNames } = attentionCounts(state, read, pins, snoozed, needs);
    const previous = held.current?.at === at ? held.current : null;
    const kept = heldCandidates(held.current?.quietAt === quietAt ? held.current.quiet : undefined, now);
    const snapshot = previous?.clock === clock ? previous.auto : undefined;
    const auto = holdArchive(state, archiveCandidates(state, unseen, protectedNames, marked, Date.now()), snapshot);
    held.current = { at, clock, quietAt, quiet: kept, auto };

    // Viewing an archived record exposes it in the rail without permanently undoing its archive status.
    const current = currentAgent(state, at, peer);
    const manual = markedDone(state, pins, marked);
    const autoArchived = new Set([...auto.keys()].filter((name) => !manual.has(name)));
    return {
      snoozed,
      quiet: kept,
      unseen,
      done: new Set([...manual, ...[...autoArchived].filter((name) => name !== current)]),
      autoArchived,
    };
  }, [at, quietAt, state, read, marked, clock, snoozed, needs, peer]);
}

// Decode one candidate instead of building several encoded URLs per agent.
// Keep roster order for ID/name collisions and verify the exact canonical URL.
function currentAgent(state: HostState, at: string, peer?: string) {
  const part = (peer ? /^\/network\/([^/]+)$/ : /^\/(?:agent|t|view)\/([^/]+)/).exec(at)?.[1];
  if (!part) return;
  let key: string;
  try {
    key = decodeURIComponent(part);
  } catch {
    return;
  }
  if (peer) key = key.slice(peer.length + 1);
  return state.trajectories.find((t) => (key === t.name || key === t.id) && isCurrent(at, t, peer))?.name;
}

function isCurrent(at: string, t: TrajectoryInfo, peer?: string) {
  if (peer) return at === paths.remote(`${peer}/${t.id}`);
  return (
    at === paths.trajectory(t.name) ||
    at === paths.trajectory(t.id) ||
    at === `/t/${encodeURIComponent(t.name)}` ||
    at.startsWith(`/view/${encodeURIComponent(t.name)}/`)
  );
}

function attentionCounts(
  state: HostState,
  read: Record<string, number>,
  pins: Set<string>,
  snoozed: Map<string, number>,
  needs: Need[],
) {
  const unseen = new Map<string, number>();
  const now = new Set<string>();
  for (const t of state.trajectories) {
    if (t.sideThread) continue;
    const count = Math.max(0, t.written - (read[t.id] ?? 0));
    unseen.set(t.name, count);
    if (!count && quiet(state, t, count)) now.add(t.name);
  }
  // Activity includes direct questions, but not invitations to weigh in.
  // Don't bury an invited agent in Quiet or let automatic aging hide it.
  const protectedNames = new Set([...pins, ...snoozed.keys()]);
  for (const need of needs) {
    if (!need.who) continue;
    now.delete(need.who);
    protectedNames.add(need.who);
  }
  return { unseen, now, protectedNames };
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
    const title = networkPeer ? `${networkPeer} · Apple Pi` : "Apple Pi";
    document.title = count > 0 ? `(${count}) ${title}` : title;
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

function browserNotice(need: Need, current: () => Need | undefined) {
  const notice = new Notification(`${need.kind}${need.who ? ` · ${need.who}` : ""}`, {
    body: need.what,
    tag: personalKey(need.key),
  });
  notice.onclick = () => {
    focus();
    const active = current();
    if (active) active.act();
    else unavailableNotice();
    notice.close();
  };
  return notice;
}

function unavailableNotice() {
  showRefusal("This notification is no longer available. Check Needs you for current requests.");
}

// A numeric key can be reused. The desktop bridge sees only a random token;
// only a fingerprint of this identity goes in the destination URL.
function noticeIdentity(host: HostState["host"], need: PendingNeed) {
  const record =
    "services" in need
      ? need.services
      : "elicitation" in need
        ? [need.elicitation.requesterId, need.elicitation.revision ?? 1]
        : need.consultation.requesterId;
  return JSON.stringify([host.id, host.started_at, need.key, need.kind, need.at, need.who, record]);
}

export const PendingOwnerSnapshots = createContext<ReadonlySet<string>>(new Set());
const noticePeer = (key: string) => /^peer:([^:]+):/.exec(key)?.[1];
type NoticeTokens = Map<string, { key: string; identity: string; notice?: Notification }>;

function pruneNotices(tokens: NoticeTokens, current: Map<string, Need>, waiting: ReadonlySet<string>) {
  for (const [token, { key, identity, notice }] of tokens) {
    const after = current.get(key);
    if (after?.identity === identity) continue;
    // The multiplexed stream restarts even when *another* machine joins.
    // Hold the token, not an actionable snapshot, until a fresh read or loss.
    const peer = noticePeer(key);
    if (!after && peer && waiting.has(peer)) continue;
    tokens.delete(token);
    notice?.close();
  }
}

// Only fresh needs while away. Keep opaque click tokens in this page, so an
// old notification cannot accidentally open an item in another workspace.
export function useNotifications(needs: Need[], ready: boolean, peers: string[] = []) {
  const waiting = useContext(PendingOwnerSnapshots);
  const connected = useRef(new Set<string>());
  const known = useRef<Map<string, Need> | null>(null);
  const tokens = useRef<NoticeTokens>(new Map());
  useLayoutEffect(() => {
    if (!ready) return;
    const clicked = (event: Event) => {
      const token = (event as CustomEvent<string>).detail;
      const target = tokens.current.get(token);
      tokens.current.delete(token);
      const item = target && known.current?.get(target.key);
      if (item) item.act();
      else unavailableNotice();
    };
    if (native) addEventListener("apple-pi-notification", clicked);
    return () => {
      removeEventListener("apple-pi-notification", clicked);
      known.current = null;
      for (const target of tokens.current.values()) target.notice?.close();
      tokens.current.clear();
    };
  }, [ready]);
  useLayoutEffect(() => {
    if (!ready) return;
    // A peer's first snapshot (also after a disconnect) establishes a baseline,
    // just like the first local state. Never notify old questions as new arrivals.
    const previous = known.current;
    const fresh = previous
      ? needs.filter(({ key }) => {
          const peer = noticePeer(key);
          return (!peer || connected.current.has(peer)) && !previous.has(key);
        })
      : [];
    connected.current = new Set(peers);
    known.current = new Map(needs.map((need) => [need.key, need]));
    pruneNotices(tokens.current, known.current, waiting);
    const away = () => document.visibilityState !== "visible" || (native && !document.hasFocus());
    if (!fresh.length || !away()) return;
    // Reserve tokens before waiting for permission. Once a need disappears its
    // token stays invalid, even if a reconnect brings back the very same key.
    const pending = fresh.map(({ key, identity }) => {
      const token = crypto.randomUUID();
      tokens.current.set(token, { key, identity });
      return token;
    });
    void permissionFor("status").then((permission) => {
      for (const token of pending) {
        const target = tokens.current.get(token);
        if (!target) continue;
        const current = () => (tokens.current.has(token) ? known.current?.get(target.key) : undefined);
        const need = current();
        if (permission !== "granted" || !away() || !need) tokens.current.delete(token);
        else if (native) void native.postMessage(token).catch(() => tokens.current.delete(token));
        else {
          try {
            const notice = browserNotice(need, current);
            target.notice = notice;
            notice.onclose = notice.onerror = () => {
              tokens.current.delete(token);
            };
          } catch {
            // Some mobile browsers expose permission but reject the constructor.
            tokens.current.delete(token);
          }
        }
      }
    });
  }, [needs, ready, peers, waiting]);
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
