import { pane, networkSplit } from "./pane.ts";
import { networkPeer } from "./network-scope.ts";
import { indexOf, useMarkRoster } from "./facts.ts";
import { commandActivity, commandIndex, inferenceScope, recordTail } from "./record-tail.ts";
import { personalKey, myMessage } from "./identity.ts";
// Record data and its indexed reading model, independent of presentation and scrolling.
import { z } from "zod";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import * as api from "./api.ts";
import type {
  CommandRecord,
  DecisionAnchor,
  HostState,
  Inference,
  ScriptCall,
  StackEdit,
  StoredEntry,
  TrajectoryInfo,
} from "./api.ts";
import { useSeen } from "./attention.ts";
import { booleanMap, decodePreference, readingPlace } from "./preferences.ts";
import { itemsOf, turnsOf, setupEntry, streamingText, type Item, type Turn, type Edit } from "./record-facts.ts";

// Earlier versions persisted automatic jumps to unread entries as reading positions.
const lane = pane || networkSplit ? "-split" : "";
const PLACES = `apple-pi-reading-v2${lane}`;
const FOLDS = `apple-pi-folds${lane}`;
export type Place = { seq: number; offset: number; follow: boolean };
const places = z.record(z.string(), readingPlace);
const folded = z.record(z.string(), booleanMap);
const stored = <T>(key: string, schema: z.ZodType<Record<string, T>>): Record<string, T> =>
  decodePreference(sessionStorage.getItem(personalKey(key)), schema, {});
const store = <T>(key: string, schema: z.ZodType<Record<string, T>>, name: string, value: T) =>
  sessionStorage.setItem(personalKey(key), JSON.stringify({ ...stored(key, schema), [name]: value }));

export const savedPlace = (name: string) => stored(PLACES, places)[name];
export const savePlace = (name: string, value: Place) => store(PLACES, places, name, value);

// Keeps an array's identity, and each element's, while the values are the same, so drawn items are not redrawn.
function keep<T>(previous: T[], next: T[]): T[] {
  const known = new Map(previous.map((value) => [JSON.stringify(value), value]));
  const merged = next.map((value) => known.get(JSON.stringify(value)) ?? value);
  return merged.length === previous.length && merged.every((value, i) => value === previous[i]) ? previous : merged;
}

// Keep the owner preview cache's exact 50-row key; the reader fills the rest in stages.
export const RECORD_DEPTH = networkPeer ? 250 : 450;
export const RECORD_CONTEXT = networkPeer ? RECORD_DEPTH : 1250;
const openingCount = api.PAGE;

type PageCursor = { before?: number; after?: number };
function pageStalled(at: PageCursor, list: StoredEntry[], last: number | null) {
  if (at.before !== undefined && (list[0]?.seq ?? at.before) >= at.before) return true;
  return at.after !== undefined && last !== null && last > at.after && !list.length;
}
function newerCursor(end: number | undefined, last: number | null, whole: boolean, ready: boolean) {
  // A loaded, empty record has a valid cursor just before sequence zero.
  if (ready && last !== null && end === undefined) return -1;
  return end !== undefined && (last !== null ? end < last : whole) ? end : undefined;
}

// The record is read as a window: a page where it opens, a page more when the reading reaches either edge, and what is
// written while the window holds the end. Undefined `from` waits; null opens at the end.
function useRecordWindow(
  key: string,
  name: string,
  from: { around?: string; at?: number } | null | undefined,
  last: number | null,
  liveRecord: boolean,
) {
  const [entries, setEntries] = useState<StoredEntry[]>([]);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof api.entriesPreview>>>();
  const [attempt, setAttempt] = useState(0);
  const [openingFailed, setOpeningFailed] = useState<"missing" | "unavailable" | null>(null);
  const [newerFailed, setNewerFailed] = useState(false);
  const generation = useRef(0);
  const reading = useRef({ older: false, newer: false });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  const historyRequest = useRef<AbortController | null>(null);
  const whole = useRef(true);
  const [loaded, setLoaded] = useState<{ key: string; opening: string | undefined } | null>(null);
  const opened = from === undefined ? undefined : JSON.stringify(from);
  useEffect(() => () => historyRequest.current?.abort(), [key, opened]);
  useEffect(() => {
    setOpeningFailed(null);
    setNewerFailed(false);
    generation.current++;
    reading.current = { older: false, newer: false };
    setLoadingOlder(false);
    setOlderFailed(false);
    if (from === undefined) return;
    // Keep the current window when stepping to a link it already contains.
    // Re-fetching around a mounted entry would discard the preceding rows
    // *after* the reader positioned the target, shifting it out of view.
    if (from && loaded?.key === key && entries.some((e) => e.entry.id === from.around || e.seq === from.at)) {
      setLoaded({ key, opening: opened });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    // A preview is a display hint only. Never merge it into the record,
    // advance a cursor, or use it to mark any entries read.
    setPreview(undefined);
    if (networkPeer)
      void api.entriesPreview(key, from ?? {}, signal).then(
        (value) => {
          if (!signal.aborted) setPreview(value);
        },
        () => {},
      );
    void api
      .entriesWindow(key, from ?? {}, openingCount, signal)
      .then(
        (list) => {
          if (signal.aborted) return;
          // Unknown entry IDs fall back to a successful tail page on this host.
          // Don't present (or mark seen) unrelated words as the link target.
          if (from?.around && !list.some((row) => row.entry.id === from.around)) {
            setOpeningFailed("missing");
            return;
          }
          setLoaded({ key, opening: opened });
          setEntries(list);
          whole.current = from !== null;
        },
        () => {
          if (!signal.aborted) setOpeningFailed("unavailable");
        },
      )
      .finally(() => {
        if (!signal.aborted) setPreview(undefined);
        controller.abort();
      });
    return () => controller.abort();
  }, [key, opened, attempt]);
  const merge = (list: StoredEntry[]) =>
    setEntries((was) => {
      // Window pages are sorted and normally disjoint. Only a racing live
      // append can require deduplication at the trailing boundary.
      if (list.length && list.at(-1)!.seq < (was[0]?.seq ?? Infinity)) return [...list, ...was];
      if (list.length && list[0]!.seq > (was.at(-1)?.seq ?? -1)) return [...was, ...list];
      return [...new Map([...was, ...list].map((e) => [e.seq, e])).values()].sort((a, b) => a.seq - b.seq);
    });
  // An older page must not block recovery of a missed live entry at the opposite edge.
  const read = (at: PageCursor, hold?: () => boolean) => {
    const edge = at.before === undefined ? "newer" : "older";
    if (reading.current[edge]) return;
    reading.current[edge] = true;
    const controller = new AbortController();
    if (edge === "older") {
      historyRequest.current = controller;
      setOlderFailed(false);
      setLoadingOlder(true);
    } else setNewerFailed(false);
    const current = generation.current;
    const finish = () => {
      if (current !== generation.current) return;
      reading.current[edge] = false;
      if (edge === "older") setLoadingOlder(false);
    };
    const failed = () => {
      if (current !== generation.current || controller.signal.aborted) return;
      if (edge === "older") setOlderFailed(true);
      else setNewerFailed(true);
      finish();
    };
    api.entriesWindow(key, at, edge === "older" && !networkPeer ? 100 : api.PAGE, controller.signal).then((list) => {
      if (current !== generation.current || controller.signal.aborted) return;
      if (pageStalled(at, list, last)) return failed();
      const publish = () => {
        if (current !== generation.current || controller.signal.aborted) return;
        if (hold?.()) {
          window.setTimeout(publish, 150);
          return;
        }
        finish();
        if (at.after !== undefined) whole.current = list.length === api.PAGE;
        if (list.length || at.after !== undefined) merge(list);
      };
      publish();
    }, failed);
  };
  const end = entries.at(-1)?.seq;
  const windowReady = loaded?.key === key && loaded.opening === opened;
  const newer = newerCursor(end, last, whole.current, windowReady);
  const older = (entries[0]?.seq ?? 0) > 0;
  // The human's own message past the window's end opens the window at the end.
  const ends = useRef(end);
  ends.current = end;
  useEffect(
    () =>
      api.onHostEvent((event) => {
        if (!liveRecord || event.type !== "entry" || event.trajectory !== name) return;
        if (myMessage(event.entry) && event.entry.seq > (ends.current ?? -1) + 1) {
          const current = generation.current;
          return void api.entriesWindow(key, {}, openingCount).then(
            (list) => {
              if (current !== generation.current) return;
              generation.current++;
              reading.current = { older: false, newer: false };
              historyRequest.current?.abort();
              setOlderFailed(false);
              setLoadingOlder(false);
              whole.current = false;
              setEntries(list);
            },
            () => {},
          );
        }
        setEntries((was) => (event.entry.seq === (was.at(-1)?.seq ?? -1) + 1 ? [...was, event.entry] : was));
      }),
    [name, liveRecord, key],
  );
  // An entry whose event was missed is read once the state's last seq passes the window's end, if the end was in it.
  const known = useRef(last);
  useEffect(() => {
    if (
      windowReady &&
      last !== null &&
      newer !== undefined &&
      (!whole.current || (known.current !== null && newer >= known.current))
    )
      read({ after: newer });
    known.current = last;
  }, [last, newer, windowReady]);
  return {
    entries,
    openingFailed,
    retryOpening: () => setAttempt((n) => n + 1),
    newerFailed,
    windowReady,
    preview,
    loadingOlder,
    olderFailed,
    older: older ? (hold?: () => boolean) => read({ before: entries[0]!.seq }, hold) : null,
    newer: newer !== undefined ? () => read({ after: newer }) : null,
  };
}

export type Retired = { id: string; retired_at: string };

function recordOpening(
  name: string,
  highlight: string | null,
  since: number | null | undefined,
  info: TrajectoryInfo | undefined,
) {
  if (highlight) return { around: highlight };
  if (since === undefined) return undefined;
  const saved = savedPlace(name);
  if (saved && !saved.follow && saved.seq >= 0 && (info?.last_seq == null || saved.seq <= info.last_seq))
    return { at: saved.seq };
  return null;
}
function firstUnread(items: Item[], since: number | null | undefined) {
  return since == null
    ? null
    : (items.find((item) => !myMessage(item.entries[0]) && item.entries.at(-1)!.seq > since) ?? null);
}
function useAttempts(
  name: string,
  agent: string,
  info: TrajectoryInfo | undefined,
  revision: number,
  scope: api.InferenceScope | null,
) {
  const [inferences, setInferences] = useState<Inference[]>([]);
  // Live appends can produce a new object for the same window. Keep its settled cursor.
  const scopeKey = JSON.stringify(scope);
  const attemptUpdate = useRef<() => void>(() => {});
  useEffect(() => setInferences([]), [agent]);
  useEffect(() => {
    if (scope === null) return;
    const attempts = recordTail(
      (after) => api.inferences(agent, after, scope),
      (i) => i.stop_reason === null,
      setInferences,
    );
    attemptUpdate.current = attempts.refresh;
    return attempts.close;
  }, [agent, scopeKey]);
  useEffect(() => {
    if (scope !== null && name) attemptUpdate.current();
  }, [scopeKey, name, agent, info?.last_seq, info?.inference?.id, info?.inference?.stop_reason, info?.state, revision]);
  return inferences;
}
function useRecordActivity(
  name: string,
  key: string,
  info: TrajectoryInfo | undefined,
  revision: number,
  scope: api.InferenceScope | null,
) {
  const [calls, setCalls] = useState<ScriptCall[]>([]);
  const [records, setRecords] = useState<CommandRecord[]>([]);
  const update = useRef<() => void>(() => {});
  const agent = info?.id ?? key;
  const inferences = useAttempts(name, agent, info, revision, scope);
  useEffect(() => {
    setCalls([]);
    setRecords([]);
    const scripts = recordTail(
      (after) => api.scriptCalls(agent, after),
      (c) => c.is_error === null,
      setCalls,
    );
    const commands = commandActivity((after, pending) => api.commandTail(agent, after, pending), setRecords);
    update.current = () => {
      void commands.refresh();
      void scripts.refresh();
    };
    return () => {
      commands.close();
      scripts.close();
    };
  }, [agent]);
  useEffect(() => {
    if (!name) return;
    update.current();
  }, [name, agent, info?.last_seq, info?.inference?.id, info?.inference?.stop_reason, info?.state, revision]);
  return { inferences, calls, records };
}

export function useRecordData(
  name: string,
  key: string,
  highlight: string | null,
  retired: Retired | undefined,
  info: TrajectoryInfo | undefined,
) {
  const { seen } = useSeen();
  const [since, setSince] = useState<number | null | undefined>(retired ? null : undefined);
  // Open at a linked entry or a saved reading position, otherwise at the latest entries.
  const [latest, jumpToLatest] = useState(0);
  const opening = useMemo(
    () => recordOpening(key, highlight, since, info),
    [highlight, since === undefined, !retired, latest],
  );
  const windowKey = networkPeer && info ? info.id : key;
  const {
    entries,
    older,
    loadingOlder,
    olderFailed,
    newer,
    preview,
    windowReady,
    openingFailed,
    retryOpening,
    newerFailed,
  } = useRecordWindow(windowKey, name, opening, retired ? null : (info?.last_seq ?? null), !retired);
  const [stackEdits, setStackEdits] = useState<StackEdit[]>([]);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);
  const atEnd = !newer;
  const scope = useMemo(() => inferenceScope(entries, stackEdits, atEnd), [entries, stackEdits, atEnd]);
  const { inferences, calls, records } = useRecordActivity(name, key, info, revision, scope);
  useEffect(() => {
    let current = true;
    if (name)
      api.stackEdits(key).then(
        (next) => current && setStackEdits(next),
        () => {},
      );
    return () => void (current = false);
  }, [key, entries.at(-1)?.stack_version_id, revision]);
  // Where "new since you last looked" begins is fixed when the record opens, so the line stays while it is read.
  useEffect(() => {
    if (info && since === undefined) setSince(info.id in seen ? (seen[info.id] ?? null) : null);
  }, [info, since, seen]);
  return {
    entries,
    older,
    loadingOlder,
    olderFailed,
    newer,
    windowReady,
    openingFailed,
    retryOpening,
    newerFailed,
    jumpToLatest: () => (opening === null && newerFailed ? retryOpening() : jumpToLatest((n) => n + 1)),
    preview: preview?.id === windowKey ? preview : undefined,
    since,
    inferences,
    calls,
    records,
    stackEdits,
    refresh,
  };
}
export function useRecordFolds(
  name: string,
  items: Item[],
  entries: StoredEntry[],
  turns: Turn[],
  itemOf: Map<string, Item>,
  since: number | null | undefined,
  highlight: string | null,
  info: TrajectoryInfo | undefined,
  partial: AgentSessionEvent | null,
  atEnd: boolean,
) {
  // A deep link opens only its own path. Back restores manual disclosures.
  const [manual, setManual] = useState<Record<string, boolean>>(() => stored(FOLDS, folded)[name] ?? {});
  const [linked, setLinked] = useState(manual);
  const [detour, setDetour] = useState(Boolean(highlight));
  if (detour !== Boolean(highlight)) {
    setDetour(Boolean(highlight));
    setLinked(manual);
  }
  const [folds, setFolds] = highlight ? ([linked, setLinked] as const) : ([manual, setManual] as const);
  useEffect(() => store(FOLDS, folded, name, manual), [manual]);

  const newFrom = useMemo(() => firstUnread(items, since), [items, since]);
  const newCount = useMemo(
    () => (newFrom ? entries.filter((e) => e.seq > since! && !myMessage(e)).length : 0),
    [entries, newFrom, since],
  );
  const highlightItem = highlight ? itemOf.get(highlight) : undefined;
  const working = atEnd && (info?.state === "running" || Boolean(partial));
  const lastTurn = turns.at(-1);
  const isOpen = (key: string, base: boolean) => folds[key] ?? base;
  const fold = (key: string, open: boolean) => setFolds((all) => ({ ...all, [key]: open }));

  return {
    newFrom,
    newCount,
    highlightItem,
    working,
    lastTurn,
    isOpen,
    fold,
    folds,
    setFolds,
  };
}
export function useRecordContext(
  name: string,
  state: HostState | undefined,
  info: TrajectoryInfo | undefined,
  panel: string | null,
  partial: AgentSessionEvent | null,
  inferences: Inference[],
  entries: StoredEntry[],
  stackEdits: StackEdit[],
) {
  const forks = useMemo(() => state?.trajectories.filter((t) => t.parent === name) ?? [], [state?.trajectories, name]);
  const openStack = panel?.startsWith("stack:") ? Number(panel.slice(6)) : null;
  const streaming = streamingText(partial);
  const people = useMarkRoster(state);
  // An inherited entry belongs to the agent it was recorded in: up the fork chain while its seq is at or before the fork point.
  const ownerAt = (seq: number) => {
    let t = info;
    while (t?.parent && t.parent_seq !== null && seq <= t.parent_seq) t = indexOf(state!).byName.get(t.parent);
    return t?.name ?? name;
  };
  // Each stack edit of this agent, at the first entry recorded under the edited stack, with the inferences around it.
  const edits = useMemo(() => {
    const map = new Map<number, Edit>();
    if (!stackEdits.length) return map;
    const byId = new Map(inferences.map((i) => [i.id, i]));
    const firstByVersion = new Map<number, StoredEntry>();
    for (const entry of entries) {
      if (!firstByVersion.has(entry.stack_version_id)) firstByVersion.set(entry.stack_version_id, entry);
    }
    for (const version of stackEdits) {
      const first = firstByVersion.get(version.id);
      if (first)
        map.set(first.seq, { version, before: byId.get(version.before ?? -1), after: byId.get(version.after ?? -1) });
    }
    return map;
  }, [stackEdits, inferences, entries]);
  return { forks, openStack, streaming, people, ownerAt, edits };
}
function requesterHasDecisions(state: HostState | undefined, requesterId: string | undefined) {
  return !state?.decisionCounts || !requesterId || Boolean(state.decisionCounts[requesterId]);
}

// Only read the decision headers whose origin belongs to the loaded transcript window. A revision
// refreshes current disposition without eagerly fetching historical bodies. Preserve the existing
// rows while the range grows or a refresh is in flight, but never across different requester IDs.
export function useDecisionAnchors(
  fallback: string,
  requesterId: string | undefined,
  entries: StoredEntry[],
  state: HostState | undefined,
) {
  const key = requesterId ?? fallback;
  const revision = state?.decisionRevision;
  const hasDecisions = requesterHasDecisions(state, requesterId);
  const first = entries[0]?.seq ?? -1;
  const from = first <= 0 ? -1 : first;
  const through = entries.at(-1)?.seq ?? -1;
  const [read, setRead] = useState<{ key: string; rows: DecisionAnchor[] }>();
  useEffect(() => {
    if (!hasDecisions) return;
    const controller = new AbortController();
    void api.decisionAnchors(key, from, through, controller.signal).then(
      (rows) => {
        if (!controller.signal.aborted)
          setRead((previous) => {
            if (previous?.key !== key) return { key, rows };
            const merged = keep(previous.rows, rows);
            return merged === previous.rows ? previous : { key, rows: merged };
          });
      },
      () => {},
    );
    return () => controller.abort();
  }, [key, from, through, revision, hasDecisions]);
  return useMemo(
    () => (hasDecisions && read?.key === key ? read.rows.filter((r) => r.seq >= from && r.seq <= through) : []),
    [read, key, from, through, hasDecisions],
  );
}

export function useRecordIndex(
  entries: StoredEntry[],
  inferences: Inference[],
  records: CommandRecord[],
  anchors: DecisionAnchor[],
) {
  const itemCache = useRef(new Map<number, Item>());
  const setupCount = entries.findIndex(({ entry }) => !setupEntry(entry));
  const setup = entries.slice(0, setupCount < 0 ? entries.length : setupCount);
  const items = useMemo(() => {
    const cache = itemCache.current;
    // Deep links can swap the entire window. Keep no references to the old
    // outputs outside the new one.
    itemCache.current = new Map();
    const bySeq = new Map<number, DecisionAnchor[]>();
    for (const anchor of anchors) bySeq.set(anchor.seq, [...(bySeq.get(anchor.seq) ?? []), anchor]);
    return itemsOf(entries.slice(setup.length)).map((item) => {
      const decisions = item.entries.flatMap((e) => bySeq.get(e.seq) ?? []);
      if (decisions.length) item.decisions = decisions;
      const known = cache.get(item.entries[0].seq);
      if (
        known &&
        known.entries.length === item.entries.length &&
        known.entries.every((e, i) => e === item.entries[i]) &&
        (known.decisions?.length ?? 0) === decisions.length &&
        decisions.every((d, i) => d === known.decisions?.[i])
      ) {
        itemCache.current.set(item.entries[0].seq, known);
        return known;
      }
      itemCache.current.set(item.entries[0].seq, item);
      return item;
    });
  }, [entries, setup.length, anchors]);
  const turns = useMemo(() => turnsOf(items), [items]);
  const commands = useMemo(() => commandIndex(records), [records]);
  const byLeaf = useMemo(() => {
    const map = new Map<string, Inference[]>();
    for (const inference of inferences)
      if (inference.leaf_entry_id)
        map.set(inference.leaf_entry_id, [...(map.get(inference.leaf_entry_id) ?? []), inference]);
    return map;
  }, [inferences]);
  const seqOf = useMemo(() => new Map(entries.map((e) => [e.entry.id, e.seq])), [entries]);
  const itemOf = useMemo(
    () => new Map(items.flatMap((item) => item.entries.map((e) => [e.entry.id, item] as const))),
    [items],
  );
  // The first inference whose stack holds an item, by the item's last seq.
  const sawAt = useMemo(() => {
    const leaves = inferences
      .map((inference) => ({
        inference,
        seq: inference.leaf_entry_id ? (seqOf.get(inference.leaf_entry_id) ?? -1) : -1,
      }))
      .filter((x) => x.seq >= 0)
      .sort((a, b) => a.seq - b.seq);
    return (seq: number) => {
      let [lo, hi] = [0, leaves.length];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (leaves[mid]!.seq >= seq) hi = mid;
        else lo = mid + 1;
      }
      return leaves[lo]?.inference;
    };
  }, [inferences, seqOf]);
  // The response after each entry, for the readings drawn there: the next assistant entry.
  const responses = useMemo(() => {
    const map = new Map<number, StoredEntry>();
    let next: StoredEntry | undefined;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (next) map.set(entries[i]!.seq, next);
      if (entries[i]!.entry.type === "message" && (entries[i]!.entry as any).message.role === "assistant")
        next = entries[i]!;
    }
    return map;
  }, [entries]);
  // The inferences each response answers, by the response's entry: the assistant entry right after what it saw.
  const byResponse = useMemo(() => {
    const map = new Map<string, Inference[]>();
    for (const inference of inferences) {
      const leaf = inference.leaf_entry_id ? seqOf.get(inference.leaf_entry_id) : undefined;
      const response = leaf === undefined ? undefined : responses.get(leaf);
      if (response?.seq === leaf! + 1) map.set(response.entry.id, [...(map.get(response.entry.id) ?? []), inference]);
    }
    return map;
  }, [inferences, seqOf, responses]);
  const answered = useMemo(
    () => new Set([...byResponse.values()].flat().map((inference) => inference.id)),
    [byResponse],
  );
  return { setup, items, turns, commands, byCall: commands.latest, byLeaf, itemOf, sawAt, byResponse, answered };
}
