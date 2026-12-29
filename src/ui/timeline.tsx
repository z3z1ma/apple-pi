// The optional score: under the top bar, a thin lane per agent that worked in the span, initially by recent activity, and one
// for the human. A lane is drawn only where its agent worked. Time is worked time: an idle stretch that would take more
// room than its break mark, the one from the last work to now included, is drawn as that mark, with its length.
// /timeline is its full view, the same lanes at full size, where messages, labels and the playhead are drawn as well;
// there the human can turn the breaks off to see wall-clock time.
import {
  useContext,
  useEffect,
  useMemo,
  useId,
  memo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useWindow } from "./windowing.ts";
import { namedViewer } from "./identity.ts";
import * as api from "./api.ts";
import { clock, type HostState, type Inference, type Score as Read, type StackEdit, type StoredEntry } from "./api.ts";
import { age, contextOf, Live, tokens, useMarkRoster } from "./facts.ts";
import { KEYS, KeyHint } from "./keys.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { When } from "./shell.tsx";
import { ForkSharing } from "./network-sharing.tsx";
import { useLaunchCatalog } from "./model-catalog.ts";
import { ModelFields } from "./trajectory.tsx";
import { go, paths, setParam } from "./route.ts";
import { actionTitle } from "./action-title.ts";
import { assistantOf, callsOf, entryLine } from "./record-facts.ts";
import { Workspace } from "./views/host.tsx";
import {
  HistoryRail,
  activityType,
  matchesActivity,
  showActivity,
  signal,
  eventLabel,
  commandTitle,
  CommitTime,
  commitIn,
  Interval,
  TimeEvents,
  TimeJumps,
  timeRoute,
  selectInterval,
  showEvent,
  type TimeEvent,
} from "./time-inspector.tsx";
import { useHandoffs, Handoffs, PairReadout, touches, type Handoff } from "./time-handoffs.tsx";
import "./timeline.css";

type Entry = Read["entries"][number];
type Ref = { lane: string; entry: Entry };
type Span = {
  lane: string;
  from: number;
  to: number;
  kind: "work" | "command" | "background" | "private";
  words: string;
};
type Tick = {
  lane: string | null;
  at: number;
  kind: "wait" | "fail" | "fork" | "edit" | "said" | "host" | "reply";
  record?: Pick<Entry, "lane" | "id"> | undefined;
  open?: boolean | undefined;
  until?: number | undefined;
  from?: string | undefined;
  ref?: Ref | undefined;
  label: string;
  fact: string;
};
type Edge = { kind: "fork" | "start"; from: string; to: string; at: number; end: number };
type Hit = { lane: string; at: number; ref?: Ref | undefined; tick?: Tick; fact: string };
type Gap = { from: number; to: number };

const HUMAN = "human";
const humanLane = () => (namedViewer() ? "people" : "you");
const ON_SCORE = new Set<Tick["kind"]>(["wait", "fail", "fork", "said"]);
const CHAR = 6.7;
const HOUR = 3600_000;
const WINDOWS = [
  { key: "1h", label: "Last hour", duration: HOUR },
  { key: "6h", label: "Last 6 hours", duration: 6 * HOUR },
  { key: "24h", label: "Last 24 hours", duration: 24 * HOUR },
  { key: "7d", label: "Last 7 days", duration: 7 * 24 * HOUR },
  { key: "30d", label: "Last 30 days", duration: 30 * 24 * HOUR },
];
const DEFAULT_WINDOW = WINDOWS[2]!;
const timeWindow = (value: string | null) => WINDOWS.find((w) => w.key === value) ?? DEFAULT_WINDOW;
const iso = (t: number) => new Date(t).toISOString();
const STEPS = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200,
  10800, 21600, 43200, 86400,
].map((s) => s * 1000);
const local = (t: number) => new Date(t).getTimezoneOffset() * 60000;
const round = (t: number, step: number) => Math.ceil((t - local(t)) / step) * step + local(t);
// The first entry at or after t in a list ordered by time.
function firstFrom(list: Entry[], t: number) {
  let [lo, hi] = [0, list.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.at < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
const minutes = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", hour12: false });
const seconds = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const hm = (t: number, precise = false) => (precise ? seconds : minutes).format(t);
// A span or wait still open reaches the host as null and is drawn to the present edge.
const open = (t: number | null | undefined) => t ?? Infinity;

function addReplies(ticks: Tick[], read: Read, state: HostState, own: Map<string, Entry[]>) {
  // The roster supplies one real, addressable reply per agent. Keep its ID even
  // if the sampled score omitted this entry; never substitute a nearby message.
  for (const agent of state.trajectories) {
    const { name: lane, last_text, last_text_at, last_text_id: id } = agent;
    const entries = own.get(lane);
    if (!last_text || !last_text_at || !id || !entries) continue;
    const at = Date.parse(last_text_at);
    if (!(at >= read.from && at <= read.to)) continue;
    const entry = entries.find((e) => e.id === id);
    const label = last_text
      .replace(/`([^`\n]+)`/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    ticks.push({
      lane,
      at,
      kind: "reply",
      record: { lane, id },
      ref: entry && { lane, entry },
      label,
      fact: `${lane} · ${hm(at, true)} · ${label}`,
    });
  }
}

function creationOrder(read: Read, holders: Map<string, string[]>) {
  // Creation order, each agent under the one that forked or started it, as the rail lists them.
  const ids = new Set(read.agents.map((t) => t.id));
  const kids = new Map<string | null, Read["agents"]>();
  for (const t of read.agents) {
    const up = t.parent_id ?? t.started_by;
    const key = up && ids.has(up) ? up : null;
    const children = kids.get(key);
    if (children) children.push(t);
    else kids.set(key, [t]);
  }
  const lanes: { key: string; t?: Read["agents"][number]; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) =>
    kids.get(parent)?.forEach((t) => {
      if (holders.get(t.name)?.at(-1) === t.id) lanes.push({ key: t.name, t, depth });
      walk(t.id, depth + 1);
    });
  walk(null, 0);
  return lanes;
}

function rankLanes(lanes: ReturnType<typeof creationOrder>, read: Read, ticks: Tick[], spans: Span[]) {
  // Use relevance for the initial view and within each batch of new arrivals.
  const lastSeen = new Map<string, number>();
  const running = new Set<string>();
  function seen(lane: string, at: number) {
    lastSeen.set(lane, Math.max(lastSeen.get(lane) ?? 0, at));
  }
  for (const e of read.entries) seen(e.lane, e.at);
  for (const t of ticks) {
    const key = t.ref?.lane ?? t.lane;
    if (key) seen(key, t.at);
  }
  for (const s of spans) {
    if (s.to === Infinity && s.kind !== "background") running.add(s.lane);
    seen(s.lane, Number.isFinite(s.to) ? Math.min(read.to, s.to) : s.from);
  }
  lanes.sort(
    (a, b) =>
      Number(running.has(b.key)) - Number(running.has(a.key)) ||
      (lastSeen.get(b.key) ?? 0) - (lastSeen.get(a.key) ?? 0),
  );
  lanes.push({ key: HUMAN, depth: 0 });
  return { running, lastSeen };
}

function idleGaps(read: Read, ticks: Tick[], spans: Span[]) {
  // Idle: no work or command running and no recorded fact. The last gap reaches the present.
  const busy: [number, number][] = [
    ...spans.filter((s) => s.kind === "work" || s.kind === "command").map((s): [number, number] => [s.from, s.to]),
    ...[...read.entries, ...ticks].map((e): [number, number] => [e.at, e.at]),
  ].sort((a, b) => a[0] - b[0]);
  const gaps: Gap[] = [];
  let reach = read.from;
  for (const [from, to] of busy) {
    if (from > reach) gaps.push({ from: reach, to: from });
    reach = Math.max(reach, to);
  }
  gaps.push({ from: reach, to: Infinity });
  return gaps;
}

// What the score draws, keyed by lane: a trajectory's name, or HUMAN. The host sends the span already reduced to the
// strip's width, and again whenever what runs or waits changes.
function model(read: Read, state: HostState, mail: ReturnType<typeof useHandoffs>) {
  // The score is keyed by *name*, not by trajectory. A retired name can
  // have multiple holders, all with the same spans on this wire format.
  const holders = new Map<string, string[]>();
  for (const agent of read.agents) {
    const list = holders.get(agent.name) ?? [];
    list.push(agent.id);
    holders.set(agent.name, list);
  }
  const own = new Map<string, Entry[]>(read.agents.map((t) => [t.name, []]));
  for (const e of read.entries) own.get(e.lane)?.push(e);
  const spans: Span[] = read.runs.map((r) => ({
    lane: r.lane,
    kind: r.kind,
    from: r.from,
    to: open(r.to),
    words: r.count > 1 ? `${r.words} · ${r.count} runs` : r.words,
  }));
  const ticks: Tick[] = read.marks.map((m) => ({
    lane: m.lane,
    kind: m.kind as Tick["kind"],
    at: m.at,
    open: m.open,
    until: m.until === undefined ? undefined : open(m.until),
    from: m.from,
    ref: m.entry && { lane: m.entry.lane, entry: m.entry },
    label: m.label,
    fact: m.count > 1 ? `${m.fact} · ${m.count - 1} more here` : m.fact,
  }));
  addReplies(ticks, read, state, own);
  ticks.sort((a, b) => a.at - b.at);
  const edges: Edge[] = read.edges.map((e) => ({ ...e, end: e.at }));
  const lanes = creationOrder(read, holders);
  const { running, lastSeen } = rankLanes(lanes, read, ticks, spans);
  const gaps = idleGaps(read, ticks, spans);
  const byChild = new Map(edges.map((e) => [e.to, e]));
  return {
    lanes,
    holders,
    started: new Map(read.agents.map((t) => [t.id, t.created_at])),
    running,
    handoffs: mail.items,
    handoffSince: mail.since,
    handoffStatus: mail.status,
    lastSeen,
    spans,
    ticks,
    edges,
    byChild,
    own,
    entries: read.entries,
    last: read.last,
    working: read.working,
    gaps,
  };
}

// What runs and what waits: the score is read again when any of it starts or ends, or an agent is added.
const moves = (state: HostState) =>
  [
    state.trajectories.length,
    ...state.trajectories.filter((t) => t.detached).map((t) => t.id),
    ...state.trajectories.flatMap((t) => (t.inference?.stop_reason === null ? [t.inference.id] : [])),
    "c",
    ...state.commands.map((c) => c.id),
    "e",
    ...(state.elicitations ?? []).map((e) => e.id),
  ].join();

// What the record prints for an entry, as one line of host facts.
const entryFact = ({ lane, entry: e }: Ref) => `${lane} #${e.seq} · ${clock(iso(e.at))}`;

// The x of a time on an axis of worked time over [from, to] in a given width. The longest idle stretch becomes a break
// of the given width while drawing it to scale would take more room than that; then the next longest, and so on. Each
// stretch of work between them ends with room for the least width work is drawn with.
// The pieces are monotone in both time and pixels. At a shared boundary the
// caller chooses which piece owns it (a break starts after the work endpoint).
function lastMatching<T>(list: T[], predicate: (item: T) => boolean): T | undefined {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (predicate(list[mid]!)) lo = mid + 1;
    else hi = mid;
  }
  return list[lo - 1];
}
function scale(from: number, to: number, gaps: Gap[], width: number, room: (label: string) => number, least: number) {
  const inside = gaps
    .map((g) => ({ from: Math.max(g.from, from), to: Math.min(g.to, to) }))
    .filter((g) => g.to > g.from)
    .sort((a, b) => b.to - b.from - (a.to - a.from));
  const breaks: (Gap & { label: string; w: number; x: number })[] = [];
  let [live, rest] = [to - from, width];
  for (const g of inside) {
    const label = `idle ${age(iso(g.from), g.to)}`;
    const w = room(label);
    if (
      g.to - g.from >= live ||
      (g.to - g.from) * (rest / live) <= w ||
      rest - w <= least * (breaks.length + 2) ||
      label === "idle 0s"
    )
      break;
    breaks.push({ ...g, label, w, x: 0 });
    live -= g.to - g.from;
    rest -= w;
  }
  breaks.sort((a, b) => a.from - b.from);
  const bounds = [from, ...breaks.flatMap((b) => [b.from, b.to]), to];
  const stretches = breaks.length
    ? bounds.flatMap((t, i) =>
        i % 2
          ? []
          : [{ from: t, to: bounds[i + 1]!, pad: bounds[i + 1]! > t || (i > 0 && i < bounds.length - 2) ? least : 0 }],
      )
    : [{ from, to, pad: 0 }];
  const k = (rest - stretches.reduce((sum, s) => sum + s.pad, 0)) / live;
  const pieces: (Gap & { x: number; w: number; idle: boolean })[] = [];
  let px = 0;
  stretches.forEach((s, i) => {
    pieces.push({ from: s.from, to: s.to, x: px, w: (s.to - s.from) * k + s.pad, idle: false });
    px += pieces.at(-1)!.w;
    const b = breaks[i];
    if (b) {
      b.x = px;
      pieces.push({ from: b.from, to: b.to, x: px, w: b.w, idle: true });
      px += b.w;
    }
  });
  const x = (t: number) => {
    const p = lastMatching(pieces, (p) => p.from < t || (p.from === t && !p.idle)) ?? pieces[0]!;
    return p.idle ? p.x + ((t - p.from) / (p.to - p.from)) * p.w : p.x + (t - p.from) * k;
  };
  const time = (q: number) => {
    const p = lastMatching(pieces, (p) => p.x <= q) ?? pieces[0]!;
    return p.idle ? p.from + ((q - p.x) / p.w) * (p.to - p.from) : Math.min(p.to, p.from + (q - p.x) / k);
  };
  return { x, time, breaks, k };
}

const validRange = (a: number, b: number) =>
  Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && b <= 8640000000000000 && a < b;
const parseRange = (value: string | null) => {
  const [a, b] = (value ?? "").split("-").map(Number);
  return a !== undefined && b !== undefined && validRange(a, b) ? { from: a, to: b } : null;
};
const rangeOf = (a: number, b: number) => `${Math.round(Math.min(a, b))}-${Math.round(Math.max(a, b))}`;
// A wheel moves the range in place: no history entry per step.
function replaceRange(value: string) {
  if (parseRange(value)) timeRoute({ range: value, selection: null }, true);
}

type Props = {
  state: HostState;
  full?: boolean;
  names?: string[] | undefined;
  focus?: string | null | undefined;
  entry?: string | null | undefined;
  here?: boolean | undefined;
  onPick?: (ref: Ref, at: number) => void;
  moment?: number | undefined;
  selection?: Range | null;
  windowKey?: string | undefined;
  children?: (event?: TimeEvent, holders?: string[]) => React.ReactNode;
};

type Size = { w: number; h: number; s1: number; s2: number; s3: number; s4: number; s6: number };
type Range = NonNullable<ReturnType<typeof parseRange>>;
type Model = ReturnType<typeof model>;

function scoreGutter(size: Size, full: boolean) {
  return full ? Math.min(size.s6 * 5.5, Math.floor(size.w * 0.33)) : 0;
}
function strongLane(full: boolean, focus: Props["focus"], key: string) {
  return full || !focus || key === focus || key === HUMAN;
}
function scoreNow(now: number, data: Read | null, live: boolean, error: boolean) {
  return (error || !live) && data ? Math.min(data.to, now) : now;
}
function useScoreRead(state: HostState, full: boolean, range: Range | null, duration: number, size: Size) {
  const width = Math.max(1, size.w - scoreGutter(size, full));
  const [read, setRead] = useState<{ data: Read; key: string } | null>(null);
  const [failed, fail] = useState<{ key: string; retrying: boolean }>();
  const key = range ? rangeOf(range.from, range.to) : String(duration);
  const moved = useMemo(() => moves(state), [state.trajectories, state.commands, state.elicitations]);
  const live = useContext(Live);
  const [now, setNow] = useState(Date.now());
  const from = range?.from,
    to = range?.to;
  // Movement queues one trailing refresh, but must not invalidate an in-flight
  // result: continuous activity could otherwise starve the strip of updates.
  const flight = useRef<{ busy: boolean; pending?: () => void }>({ busy: false });
  const request = useRef<((immediate?: boolean) => void) | null>(null);
  useEffect(() => {
    if (!live || !size.w) return;
    const slot = flight.current;
    let current = true;
    let nextRead = 0;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      slot.busy = true;
      // A busy workspace can change several times a second. The day strip
      // should not request another full day of history on every such change.
      if (!full) nextRead = performance.now() + 5000;
      const span = from !== undefined && to !== undefined ? { from, to } : { from: Date.now() - duration };
      try {
        const next = await api.score(span, width, size.s2);
        if (current) {
          fail(undefined);
          setRead({ data: next, key });
          setNow(Date.now());
        }
      } catch {
        if (current) fail({ key, retrying: false });
      } finally {
        slot.busy = false;
        const pending = slot.pending;
        delete slot.pending;
        if (pending) pending();
        else if (current && from === undefined) timer = setTimeout(schedule, 30_000);
      }
    };
    function schedule(immediate = false) {
      clearTimeout(timer);
      if (immediate) nextRead = 0;
      const delay = nextRead - performance.now();
      if (slot.busy) slot.pending = schedule;
      else if (delay > 0) timer = setTimeout(schedule, delay);
      else void refresh();
    }
    request.current = schedule;
    return () => {
      current = false;
      request.current = null;
      delete slot.pending;
      clearTimeout(timer);
    };
  }, [from, to, duration, width, size.w, size.s2, live, full]);
  useEffect(() => request.current?.(), [from, to, duration, width, size.w, size.s2, live, full, moved]);
  // Never project an old window into a newly requested time range, even while loading.
  const data = read?.key === key ? read.data : null;
  const error = failed?.key === key;
  return {
    key,
    live,
    data,
    error,
    now: scoreNow(now, data, live, error),
    setNow,
    retrying: live && error && failed.retrying,
    retry: () => {
      if (!request.current || !error || failed.retrying) return;
      fail({ key, retrying: true });
      request.current(true);
    },
  };
}

// Preserve the rows a reader is following across live refreshes. Keep only
// names, not stale agent data, and start fresh for a different time window.
function orderedLanes(lanes: Model["lanes"], order: string[]) {
  const remaining = new Map(lanes.map((lane) => [lane.key, lane]));
  const result: Model["lanes"] = [];
  for (const key of order) {
    const lane = remaining.get(key);
    if (lane) result.push(lane);
    remaining.delete(key);
  }
  // The human lane is always last in the ranked input and never in order.
  return result.concat([...remaining.values()]);
}

function useStableLanes(m: Model | null, key: string) {
  const [previous, remember] = useState<{ key: string; order: string[] }>();
  const order = previous?.key === key ? previous.order : undefined;
  const stable = useMemo(() => {
    if (!m) return null;
    const lanes = order ? orderedLanes(m.lanes, order) : m.lanes;
    const changed = !order || order.length !== lanes.length - 1 || order.some((name, i) => name !== lanes[i]!.key);
    return { model: { ...m, lanes }, changed };
  }, [m, order]);
  if (stable?.changed) remember({ key, order: stable.model.lanes.slice(0, -1).map((lane) => lane.key) });
  return stable?.model ?? null;
}

function useScoreData(state: HostState, full: boolean, range: Range | null, duration: number) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, s1: 4, s2: 8, s3: 12, s4: 16, s6: 32 });
  const { key, live, data, error, now, setNow, retrying, retry } = useScoreRead(state, full, range, duration, size);
  const replyKey = useMemo(() => state.trajectories.map((t) => t.last_text_id).join(","), [state.trajectories]);
  const handoffs = useHandoffs(state, full ? (range ? range.to - range.from : duration) : 0, range?.to, data?.agents);
  const ranked = useMemo(() => data && model(data, state, handoffs), [data, replyKey, handoffs]);
  const m = useStableLanes(ranked, key);
  // The present edge moves while something works, and only as often as it moves a pixel.
  const every = useRef(1000);
  const working = Boolean(m?.working && !error);
  useEffect(() => {
    if (!live || !working) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, every.current);
    };
    tick();
    return () => clearTimeout(timer);
  }, [live, working]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const css = getComputedStyle(element);
      const token = (name: string) => parseFloat(css.getPropertyValue(name));
      setSize({
        w: element.clientWidth,
        h: element.clientHeight,
        s1: token("--s1"),
        s2: token("--s2"),
        s3: token("--s3"),
        s4: token("--s4"),
        s6: token("--s6"),
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return {
    box,
    size,
    m,
    now,
    live,
    every,
    ready: !!data && !error,
    error,
    retrying,
    retry,
  };
}

function filterLanes(m: Model, names?: string[]) {
  const keep = names && new Set([...names, HUMAN]);
  const kept = (lane: string | null) => !keep || lane === null || keep.has(lane);
  return {
    lanes: m.lanes.filter((l) => kept(l.key)),
    spans: m.spans.filter((s) => kept(s.lane)),
    ticks: m.ticks.filter((t) => kept(t.lane === HUMAN ? (t.ref?.lane ?? null) : t.lane)),
  };
}
function laneHeight(size: Size, n: number) {
  if (n <= 4) return size.s6 * 2 + size.s2;
  if (n <= 5) return size.s6 + size.s3 * 2;
  if (n <= 9) return size.s6 + size.s3;
  return size.s6;
}
function scoreGeometry(
  m: Model,
  size: Size,
  present: number,
  full: boolean,
  range: Range | null,
  duration: number,
  wall: boolean,
  names?: string[],
) {
  const { s1, s3, s6 } = size;
  const { from, to } = range ?? { from: present - duration, to: present };
  const start = (t: number) => Math.max(t, from);
  const end = (t: number) => Math.min(t, present, to);

  // A score for a set of agents keeps a lane for each of them and the human's.
  const { lanes, spans: allSpans, ticks: allTicks } = filterLanes(m, names);
  const spans = allSpans
    .filter((s) => s.from <= end(Infinity) && end(s.to) >= from)
    .map((s) => ({ ...s, from: start(s.from) }));
  const ticks = allTicks.flatMap((t) =>
    t.at <= to && (t.at >= from || (t.kind === "wait" && t.until! >= from)) ? [{ ...t, at: start(t.at) }] : [],
  );
  const gutter = scoreGutter(size, full);
  const plot = Math.max(1, size.w - gutter);
  const axisH = s6 - s1;
  const n = lanes.length;
  const rowHeight = laneHeight(size, n);
  const height = full ? axisH + n * rowHeight : size.h;
  const index = new Map(lanes.map((lane, i) => [lane.key, i]));
  // The same lanes at two sizes: a lane pitch each in the full view, sharing the strip's height on the score.
  // Reserve the bottom row for people even when the team is too large for one pixel per lane.
  const pitch = Math.min(s3, Math.max(0, size.h - 16) / Math.max(1, n - 2));
  const yLane = (key: string) => {
    const i = index.get(key)!;
    if (full) return axisH + (i + 0.5) * rowHeight;
    if (key === HUMAN) return height - 4;
    return (height - 8) / 2 + (i - (n - 2) / 2) * pitch;
  };
  const axis = scale(from, to, wall ? [] : m.gaps, plot, (label) => label.length * CHAR + 2 * s3, s1 / 2);
  const x = axis.x;
  const top = full ? axisH - s1 : 0;
  const shown = ticks.filter((t) => full || ON_SCORE.has(t.kind));
  const marks = full ? shown : shown.filter((t) => t.ref || t.record);
  const byLane = new Map<string, Span[]>();
  for (const span of spans) {
    const list = byLane.get(span.lane);
    if (list) list.push(span);
    else byLane.set(span.lane, [span]);
  }
  return {
    lanes,
    spans,
    ticks,
    byLane,
    handoffs: full
      ? m.handoffs.filter(
          (h) =>
            h.at >= from &&
            h.at <= to &&
            (names?.length === 2 ? index.has(h.lane) && index.has(h.from) : index.has(h.lane) || index.has(h.from)),
        )
      : [],
    ticksByLane: Map.groupBy(shown, (t) => t.lane),
    waits: shown.filter((t) => t.kind === "wait"),
    first: 0,
    offset: 0,
    canvasHeight: height,
    rowHeight,
    present,
    end,
    from,
    to,
    gutter,
    plot,
    axisH,
    height,
    index,
    yLane,
    axis,
    x,
    top,
    shown,
    marks,
    size,
    full,
  };
}
type Geometry = ReturnType<typeof scoreGeometry>;

// Keep a single global coordinate system. The names reserve the full scroll height;
// the SVG viewport moves over it without moving the axis, marks or pointer origin.
// Navigation retains the chronological marks from every lane, not just painted rows.
function laneWindow(g: Geometry, first: number, end: number): Geometry {
  if (!g.full || (first === 0 && end === g.lanes.length)) return g;
  // A filter can shorten the list before the observer has measured its new bounds.
  first = Math.min(first, g.lanes.length - 1);
  end = Math.max(first + 1, end);
  const lanes = g.lanes.slice(first, end);
  const offset = first ? g.axisH + first * g.rowHeight : 0;
  const canvasHeight = g.axisH + end * g.rowHeight - offset;
  const spans = lanes.flatMap(({ key }) => g.byLane.get(key) ?? []);
  const shown = [...(g.ticksByLane.get(null) ?? []), ...lanes.flatMap(({ key }) => g.ticksByLane.get(key) ?? [])];
  return { ...g, lanes, spans, ticks: shown, shown, first, offset, canvasHeight };
}

function revealMark(box: HTMLDivElement, g: Geometry, hit: Hit) {
  const view = box.closest<HTMLElement>(".view");
  if (!view || !g.full) return;
  const y = box.getBoundingClientRect().top + g.yLane(hit.ref?.lane ?? hit.lane) - view.getBoundingClientRect().top;
  if (y < g.size.s6 || y > view.clientHeight - g.size.s6 * 3) view.scrollTop += y - view.clientHeight / 3;
}

function nearestEntry(list: Entry[], t: number, x: Geometry["x"], px: number) {
  const i = firstFrom(list, t);
  const before = list[i - 1],
    after = list[i];
  if (!before) return after;
  if (!after) return before;
  return Math.abs(x(before.at) - px) <= Math.abs(x(after.at) - px) ? before : after;
}
function stripMark({ shown, x, yLane, lanes }: Geometry, px: number, py: number): Hit | undefined {
  let closest: Tick | undefined;
  let distance = Infinity;
  for (const t of shown) {
    if (!t.lane) continue;
    const dx = Math.abs(Math.round(x(t.at)) - px);
    const dy = Math.abs(yLane(t.lane) - py);
    const d = dx * dx + dy * dy;
    if (dx <= 4 && dy <= (lanes.length > 6 ? 3 : 6) && d < distance) {
      closest = t;
      distance = d;
    }
  }
  if (closest) return { lane: closest.lane!, at: closest.at, ref: closest.ref, tick: closest, fact: closest.fact };
  return undefined;
}

function pickEntry(m: Model, g: Geometry, lane: string, px: number): Hit | null {
  const {
    axis,
    x,
    size: { s2 },
  } = g;
  const list = m.own.get(lane) ?? [];
  const visible = list.slice(firstFrom(list, g.from), firstFrom(list, g.to + 1));
  const near = nearestEntry(visible, axis.time(px), x, px);
  // A click in an idle stretch should inspect that time, never teleport to a
  // distant record. Running spans may cover a gap between recorded entries.
  if (g.full && (!near || Math.abs(x(near.at) - px) > s2)) {
    return pickMoment(g, lane, px, near);
  }
  if (!near) return null;
  if (
    !g.full &&
    Math.abs(x(near.at) - px) > s2 &&
    !g.byLane.get(lane)?.some((s) => s.kind !== "background" && x(s.from) <= px && x(g.end(s.to)) >= px)
  )
    return null;
  const ref = { lane, entry: near };
  return { lane, at: near.at, ref, fact: entryFact(ref) };
}

function pickMoment(g: Geometry, lane: string, px: number, near: Entry | undefined): Hit {
  const at = Math.round(g.axis.time(px));
  const span = g.byLane.get(lane)?.find((s) => s.kind !== "private" && s.from <= at && g.end(s.to) >= at);
  if (span && near)
    return { lane, at, ref: { lane, entry: near }, fact: `${lane} · ${hm(at, true)} · nearest entry #${near.seq}` };
  return { lane, at, fact: `${hm(at, true)} · ${lane === HUMAN ? humanLane() : lane}` };
}

function pickAt(m: Model, g: Geometry, px: number, py: number): Hit | null {
  const {
    lanes,
    yLane,
    shown,
    x,
    axis,
    present,
    size: { s2 },
  } = g;
  const lane = lanes.reduce((best, l) => (Math.abs(yLane(l.key) - py) < Math.abs(yLane(best.key) - py) ? l : best)).key;
  // In a dense strip the closest lane can be a fraction of a pixel away
  // from the visible mark. Resolve marks in both axes before looking up runs.
  if (!g.full) {
    const mark = stripMark(g, px, py);
    if (mark) return mark;
    if (axis.breaks.some((b) => px > b.x && px < b.x + b.w)) return null;
  }
  const tick = g.full
    ? shown
        .filter(
          (t) =>
            (t.lane === null || t.lane === lane || (t.kind === "said" && t.ref?.lane === lane)) &&
            Math.abs(x(t.at) - px) <= (signal(t) ? s2 : 3),
        )
        .sort(
          (p, q) =>
            Math.abs(x(p.at) - px) - Math.abs(x(q.at) - px) || Number(p.lane === null) - Number(q.lane === null),
        )[0]
    : undefined;
  if (tick) return { lane, at: tick.at, ref: tick.ref, tick, fact: tick.fact };
  if (px > x(present) + s2) return null;
  return pickEntry(m, g, lane, px);
}
function visibleHit(hit: (Hit & { keys?: boolean }) | null, g: Geometry) {
  return hit && g.index.has(hit.ref?.lane ?? hit.lane) && hit.at >= g.from && hit.at <= g.to ? hit : null;
}
function dismissInterval(full: boolean) {
  if (full && new URLSearchParams(location.search).has("selection")) setParam("selection", null);
}
function modifiedKey(event: KeyboardEvent) {
  return event.altKey || event.metaKey || event.ctrlKey;
}
const tickEntryId = (t: Tick) => (t.record ?? t.ref?.entry)?.id;
function adjacentMark(marks: Tick[], active: Tick | undefined, move: number) {
  // Indices shift on live refresh and page changes. Continue from the same
  // event, including coincident marks, rather than a stale array position.
  let cursor = active ? marks.indexOf(active) : -1;
  if (active && cursor < 0)
    cursor = marks.findIndex(
      (t) =>
        t.at === active.at &&
        t.kind === active.kind &&
        t.lane === active.lane &&
        t.fact === active.fact &&
        tickEntryId(t) === tickEntryId(active),
    );
  const next = cursor < 0 ? (move > 0 ? 0 : marks.length - 1) : Math.min(marks.length - 1, Math.max(0, cursor + move));
  return next;
}

function keyboardMark(event: KeyboardEvent, marks: Tick[], active: Tick | undefined) {
  const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  const edge = event.key === "Home" ? 0 : event.key === "End" ? marks.length - 1 : undefined;
  if ((move || edge !== undefined) && marks.length) {
    event.preventDefault();
    return edge ?? adjacentMark(marks, active, move);
  }
  return undefined;
}

function wheelRange(
  event: WheelEvent,
  { plot, axis, from, to }: Geometry,
  zoom: boolean,
  horizontal: boolean,
  local: (event: WheelEvent) => readonly [number, number],
) {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? plot : 1;
  if (zoom) {
    if (!event.deltaY) return;
    const around = axis.time(local(event)[0]);
    const f = Math.exp(event.deltaY * unit * 0.01);
    if ((to - from) * f > 10) replaceRange(rangeOf(around - (around - from) * f, around + (to - around) * f));
  } else {
    // The inverse scale clamps at the right edge and may include folded
    // gaps. Translate both endpoints by the same wall-clock duration.
    const shift = Math.round(((horizontal ? event.deltaX : event.deltaY) * unit * (to - from)) / plot);
    if (shift) replaceRange(rangeOf(from + shift, to + shift));
  }
}

function useScoreControls(m: Model, g: Geometry, box: React.RefObject<HTMLDivElement | null>, onPick: Props["onPick"]) {
  const {
    full,
    gutter,
    plot,
    axis,
    x,
    from,
    to,
    lanes,
    marks,
    size: { s1 },
  } = g;
  const [point, setHit] = useState<(Hit & { keys?: boolean }) | null>(null);
  const hit = visibleHit(point, g);
  const [pointerX, setCross] = useState<number | null>(null);
  const cross = hit?.keys ? x(hit.at) : pointerX;
  const svg = useRef<SVGSVGElement>(null);
  const [brush, setBrush] = useState<[number, number] | null>(null);
  const drag = useRef<{
    id: number;
    x: number;
    moved: boolean;
    time: Geometry["axis"]["time"];
    zoom: boolean;
  } | null>(null);
  // A click's coordinates are whole pixels; the press keeps the fractional position the hover resolved from.
  const pressed = useRef<Hit | null>(null);
  const tip = useRef<HTMLParagraphElement>(null);
  const pick = (px: number, py: number) => pickAt(m, g, px, py);
  const local = (event: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return [event.clientX - r.left - gutter, event.clientY - r.top] as const;
  };
  function open(h: Hit | null) {
    if (h?.tick && full) return showActivity(h.tick);
    if (!h?.ref) {
      if (full && h) showEvent(h.at);
      return;
    }
    if (onPick) onPick(h.ref, h.at);
    else go(paths.trajectory(h.ref.lane, h.ref.entry.id));
  }
  const toHit = (t: Tick): Hit => ({ lane: t.lane ?? lanes[0]!.key, at: t.at, ref: t.ref, tick: t, fact: t.fact });
  function onKey(event: KeyboardEvent) {
    if (modifiedKey(event) || (drag.current && event.key !== "Escape")) return;
    const next = keyboardMark(event, marks, hit?.tick);
    if (next !== undefined) {
      const target = toHit(marks[next]!);
      revealMark(box.current!, g, target);
      setHit({ ...target, keys: true });
      setCross(null);
    } else if (event.key === "Enter" && hit) open(hit);
    else if (event.key === "Escape") {
      onPointerCancel();
      dismissInterval(full);
    }
  }
  // React delegates wheel passively. Cancel browser zoom/back gestures only
  // over this plot, leaving ordinary vertical scroll alone.
  useEffect(() => {
    const node = svg.current;
    if (!node || !full) return;
    function wheel(event: WheelEvent) {
      const zoom = event.ctrlKey || event.metaKey;
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (!zoom && !event.shiftKey && !horizontal) return;
      if (event.cancelable !== false) event.preventDefault();
      if (drag.current) return;
      setHit(null);
      setCross(null);
      wheelRange(event, g, zoom, horizontal, local);
    }
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [full, axis, plot, gutter, from, to, box]);
  function onPointerMove(event: PointerEvent) {
    const [px, py] = local(event);
    const d = drag.current;
    if (d ? event.pointerId !== d.id : !event.isPrimary) return;
    if (d && (d.moved || Math.abs(px - d.x) > s1)) {
      d.moved = true;
      setHit(null);
      setCross(null);
      return setBrush([d.x, Math.max(0, Math.min(plot, px))]);
    }
    setCross(px);
    setHit(pick(px, py));
  }
  function onPointerUp(event: PointerEvent) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    drag.current = null;
    setBrush(null);
    const px = Math.max(0, Math.min(plot, local(event)[0]));
    if (d.moved || Math.abs(px - d.x) > s1) {
      // A delayed touch click must not reopen the entry under the press.
      pressed.current = null;
      const value = rangeOf(d.time(d.x), d.time(px));
      if (parseRange(value)) selectInterval(value, full, d.zoom);
    }
  }

  function onPointerCancel() {
    drag.current = null;
    pressed.current = null;
    setBrush(null);
    setCross(null);
    setHit(null);
  }
  function onPointerDown(event: PointerEvent) {
    if (!event.isPrimary) return onPointerCancel();
    if (event.button !== 0 || drag.current) return;
    const [px, py] = local(event);
    pressed.current = pick(px, py);
    drag.current = {
      id: event.pointerId,
      x: Math.max(0, Math.min(plot, px)),
      moved: false,
      time: axis.time,
      zoom: !event.shiftKey,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onPointerLeave(event: PointerEvent) {
    if (hit?.keys) return;
    setCross(null);
    if (!(event.relatedTarget instanceof Node && tip.current?.contains(event.relatedTarget))) setHit(null);
  }
  return {
    hit,
    cross,
    brush,
    tip,
    setHit,
    onKey,
    svg,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onPointerDown,
    onPointerLeave,
    onClick: () => {
      const target = pressed.current;
      pressed.current = null;
      open(target);
    },
  };
}
type Controls = ReturnType<typeof useScoreControls>;
function placeLabels(g: Geometry, selected: Entry | undefined, hit: Controls["hit"]) {
  const {
    full,
    shown,
    x,
    plot,
    spans,
    end,
    size: { s2 },
  } = g;
  if (!full) return [];
  const play = selected && shown.find((t) => t.ref?.entry.id === selected.id);
  const taken = new Map<string, [number, number][]>();
  const place = (lane: string, at: number, text: string, kind: string, fit = Infinity, event?: Tick) => {
    const chars = Math.min(text.length, Math.floor(Math.min(fit, plot - 6) / CHAR));
    if (chars < Math.min(text.length, 3)) return [];
    const label = chars < text.length ? `${text.slice(0, chars - 1)}…` : text;
    const w = label.length * CHAR;
    const lx = Math.max(2, Math.min(x(at) + 3, plot - w - 4));
    const row = taken.get(lane) ?? [];
    if (row.some(([l, r]) => lx < r + s2 && lx + w > l - s2)) return [];
    row.push([lx, lx + w]);
    taken.set(lane, row);
    return [{ lane, x: lx, text: label, kind, event }];
  };
  const marked = [
    ...new Set([
      play,
      hit?.tick && shown.includes(hit.tick) ? hit.tick : undefined,
      ...shown.filter((t) => t.kind === "wait" && t.open),
    ]),
  ].filter((t): t is Tick => Boolean(t && t.lane));
  return [
    ...marked
      .filter((t) => !["said", "reply"].includes(t.kind))
      .flatMap((t) => place(t.lane!, t.at, eventLabel(t), t.kind, 200, t)),
    ...shown
      .toReversed()
      .flatMap((t) =>
        t.kind === "said" && t.ref && g.index.has(t.ref.lane)
          ? place(t.ref.lane, t.at, eventLabel(t), "request", Math.min(228, plot * 0.6), t)
          : [],
      ),
    ...shown
      .toReversed()
      .filter((t) => t.lane && t.kind === "reply")
      .flatMap((t) => place(t.lane!, t.at, t.label, t.kind, Math.min(208, plot * 0.5), t)),
    ...spans
      .filter((s) => s.kind === "command")
      .flatMap((s) => place(s.lane, s.from, commandTitle(s.words), "span", x(end(s.to)) - x(s.from))),
  ];
}
const LanePaths = memo(function LanePaths({
  g,
  state,
  focus,
}: {
  g: Geometry;
  state: HostState;
  focus: Props["focus"];
}) {
  const {
    full,
    lanes,
    byLane,
    x,
    yLane,
    end,
    size: { s1, s2 },
  } = g;
  const strong = (key: string) => strongLane(full, focus, key);
  // A lane's work as one path: the spans in its hue, joined where they touch.
  function workPath(key: string, kinds: Span["kind"][]) {
    const ly = yLane(key);
    const runs = (byLane.get(key) ?? [])
      .filter((s) => kinds.includes(s.kind))
      .map((s): [number, number] => [x(s.from), Math.max(x(end(s.to)), x(s.from) + s1 / 2)])
      .sort((a, b) => a[0] - b[0]);
    const joined: [number, number][] = [];
    for (const r of runs) {
      const prev = joined.at(-1);
      if (prev && r[0] <= prev[1] + 1) prev[1] = Math.max(prev[1], r[1]);
      else joined.push([...r]);
    }
    return joined.map(([a, b]) => `M${a} ${ly}H${b}`).join("");
  }

  return lanes.map(({ key, t }) => {
    const ly = yLane(key);
    const waits = key === HUMAN ? g.waits : [];
    return (
      <g
        key={key}
        className={`t-lane${t ? "" : " t-human"}${strong(key) ? "" : " t-dim"}`}
        style={t ? agentStyle(state, key) : undefined}
        data-lane={key}
      >
        {full && (
          <path className="t-band" style={{ strokeWidth: g.rowHeight - 1 }} d={workPath(key, ["work", "command"])} />
        )}
        <path className="t-work" d={workPath(key, full ? ["work"] : ["work", "command", "private"])} />
        {full && <path className="t-command" d={workPath(key, ["command", "private"])} />}
        {full &&
          (byLane.get(key) ?? [])
            .filter((s) => s.kind === "background")
            .map((s, j) => (
              <line key={j} className="t-background" x1={x(s.from)} x2={x(end(s.to))} y1={ly + s2} y2={ly + s2} />
            ))}
        {waits.map((w, j) => (
          <line
            key={j}
            className={`t-wait-line${w.open ? " t-open" : ""}`}
            x1={x(w.at)}
            x2={x(end(w.until!))}
            y1={ly}
            y2={ly}
          />
        ))}
      </g>
    );
  });
});
function ForkMark({
  g,
  t,
  tx,
  ly,
  cls,
  state,
}: {
  g: Geometry;
  t: Tick;
  tx: number;
  ly: number;
  cls: string;
  state: HostState;
}) {
  const {
    full,
    index,
    yLane,
    size: { s1, s2 },
  } = g;

  if (full) return null;
  const py = index.has(t.from!) ? yLane(t.from!) : ly;
  const d =
    py === ly ? `M${tx} ${ly}q${s1} 0 ${s2} ${-s1}` : `M${tx} ${py}C${tx + s1} ${py} ${tx + s1} ${ly} ${tx + s2} ${ly}`;
  return (
    <path className={cls} style={agentStyle(state, t.lane!)} d={d} data-kind={t.kind} data-entry={t.ref?.entry.id} />
  );
}
function messageMark(g: Geometry, state: HostState, t: Tick, tx: number, ly: number, cls: string, i: number) {
  if (!g.full && t.kind === "said")
    return <circle key={i} className={cls} cx={tx} cy={ly} r={3} data-kind={t.kind} data-entry={t.ref?.entry.id} />;
  const key = t.ref?.lane ?? t.lane!;
  return (
    <g key={i} style={agentStyle(state, key)} data-kind={t.kind}>
      {t.kind === "said" && g.index.has(key) && (
        <path className="t-request-pin" d={`M${tx} ${g.yLane(key) - 6}l5 6-5 6-5-6z`} />
      )}
      <circle className={cls} cx={tx} cy={ly} r={4} />
    </g>
  );
}

const TickMarks = memo(function TickMarks({
  g,
  state,
  focus,
}: {
  g: Geometry;
  state: HostState;
  focus: Props["focus"];
}) {
  const {
    shown,
    x,
    end,
    top,
    height,
    yLane,
    size: { s1, s3 },
  } = g;
  const strong = (key: string) => strongLane(g.full, focus, key);
  return shown.map((t, i) => {
    const tx = Math.round(x(end(t.at)));
    const cls = tickClass(t, strong);
    if (t.lane === null) return <line key={i} className={cls} x1={tx + 0.5} x2={tx + 0.5} y1={top} y2={height} />;
    const ly = yLane(t.lane);
    const markHeight = !g.full && g.lanes.length > 6 ? 3 : s3;
    if (t.kind === "fork") return <ForkMark key={i} g={g} t={t} tx={tx} ly={ly} cls={cls} state={state} />;
    if (t.kind === "reply" || t.kind === "said") return messageMark(g, state, t, tx, ly, cls, i);
    if (t.kind === "edit")
      return (
        <rect
          key={i}
          className={cls}
          x={tx - s1 / 2}
          y={ly - s1 / 2}
          width={s1}
          height={s1}
          data-kind={t.kind}
          data-entry={t.ref?.entry.id}
        />
      );
    return (
      <rect
        key={i}
        className={cls}
        x={tx - 1}
        y={ly - markHeight / 2}
        width={2}
        height={markHeight}
        data-kind={t.kind}
        data-entry={t.ref?.entry.id}
      />
    );
  });
});
function tickClass(t: Tick, strong: (key: string) => boolean) {
  return `t-mark t-${t.kind}${t.open ? " t-open" : ""}${t.lane && !strong(t.lane) ? " t-dim" : ""}`;
}
const AxisLines = memo(function AxisLines({ g }: { g: Geometry }) {
  const { axis, top, height, full, axisH, size, from, to, plot, x, lanes, yLane } = g;
  const { s3 } = size;
  const breaks = axis.breaks.map((b) => (
    <g key={b.from} className="t-break" data-idle={b.to - b.from}>
      <line x1={b.x + 0.5} x2={b.x + 0.5} y1={top} y2={height} />
      <line x1={b.x + b.w - 0.5} x2={b.x + b.w - 0.5} y1={top} y2={height} />
      <text x={b.x + b.w / 2} y={full ? axisH - s3 : size.h / 2}>
        {b.label}
      </text>
    </g>
  ));
  // In the full view, a clock time every step that leaves room for its label, inside the stretches drawn to scale.
  const grid: number[] = [];
  if (full) {
    const every = STEPS.find((s) => s * axis.k >= 12 * CHAR + s3) ?? Math.ceil((to - from) / 8);
    const stretches = [from, ...axis.breaks.flatMap((b) => [b.from, b.to]), to];
    for (let i = 0; i < stretches.length; i += 2)
      for (let t = round(stretches[i]!, every); t <= stretches[i + 1]!; t += every) grid.push(t);
  }
  const precision = grid.length > 1 ? grid[1]! - grid[0]! : to - from;
  const stamp = (t: number) => (precision < 1000 ? `${hm(t, true)}.${iso(t).slice(20, 23)}` : hm(t, precision < 60000));
  const stretchEnd = (t: number) => {
    const b = axis.breaks.find((b) => b.from >= t);
    return b ? b.x : plot;
  };

  return (
    <>
      {grid.map((t) => (
        <g key={t} className="t-grid">
          <line x1={x(t) + 0.5} x2={x(t) + 0.5} y1={top} y2={height} />
          {x(t) + 4 + (precision < 1000 ? 12 : 8) * CHAR < stretchEnd(t) && (
            <text x={x(t) + 4} y={axisH - s3}>
              {stamp(t)}
            </text>
          )}
        </g>
      ))}
      {full &&
        lanes.map((l) => (
          <line
            key={l.key}
            className="t-group"
            x1={0}
            x2={plot}
            y1={yLane(l.key) - g.rowHeight / 2 + 0.5}
            y2={yLane(l.key) - g.rowHeight / 2 + 0.5}
          />
        ))}
      {breaks}
    </>
  );
});
function EdgePaths({
  g,
  m,
  state,
  hit,
  selected,
  focus,
}: {
  g: Geometry;
  m: Model;
  state: HostState;
  hit: Controls["hit"];
  selected?: Entry | undefined;
  focus: Props["focus"];
}) {
  const {
    full,
    index,
    lanes,
    x,
    end,
    yLane,
    size: { s3 },
  } = g;
  const touches = (e: Edge, lane: string | undefined) => lane !== undefined && (e.from === lane || e.to === lane);
  const hovered = hit && !hit.keys ? (hit.ref?.lane ?? hit.lane) : undefined;
  const few = m.edges.length <= index.size && index.size <= 9;
  // A child owns its incoming connector. Keep the true parent coordinate even
  // when the parent is far above the viewport, and clip at the SVG boundary.
  const candidates = full ? lanes.flatMap((l) => m.byChild.get(l.key) ?? []) : m.edges;
  const edges = candidates.filter(
    (e) =>
      e.at >= g.from && e.at <= g.to && index.has(e.from) && index.has(e.to) && ((full && few) || touches(e, hovered)),
  );
  return (
    <>
      {edges.map((e, i) => {
        const [x0, x1, y0, y1] = [x(e.at), x(end(e.end)), yLane(e.from), yLane(e.to)];
        const bend = Math.max(s3, Math.abs(x1 - x0) / 2);
        const on = touches(e, hovered) || touches(e, selected && focus ? focus : undefined);
        return (
          <path
            key={i}
            className={`t-edge t-${e.kind}${on ? " t-on" : ""}`}
            style={e.kind === "fork" ? agentStyle(state, e.to) : undefined}
            d={`M${x0} ${y0} C${x0 + bend} ${y0} ${x1 - bend} ${y1} ${x1} ${y1}`}
            data-edge={e.kind}
          />
        );
      })}
    </>
  );
}
function handoffLane(hit: Controls["hit"], focus: Props["focus"]) {
  const pair = new URLSearchParams(location.search).get("names")?.split(",");
  return hit?.ref?.lane ?? hit?.lane ?? focus ?? (pair?.length === 2 ? pair[0] : null);
}

// The selected delivery stays pinned while exploring other lanes. Draw only
// direct deliveries with two visible endpoints and pick a small neighborhood
// around the cursor. Route coincident times out to one side rather than
// implying elapsed time by moving either endpoint.
function HandoffPaths({
  g,
  state,
  hit,
  focus,
  moment,
}: Pick<PlotProps, "g" | "state" | "focus" | "moment"> & { hit: Controls["hit"] }) {
  const lane = handoffLane(hit, focus);
  if (!lane && !focus) return null;
  const near = hit?.at ?? moment ?? g.to;
  const at = new URLSearchParams(location.search).get("at");
  const selected = (h: Handoff) => h.at === moment && `${h.lane}/${h.record.id}` === at;
  const items = g.handoffs
    .filter((h) => g.index.has(h.from) && g.index.has(h.lane) && (selected(h) || (lane && touches(h, lane))))
    .sort((a, b) => Number(selected(b)) - Number(selected(a)) || Math.abs(near - a.at) - Math.abs(near - b.at))
    .slice(0, 6)
    .reverse();
  return items.map((h, i) => {
    const x0 = g.x(Math.max(g.from, h.sent)),
      x1 = g.x(h.at);
    const y0 = g.yLane(h.from),
      y1 = g.yLane(h.lane);
    const bend = (Math.max(x0, x1) > g.plot - 42 ? -1 : 1) * Math.min(44, 15 + Math.abs(y1 - y0) * 0.14);
    const mid = (x0 + x1) / 2;
    const d =
      Math.abs(x1 - x0) > 52
        ? `M${x0} ${y0}C${mid} ${y0} ${mid} ${y1} ${x1} ${y1}`
        : `M${x0} ${y0}C${x0 + bend} ${y0} ${x1 + bend} ${y1} ${x1} ${y1}`;
    return (
      <g
        key={`${h.message}:${h.lane}`}
        data-edge="handoff"
        data-selected={selected(h)}
        className="t-handoff"
        style={agentStyle(state, h.from)}
        onPointerMove={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          showActivity(h);
        }}
      >
        <title>{h.fact}</title>
        <path className="t-arc" d={d} opacity={selected(h) ? 1 : i === items.length - 1 ? 0.8 : 0.42} />
        <path className="t-arc-hit" d={d} />
        {h.sent >= g.from && <circle cx={x0} cy={y0} r={3.5} />}
        <circle className="t-destination" cx={x1} cy={y1} r={4} />
      </g>
    );
  });
}
function stripSelection(g: Geometry, here: Props["here"], range: Range | null) {
  return !g.full && here && range && range.from < g.to && range.to > g.from
    ? { from: Math.max(g.from, range.from), to: Math.min(g.to, range.to) }
    : null;
}
function ScorePlot({
  g,
  m,
  state,
  controls,
  focus,
  selected,
  range,
  here,
  live,
  moment,
  selection,
  hoverLane,
}: PlotProps & { hoverLane: string | null }) {
  const {
    full,
    plot,
    canvasHeight,
    offset,
    x,
    size,
    yLane,
    size: { s2 },
  } = g;
  const { hit, onKey, svg } = controls;
  const labels = placeLabels(g, selected, hit);
  const brushRange = stripSelection(g, here, range);
  return (
    <svg
      className="time-svg"
      width={plot}
      height={canvasHeight}
      viewBox={full ? `0 ${offset} ${plot} ${canvasHeight}` : undefined}
      style={full ? { marginTop: offset } : undefined}
      tabIndex={0}
      role="group"
      aria-keyshortcuts="ArrowLeft ArrowRight Home End Enter Escape"
      aria-description="Use left and right arrows to step through marks, Home or End to jump, Enter to open and Escape to clear."
      aria-label={
        full
          ? "Lanes"
          : "Activity — last 24 hours. Team above, human messages below. Use arrows to visit marks and Enter to open."
      }
      data-from={g.from}
      data-to={g.to}
      onKeyDown={onKey}
      onBlur={controls.onPointerCancel}
      ref={svg}
      onPointerDown={controls.onPointerDown}
      onPointerMove={controls.onPointerMove}
      onPointerLeave={controls.onPointerLeave}
      onPointerUp={controls.onPointerUp}
      onPointerCancel={controls.onPointerCancel}
      onClick={controls.onClick}
    >
      <AxisLines g={g} />
      {!full && here && <EntryPaths {...{ g, m, state }} />}
      {full && <TimelineMarkers {...{ g, m, selection, moment, selected, state, focus }} />}
      {brushRange && (
        <rect
          className="t-range"
          x={x(brushRange.from)}
          y={0.5}
          width={Math.max(1, x(brushRange.to) - x(brushRange.from))}
          height={size.h - 1}
        />
      )}
      <LanePaths g={g} state={state} focus={focus} />
      <EdgePaths g={g} m={m} state={state} hit={hit} selected={selected} focus={focus} />
      {full && <HandoffPaths g={g} state={state} hit={hit} focus={hoverLane ?? focus} moment={moment} />}
      <TickMarks g={g} state={state} focus={focus} />
      {labels.map((l, i) => (
        <text
          key={i}
          className={`t-label t-label-${l.kind}`}
          style={l.kind === "request" || l.kind === "reply" ? agentStyle(state, l.lane) : undefined}
          data-actionable={l.event ? "" : undefined}
          onPointerDown={l.event ? (e) => e.stopPropagation() : undefined}
          onClick={
            l.event
              ? (e) => {
                  e.stopPropagation();
                  showActivity(l.event!);
                }
              : undefined
          }
          x={l.x}
          y={yLane(l.lane) - (g.rowHeight > 50 ? 16 : s2)}
        >
          {l.text}
        </text>
      ))}
      <PlotOverlays {...{ g, m, selected, controls, live }} />
    </svg>
  );
}
function TimelineMarkers({ g, m, selection, moment, selected, state, focus }: PlotPropsSubset) {
  const { from, to, x, top, height } = g;
  const pin = selected ? undefined : moment;
  const commit = commitIn(g);
  return (
    <>
      {selection && (
        <rect
          className="t-range t-selection"
          x={x(selection.from)}
          y={top}
          width={Math.max(1, x(selection.to) - x(selection.from))}
          height={height - top}
        />
      )}
      {pin !== undefined && pin >= from && pin <= to && (
        <g className="t-pin">
          <line className="t-play t-moment" x1={x(pin)} x2={x(pin)} y1={top} y2={height} />
          <path transform={`translate(${Math.max(4, Math.min(g.plot - 4, x(pin)))} 0)`} d={`M-4 ${top - 4}h8l-4 6z`} />
          {focus && g.index.has(focus) && (
            <rect
              x={Math.min(g.plot - 9, Math.max(1, x(pin) - 4))}
              y={g.yLane(focus) - 7}
              width={8}
              height={14}
              rx={3}
            />
          )}
        </g>
      )}
      {commit && <circle className="t-commit" cx={x(commit.at)} cy={top} r={4} />}
      <EntryPaths {...{ g, m, state }} />
    </>
  );
}
// Keep dense entry paths stable as the pointer and brush move across the chart.
const EntryPaths = memo(function EntryPaths({ g, m, state }: Pick<PlotProps, "g" | "m" | "state">) {
  const { from, to, x, yLane } = g;
  const half = g.full ? 4 : Math.max(0.65, Math.min(4, g.height / g.lanes.length / 3));
  return g.lanes.map(({ key }) => {
    const list = m.own.get(key);
    if (!list) return null;
    const entries = list.slice(firstFrom(list, from), firstFrom(list, to + 1));
    const y = yLane(key);
    return (
      <path
        key={key}
        className="t-entries"
        style={agentStyle(state, key)}
        d={entries.map((e) => `M${x(e.at)} ${y - half}v${half * 2}`).join("")}
      />
    );
  });
});
type PlotPropsSubset = Pick<PlotProps, "g" | "m" | "selection" | "moment" | "selected" | "state" | "focus">;
function PlotOverlays({
  g,
  m,
  selected,
  controls,
  live,
}: Pick<PlotProps, "g" | "m" | "selected" | "controls" | "live">) {
  const { cross, brush } = controls;
  const { x, top, height, plot, present } = g;
  return (
    <>
      {selected && (
        <>
          <line className="t-play" x1={x(selected.at)} x2={x(selected.at)} y1={top} y2={height} />
          {g.full && g.index.has(selected.lane) && (
            <g className="t-pin" transform={`translate(${Math.min(g.plot - 5, Math.max(5, x(selected.at)))} 0)`}>
              <path d={`M-4 ${top - 4}h8l-4 6z`} />
              <rect x={-4} y={g.yLane(selected.lane) - 7} width={8} height={14} rx={3} />
            </g>
          )}
        </>
      )}
      {inPlot(cross, plot) && (
        <line className="t-cross" x1={Math.round(cross) + 0.5} x2={Math.round(cross) + 0.5} y1={top} y2={height} />
      )}
      {brush && (
        <rect
          className="t-range t-brush"
          x={Math.min(...brush)}
          y={0.5}
          width={Math.abs(brush[1] - brush[0])}
          height={height - 1}
        />
      )}
      {present >= g.from && present <= g.to && (
        <line
          className={`t-now${m.working && live ? " t-moving" : ""}`}
          x1={x(present) + 0.5}
          x2={x(present) + 0.5}
          y1={top}
          y2={height}
        />
      )}
    </>
  );
}
function activityAt({ spans, ticks, end }: Geometry, at: number | null) {
  // What each agent was doing under the crosshair, in words; the human's lane says who waits.
  return at === null
    ? []
    : [
        ...new Map(
          spans
            .filter((s) => s.kind !== "private" && s.from <= at && at <= end(s.to))
            .sort((a, b) => Number(a.kind === "work") - Number(b.kind === "work"))
            .reverse()
            .map((s) => [s.lane, s.kind === "command" || s.kind === "background" ? commandTitle(s.words) : s.words]),
        ),
        ...ticks
          .filter((t) => t.kind === "wait" && t.at <= at && at <= end(t.until!))
          .map((t) => [HUMAN, t.label] as [string, string]),
      ];
}
function ActivityRows({ doing, state }: { doing: ReturnType<typeof activityAt>; state: HostState }) {
  return (
    doing.length > 0 && (
      <span className="t-doing">
        {doing.map(([who, words]) => (
          <span key={who + words} className="t-doing-row">
            {who === HUMAN ? <span className="t-you" /> : <Mark state={state} name={who} size="xs" />}
            <span>{who === HUMAN ? humanLane() : who}</span>
            <span className="t-doing-words">{words}</span>
          </span>
        ))}
      </span>
    )
  );
}
function inPlot(cross: number | null, plot: number): cross is number {
  return cross !== null && cross >= 0 && cross <= plot;
}
function crossTime(g: Geometry, cross: number | null) {
  return inPlot(cross, g.plot) ? g.axis.time(cross) : null;
}
function tipPosition(g: Geometry, hit: Hit) {
  const {
    end,
    full,
    size,
    gutter,
    x,
    yLane,
    size: { s2, s3, s4 },
  } = g;
  return {
    left: Math.max(0, Math.min(gutter + x(end(hit.at)) - s3, size.w - 360)),
    top: (full ? (hit.ref ? yLane(hit.ref.lane) : yLane(hit.lane)) + s3 : size.h) + s2 + (full ? 0 : s4),
  };
}
function tipFact(hit: Hit) {
  return hit.tick?.kind === "fail" ? eventLabel(hit.tick) : hit.fact;
}
function ScoreTip({ g, controls, state, onPick }: PlotProps & { onPick: Props["onPick"] }) {
  const { hit, tip, setHit, cross } = controls;
  if (!hit) return null;
  const at = hit.keys ? hit.at : crossTime(g, cross);
  const doing = activityAt(g, at);
  const rows = g.full || hit.keys ? doing.slice(0, 5) : doing;
  return (
    <p
      ref={tip}
      className="time-tip"
      role="status"
      data-entry={hit.ref?.entry.id}
      data-agent={hit.ref?.lane}
      onPointerLeave={() => setHit(null)}
      style={tipPosition(g, hit)}
    >
      <span>{tipFact(hit)}</span>
      <ActivityRows doing={rows} state={state} />
      {doing.length > rows.length && <span>+{doing.length - rows.length} more active</span>}
      {hit.keys && (
        <span className="t-keys">
          <KeyHint of={KEYS.score.marks} />
          <KeyHint of={onPick ? { ...KEYS.score.open, does: "sets the playhead" } : KEYS.score.open} />
          <KeyHint of={KEYS.score.clear} />
        </span>
      )}
    </p>
  );
}
function agentLaneLabel(state: HostState, m: Model, key: string, rowHeight: number) {
  const count = m.holders.get(key)?.length ?? 1;
  return (
    <button
      type="button"
      title={count > 1 ? `Only ${key} · Combined activity of ${count} agents that held this name` : `Only ${key}`}
      onClick={() => chooseLanes([key])}
      style={agentStyle(state, key)}
    >
      {count > 1 ? (
        <span className="time-holders" aria-label={`${count} agents`}>
          ×{count}
        </span>
      ) : (
        <Mark state={state} name={key} size="sm" />
      )}
      <span>
        {key}
        {rowHeight >= 50 && (
          <small data-running={m.running.has(key)}>
            {m.running.has(key) ? "Running" : m.lastSeen.has(key) ? hm(m.lastSeen.get(key)!, true) : ""}
          </small>
        )}
      </span>
    </button>
  );
}

const LaneNames = memo(function LaneNames({
  hover,
  g,
  state,
  list,
  m,
}: {
  m: Model;
  g: Geometry;
  state: HostState;
  list: React.RefObject<HTMLDivElement | null>;
  hover: (lane: string | null) => void;
}) {
  const { gutter, axisH, lanes, rowHeight } = g;
  return (
    <div className="time-names" style={{ width: gutter, height: g.height, paddingTop: axisH }}>
      <div ref={list} role="list" aria-label="Timeline lanes" style={{ marginTop: g.first * rowHeight }}>
        {lanes.map(({ key, t, depth }) => {
          const latest = t && g.handoffs.findLast((h) => touches(h, key));
          return (
            <div
              key={key}
              className="time-name"
              onPointerEnter={() => hover(key)}
              onPointerLeave={() => hover(null)}
              onFocus={() => hover(key)}
              onBlur={() => hover(null)}
              role="listitem"
              aria-posinset={g.index.get(key)! + 1}
              aria-setsize={g.index.size}
              data-top={depth === 0 || undefined}
              style={{ height: rowHeight }}
              title={t ? key : humanLane()}
            >
              {t ? (
                agentLaneLabel(state, m, key, rowHeight)
              ) : (
                <>
                  <span className="t-you" />
                  <span>{humanLane()}</span>
                </>
              )}
              {latest && (
                <button
                  className="time-handoffs-open"
                  title={`Latest handoff · ${latest.fact}`}
                  aria-label={`Latest handoff for ${key}`}
                  onClick={() => showActivity(latest, key)}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path d="M2 5h11l-3-3m4 9H3l3 3" />
                  </svg>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});
const day = (at: number) => new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
function TimeExtent({ g }: { g: Geometry }) {
  const { from, to } = g;
  const different = day(from) !== day(to);
  return (
    <span className="time-extent">
      <time dateTime={iso(from)} title={iso(from)}>
        {day(from)} <strong>{hm(from, true)}</strong>
      </time>
      –
      <time dateTime={iso(to)} title={iso(to)}>
        {different && `${day(to)} `}
        <strong>{hm(to, true)}</strong>
      </time>
    </span>
  );
}
// Keep a compatible playhead. Never show the inspector for a hidden agent.
function chooseLanes(keys: string[]) {
  const params = new URLSearchParams(location.search);
  const at = params.get("at");
  const keep = !keys.length || (at && keys.includes(at.slice(0, at.lastIndexOf("/"))));
  timeRoute({
    names: keys.join(",") || null,
    activityFeed: null,
    findActivity: null,
    handoffs: null,
    ...(!keep && { at: null, moment: null, timeKind: null }),
  });
}

// Capture one scale and roster on open so a changing window cannot move the row under the pointer.
function LaneFinder({ state, m, g, names }: { state: HostState; m: Model; g: Geometry; names: string[] | undefined }) {
  const [snapshot, open] = useState<{ m: Model; g: Geometry }>();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={trigger}
        className="btn small time-pick"
        aria-haspopup="dialog"
        aria-expanded={!!snapshot}
        title="Find or compare agent lanes"
        onClick={() => open({ m, g })}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          aria-hidden="true"
        >
          <path d="M1 3h7m2 0h4M1 8h3m2 0h7M1 13h9m2 0h3" />
        </svg>
        Agents{" "}
        <span>
          {names ? `${names.length} / ` : ""}
          {m.holders.size}
        </span>
      </button>
      {snapshot && (
        <LaneDialog
          state={state}
          {...snapshot}
          names={names}
          close={() => {
            open(undefined);
            trigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
function browseLanes(e: KeyboardEvent<HTMLDialogElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const controls = [...e.currentTarget.querySelectorAll("input")];
  const at = controls.indexOf(e.target as HTMLInputElement);
  if (at < 0) return;
  e.preventDefault();
  controls[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
}

function LaneDialog({
  state,
  m,
  g,
  names,
  close,
}: {
  state: HostState;
  m: Model;
  g: Geometry;
  names: string[] | undefined;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, search] = useState("");
  const [chosen, set] = useState(() => new Set(names));
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const hint = useId();
  useEffect(() => {
    ref.current!.showModal();
    field.current?.focus();
  }, []);
  const finish = (keys: string[]) => {
    ref.current!.close();
    chooseLanes(keys);
  };
  const rows = useMemo(() => {
    const traces = new Map<string, string>();
    const x = (at: number) => Math.round((176 * g.x(Math.max(g.from, Math.min(at, g.to)))) / g.plot);
    for (const span of m.spans) {
      const end = g.end(span.to);
      if (span.from > g.to || end < g.from) continue;
      const left = x(span.from);
      traces.set(span.lane, (traces.get(span.lane) ?? "") + `M${left} 6h${Math.max(1, x(end) - left)}`);
    }
    return [...new Set([...(names ?? []), ...m.lanes.filter((l) => l.t).map((l) => l.key)])].map((key) => ({
      key,
      trace: traces.get(key),
      count: m.holders.get(key)?.length ?? 0,
    }));
  }, [m, g]);
  const term = query.trim().toLowerCase();
  const visible = rows.filter((r) => r.key.toLowerCase().includes(term));
  const toggle = (key: string) =>
    set((old) => {
      const next = new Set(old);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const apply = () => finish([...chosen]);
  return (
    <dialog
      className="time-lane-dialog"
      aria-label="Choose agent lanes"
      ref={ref}
      onClose={close}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape" && query) {
          e.preventDefault();
          e.stopPropagation();
          search("");
          list.current!.scrollTop = 0;
          field.current?.focus();
          return;
        }
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          apply();
          return;
        }
        browseLanes(e);
      }}
    >
      <header>
        <strong>Choose agents</strong>
        <TimeExtent g={g} />
        <button className="btn small" aria-label="Close agent list" onClick={() => ref.current!.close()}>
          ×
        </button>
      </header>
      <input
        type="search"
        ref={field}
        aria-describedby={hint}
        placeholder="Find an agent in this window"
        aria-label="Find an agent in this window"
        value={query}
        onChange={(e) => {
          search(e.currentTarget.value);
          list.current!.scrollTop = 0;
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            if (visible.length === 1) finish([...new Set([...chosen, visible[0]!.key])]);
            else if (!term) apply();
          }
        }}
      />
      <div className="time-lane-list" ref={list} role="group" aria-label="Agent lanes">
        <span className="time-lane-hint" id={hint}>
          Down arrow to browse, Space to select. Control or Command Enter to apply.
        </span>
        {visible.map(({ key, trace, count }) => (
          <label key={key} style={agentStyle(state, key)}>
            <input
              type="checkbox"
              checked={chosen.has(key)}
              onChange={() => toggle(key)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  toggle(key);
                }
              }}
            />
            {count === 1 ? (
              <Mark state={state} name={key} size="sm" />
            ) : (
              <span title={count ? `${count} records` : "Not in this window"}>{count ? `×${count}` : "–"}</span>
            )}
            <strong title={key}>{key}</strong>
            {count ? (
              <svg
                role="img"
                aria-label={trace ? "Runs in this window" : "No runs in this window"}
                width="176"
                height="12"
                viewBox="0 0 176 12"
                preserveAspectRatio="none"
              >
                <path d="M0 6H176" stroke="var(--line-2)" />
                {trace && <path d={trace} stroke="currentColor" strokeWidth="6" />}
              </svg>
            ) : (
              <small>Outside window</small>
            )}
          </label>
        ))}
        {!visible.length && (
          <p className="empty" role="status">
            No matching agents in this window.
          </p>
        )}
      </div>
      <footer>
        <button
          className="btn small"
          disabled={!chosen.size}
          onClick={() => {
            set(new Set());
            field.current?.focus();
          }}
        >
          Clear
        </button>
        <span aria-live="polite" aria-atomic="true">
          {term && <span className="time-lane-hint">{visible.length} matching agents. </span>}
          {chosen.size === 2 ? "Compare handoffs" : chosen.size ? `${chosen.size} selected` : "Select two to compare"}
        </span>
        <button
          className="btn small primary"
          aria-keyshortcuts="Meta+Enter Control+Enter"
          title="Apply · ⌘/Ctrl Enter"
          onClick={apply}
        >
          {!chosen.size ? "Show all" : chosen.size === 2 ? "Compare" : `Show ${chosen.size}`}
        </button>
      </footer>
    </dialog>
  );
}

type TimeToolsProps = {
  history: React.ReactNode;
  state: HostState;
  focus: Props["focus"];
  g: Geometry | null;
  m: Model | null;
  wall: boolean;
  live: boolean;
  range: Range | null;
  windowKey: string;
  events: TimeEvent[];
  moment?: number | undefined;
  names?: string[] | undefined;
};
function FocusRecord({ focus, m, state }: Pick<TimeToolsProps, "focus" | "m" | "state">) {
  const records = focus && m?.holders.get(focus);
  const record = records && records[0];

  return focus && records && records.length > 1 ? (
    <select
      className="time-records"
      aria-label={`Open one of ${records.length} records named ${focus}`}
      value=""
      onChange={(event) => {
        if (event.target.value) go(paths.trajectory(event.target.value));
      }}
    >
      <option value="" disabled>
        {focus} · {records.length} records
      </option>
      {records.toReversed().map((id) => (
        <option key={id} value={id}>
          {state.trajectories.some((t) => t.id === id) ? "Current" : "Retired"} ·{" "}
          {new Date(m!.started.get(id)!).toLocaleString()} · {id.slice(0, 8)}
        </option>
      ))}
    </select>
  ) : (
    focus && record && (
      <button className="btn small time-back" onClick={() => go(paths.trajectory(record))}>
        ‹ <Mark state={state} name={focus} id={record} size="xs" /> {focus}
      </button>
    )
  );
}

function HandoffStatus({ g, m, names }: Pick<TimeToolsProps, "g" | "m" | "names">) {
  if (!m) return null;

  return (
    <>
      {names?.length === 2 && g && !g.handoffs.length && m.handoffStatus !== "loading" && (
        <b role="status">
          {m.handoffStatus === "unavailable" ? "Handoff history unavailable" : "No direct handoffs in sample"}
        </b>
      )}
      {m.handoffSince ? (
        <b title="Sampled by send time. Older sends delivered later may be missing.">
          Sends sampled from {new Date(m.handoffSince).toLocaleDateString([], { month: "short", day: "numeric" })} ·{" "}
          {hm(m.handoffSince, true)}
        </b>
      ) : null}
    </>
  );
}

function TimeControls({ g, range, windowKey }: Pick<TimeToolsProps, "g" | "range" | "windowKey">) {
  return (
    <div className="time-controls" role="group" aria-label="Time controls">
      {g && g.lanes.length > 5 && (
        <select
          aria-label="Agent lanes"
          title="Agents per page"
          value={laneChoice()}
          onChange={(e) => setParam("lanes", e.target.value === "4" ? null : e.target.value)}
        >
          <option value="4">4 lanes</option>
          <option value="8">8 lanes</option>
          <option value="12">12 lanes</option>
          <option value="all">All lanes</option>
        </select>
      )}
      <div className="time-presets">
        {WINDOWS.slice(0, 3).map((option) => (
          <button
            key={option.key}
            aria-pressed={!range && windowKey === option.key}
            onClick={() => timeRoute({ range: option.key, selection: null })}
          >
            {option.key}
          </button>
        ))}
      </div>
      <button
        className="btn small"
        disabled={!g}
        title="Drag across tracks to zoom and select · Shift-drag to select without zoom"
        onClick={() => g && selectInterval(rangeOf(g.from, g.to), true, true)}
      >
        Select window
      </button>
      <select
        aria-label="Time window"
        value={range ? "custom" : windowKey}
        onChange={(e) => timeRoute({ range: e.target.value, selection: null })}
      >
        {WINDOWS.map((w) => (
          <option key={w.key} value={w.key}>
            {w.label}
          </option>
        ))}
        {range && (
          <option value="custom" disabled>
            Custom range
          </option>
        )}
      </select>
    </div>
  );
}

function TimeTools({
  history,
  state,
  focus,
  g,
  m,
  wall,
  live,
  range,
  windowKey,
  events,
  moment,
  names,
}: TimeToolsProps) {
  return (
    <>
      <header className="time-head">
        <div className="time-location">
          <h1 className="time-title">Time</h1>
          <FocusRecord {...{ focus, m, state }} />
          <h1 className="time-project" title={state.cwd}>
            {state.cwd.split("/").filter(Boolean).at(-1) || "Time"}
          </h1>
          {history}
        </div>
        <div className="time-options">
          {m && g && <LaneFinder {...{ state, m, g, names }} />}
          {names && (
            <button
              className="btn small time-show-all"
              title={names.join(", ")}
              onClick={() => setParam("names", null)}
            >
              Show all
            </button>
          )}
          <button
            className="btn small time-clock"
            aria-pressed={wall}
            onClick={() => setParam("clock", wall ? null : "wall")}
          >
            Wall clock
          </button>
          {g && <CommitTime range={g} />}
          <TimeJumps events={events} moment={moment} />
        </div>
      </header>
      <nav className="score time-overview" aria-label="Time">
        <Time state={state} names={names} here windowKey={windowKey} onPick={(ref, at) => showEvent(at, ref.entry)} />
      </nav>
      <div className="time-tools">
        {g && <TimeExtent g={g} />}
        <HandoffStatus {...{ g, m, names }} />
        {!live && m && <b>Last fact {clock(iso(m.last))}</b>}
        <TimeControls {...{ g, range, windowKey }} />
      </div>
    </>
  );
}
type PlotProps = {
  g: Geometry;
  m: Model;
  state: HostState;
  controls: Controls;
  focus: Props["focus"];
  selected?: Entry | undefined;
  moment?: number | undefined;
  selection?: Range | null | undefined;
  range: Range | null;
  here?: boolean | undefined;
  live: boolean;
};
function selectedEntry(g: Geometry, m: Model, focus: Props["focus"], entry: Props["entry"], moment: Props["moment"]) {
  const target = entry && focus && g.index.has(focus) ? m.own.get(focus)?.find((e) => e.id === entry) : undefined;
  return target && target.at >= g.from && target.at <= g.to && (moment === undefined || target.at === moment)
    ? target
    : undefined;
}

function ScoreContents({
  g,
  m,
  state,
  box,
  range,
  here,
  live,
  focus,
  entry,
  onPick,
  selection,
  moment,
}: Props & {
  g: Geometry;
  m: Model;
  range: Range | null;
  live: boolean;
  box: React.RefObject<HTMLDivElement | null>;
}) {
  const { ref, start, end } = useWindow<HTMLDivElement>(g.full ? g.lanes.length : 0);
  const drawn = useMemo(() => laneWindow(g, start, end), [g, start, end]);
  const controls = useScoreControls(m, drawn, box, onPick);
  const [hoverLane, hover] = useState<string | null>(null);
  const { cross } = controls;
  const { plot, gutter, height } = g;
  const at = controls.hit?.keys ? controls.hit.at : crossTime(g, cross);
  const selected = selectedEntry(g, m, focus, entry, moment);
  // The plot reads live roster data only for marks. Keep dense SVG layers
  // memoized through unrelated state updates between score refreshes.
  const marks = useMarkRoster(state);
  const props = { g: drawn, m, state: marks, controls, focus, selected, range, here, live, moment, selection };
  return (
    <>
      {g.full && <LaneNames g={drawn} state={marks} list={ref} m={m} hover={hover} />}
      <ScorePlot {...props} hoverLane={hoverLane} />
      {at !== null && inPlot(cross, plot) && (
        <span className="time-cross" style={{ left: `clamp(7ch, ${gutter + cross}px, 100% - 7ch)`, top: height }}>
          {g.full ? (
            <time dateTime={iso(at)}>
              {hm(at, true)}.{iso(at).slice(20, 23)}
            </time>
          ) : (
            <When at={iso(at)} />
          )}
        </span>
      )}
      <ScoreTip {...props} onPick={onPick} />
    </>
  );
}
function useScoreGeometry(
  m: Model | null,
  size: Size,
  now: number,
  full: boolean,
  range: Range | null,
  duration: number,
  wall: boolean,
  names?: string[],
) {
  const present = m ? Math.max(now, m.last) : 0;
  const from = range?.from,
    to = range?.to;
  const nameKey = names?.join(",");
  const g = useMemo(
    () => m && scoreGeometry(m, size, present, full, range, duration, wall, names),
    [m, size, present, full, from, to, duration, wall, nameKey],
  );
  return g;
}
function scoreBrush(range: Range | null, window: (typeof WINDOWS)[number], present: number) {
  return range ?? (window === DEFAULT_WINDOW ? null : { from: present - window.duration, to: present });
}
function laneChoice() {
  const choice = new URLSearchParams(location.search).get("lanes");
  return choice && ["8", "12", "all"].includes(choice) ? choice : "4";
}
type ScoreData = ReturnType<typeof useScoreData>;
function defaultView({ full = false, names, selection }: Props, params: URLSearchParams) {
  return (
    full &&
    !params.has("range") &&
    !params.has("at") &&
    !params.has("moment") &&
    !params.has("commit") &&
    !names &&
    !selection
  );
}
function useInitialWindow(props: Props, params: URLSearchParams, range: Range | null, { m, ready, now }: ScoreData) {
  // Start with the full day on quiet workspaces. If the initial day is dense,
  // zoom once, without changing a shared window, playhead or Git deep link.
  const initial = useRef(defaultView(props, params));
  useEffect(() => {
    if (!initial.current || !ready || !m) return;
    initial.current = false;
    if (
      !params.has("range") &&
      !range &&
      !props.moment &&
      m.ticks.length > 60 &&
      m.ticks.some((e) => e.at > now - HOUR && e.kind !== "edit")
    )
      timeRoute({ range: "1h" }, true);
  }, [m, ready, now, range, props.moment]);
}

function includeSender(visible: string[], g: Geometry, props: Props) {
  const delivery = g.handoffs.find(
    (h) => h.lane === props.focus && h.record.id === props.entry && h.at === props.moment,
  );
  if (delivery && visible.includes(delivery.lane) && g.index.has(delivery.from) && !visible.includes(delivery.from))
    visible.push(delivery.from);
}

function useLanePage(
  props: Props,
  params: URLSearchParams,
  g: Geometry | null,
  m: Model | null,
  duration: number,
  wall: boolean,
) {
  // Paging is local to the chart. The rail, interval evidence, failure jumps
  // and inspector always see the entire requested window and set of agents.
  const pageSize = laneChoice() === "all" ? Number.MAX_SAFE_INTEGER : Number(laneChoice());
  const count = Math.max(0, (g?.lanes.length ?? 1) - 1);
  const pageCount = Math.ceil(count / pageSize);
  const anchor = [pageSize, props.focus, props.entry, props.moment, params.get("range"), params.get("names")].join("/");
  const [manual, setManual] = useState<{ anchor: string; page: number }>();
  const focused = props.focus ? (g?.index.get(props.focus) ?? 0) : 0;
  const page = Math.min(pageCount - 1, manual?.anchor === anchor ? manual.page : Math.floor(focused / pageSize));
  const paged = !!props.full && pageCount > 1;
  const offset = Math.max(0, page * pageSize);
  const chart = useMemo(() => {
    if (!paged || !g || !m) return g;
    const visible = g.lanes.slice(offset, Math.min(count, offset + pageSize)).map((l) => l.key);
    // Keep the exact sender on the recipient's page. A manual page turn always wins.
    includeSender(visible, g, props);
    return scoreGeometry(m, g.size, g.present, true, g, duration, wall, visible);
  }, [g, m, count, paged, page, offset, duration, wall, props.focus, props.entry, props.moment]);
  const move = (page: number) => setManual({ anchor, page });
  return { chart, paged, move, page, pageSize, count, offset, pageCount };
}

function LanePager({ chart, page, pageSize, count, offset, pageCount, move }: ReturnType<typeof useLanePage>) {
  const extra = chart && chart.lanes.length - 1 > Math.min(pageSize, count - offset);
  const pageLabel = `${offset + 1}–${Math.min(count, offset + pageSize)} of ${count}${extra ? " +1" : ""}`;

  return (
    <div className="time-pager" role="group" aria-label="Agent lanes">
      <button aria-label="Previous agents" disabled={page <= 0} onClick={() => move(page - 1)}>
        ‹
      </button>
      <button
        title="Show all agent lanes"
        aria-label={`${pageLabel} · Show all agent lanes`}
        onClick={() => setParam("lanes", "all")}
      >
        {chart && chart.gutter < 135 ? `${page + 1}/${pageCount}` : pageLabel}
      </button>
      <button aria-label="Next agents" disabled={page + 1 >= pageCount} onClick={() => move(page + 1)}>
        ›
      </button>
    </div>
  );
}

function ScoreFailure({ full, data, unavailable }: { full: boolean; data: ScoreData; unavailable: boolean }) {
  if (!unavailable) return null;
  const { live, m, retry, retrying } = data;
  return (
    <div className="time-retry" role="status">
      {!live
        ? m
          ? "Offline · previous read"
          : "Activity unavailable offline"
        : full
          ? m
            ? "Refresh failed · showing previous read"
            : "Couldn’t load this window"
          : "Strip unavailable"}
      {live && (
        <button className="btn small" onClick={retry} disabled={retrying}>
          {retrying ? "Retrying…" : full ? "Retry" : "Retry strip"}
        </button>
      )}
    </div>
  );
}
function ScoreStatus({
  m,
  unavailable,
  full,
  ready,
  g,
}: {
  m: Model | null;
  unavailable: boolean;
  full: boolean;
  ready: boolean;
  g: Geometry | null;
}) {
  return (
    <>
      {!m && !unavailable && full && (
        <div className="time-quiet" role="status">
          Reading activity…
        </div>
      )}
      {!full && ready && g && m && !hasActivity(g, m) && (
        <span className="time-strip-empty" role="status">
          No activity in 24h
        </span>
      )}
    </>
  );
}
type TimePlotProps = {
  props: Props;
  g: Geometry | null;
  paging: ReturnType<typeof useLanePage>;
  data: ScoreData;
  range: Range | null;
  window: typeof DEFAULT_WINDOW;
  unavailable: boolean;
};
function ScorePage({ props, g, paging, data, range, window }: TimePlotProps) {
  const { chart } = paging;
  const { m, box, live, ready } = data;
  return (
    chart &&
    g &&
    m &&
    (ready || props.full) && (
      <ScoreContents
        key={ready ? "current" : "stale"}
        {...props}
        g={chart}
        m={m}
        box={box}
        range={scoreBrush(range, window, g.present)}
        live={live && ready}
      />
    )
  );
}

function TimePlot(input: TimePlotProps) {
  const { props, g, paging, data, unavailable } = input;
  const { full = false } = props;
  const { paged } = paging;
  const { m, box, ready, error } = data;
  const className = full ? "time-full" : "time-plot";
  const failure = <ScoreFailure {...{ full, data, unavailable }} />;
  return (
    <>
      {full && failure}
      <div
        className={className}
        ref={box}
        data-stale={!ready || undefined}
        aria-busy={!ready && !unavailable}
        inert={full && error && !!m}
      >
        {!full && failure}
        <ScoreStatus {...{ m, unavailable, full, ready, g }} />
        {paged && <LanePager {...paging} />}
        <ScorePage {...input} />
      </div>
    </>
  );
}
function Time(props: Props) {
  const { state, full = false, names } = props;
  const params = new URLSearchParams(location.search);
  const range = parseRange(params.get("range"));

  const window = timeWindow(props.windowKey ?? params.get("range"));
  const duration = full ? window.duration : DEFAULT_WINDOW.duration;
  const wall = full && params.get("clock") === "wall";
  const custom = full ? range : null;
  const data = useScoreData(state, full, custom, duration);
  const { size, m, now, live, every, ready, error } = data;
  useInitialWindow(props, params, range, data);
  const g = useScoreGeometry(m, size, now, full, custom, duration, wall, names);
  const paging = useLanePage(props, params, g, m, duration, wall);
  if (g) every.current = Math.max(1000, 1 / g.axis.k);
  const unavailable = error || (!live && !ready);
  const plot = <TimePlot {...{ props, g, paging, data, range, window, unavailable }} />;
  if (!full) return plot;
  return <TimeDashboard {...{ g, m, wall, live, range, ready, unavailable, plot, props }} windowKey={window.key} />;
}
// A sampled entry can be drawn even when there are no labeled events to inspect.
function hasActivity(g: Geometry, m: Model) {
  if (g.ticks.length || g.spans.length || g.handoffs.length) return true;
  return g.lanes.some(({ key }) => {
    const entries = m.own.get(key);
    const first = entries?.[firstFrom(entries, g.from)];
    return first && first.at <= g.to;
  });
}
// The rail tracks marks; the inspector adds work that overlaps a selection even
// when its start predates the brush. As on the plot, use the nearest recorded entry.
function activityEvents(g: Geometry | null, m: Model | null): TimeEvent[] {
  if (!g || !m) return [];
  const activity: TimeEvent[] = [...g.ticks, ...g.handoffs];
  for (const span of g.spans) {
    if (span.kind === "private") continue;
    const until = g.end(span.to);
    const entry = nearestEntry(m.own.get(span.lane) ?? [], until, g.x, g.x(until));
    activity.push({
      lane: span.lane,
      at: span.from,
      until,
      kind: span.kind,
      label: span.words,
      fact: span.words,
      ref: entry ? { entry } : undefined,
    });
  }
  return activity.sort((a, b) => a.at - b.at);
}
function useInspector({ moment, selection, entry }: Props) {
  const inspector = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moment || selection || !inspector.current) return;
    const node = inspector.current;
    const view = node.closest(".view");
    if (!view) return;
    const bounds = view.getBoundingClientRect();
    const bar = node.getBoundingClientRect();
    const top = view.querySelector(".time-browse")?.getBoundingClientRect().bottom ?? bounds.top;
    if (bar.top < top || bar.bottom + 145 > bounds.bottom) node.scrollIntoView({ block: "center" });
  }, [moment, entry, selection?.from]);
  return inspector;
}

function overviewHighlights(events: Tick[], preview: boolean) {
  const recent = preview ? events.findLast((e) => e.kind === "said" && e.ref) : undefined;
  const outcome = preview
    ? (events.findLast((e) => e.kind === "reply" && recent && e.lane === recent.ref?.lane && e.at >= recent.at) ??
      events.findLast((e) => e.kind === "reply") ??
      events.findLast((e) => e.kind === "wait"))
    : undefined;
  return { recent, outcome };
}

type DashboardData = {
  g: Geometry | null;
  m: Model | null;
  props: Props;
  live: boolean;
  activity: TimeEvent[];
  preview: boolean;
  chosen: TimeEvent | undefined;
  highlights: ReturnType<typeof overviewHighlights>;
};
function SelectedInterval({
  g,
  m,
  selection,
  live,
  names,
}: Pick<DashboardData, "g" | "m" | "live"> & { selection: Range; names: Props["names"] }) {
  const ids = new Map(
    g?.lanes.flatMap((l) => (l.t && m?.holders.get(l.key)?.length === 1 ? [[l.key, l.t.id] as const] : [])),
  );

  return (
    <Interval
      range={selection}
      entries={m?.entries ?? []}
      ids={ids}
      combined={g?.lanes.some((l) => l.t && !ids.has(l.key)) ?? false}
      ready={live}
      names={names}
    />
  );
}

function outcomeLabel(outcome: Tick, recent: Tick | undefined) {
  return outcome.kind === "reply" && recent && outcome.at < recent.at && outcome.lane === recent.ref?.lane
    ? "Earlier reply"
    : activityType(outcome);
}
function OverviewHighlights({ state, recent, outcome }: ReturnType<typeof overviewHighlights> & { state: HostState }) {
  return (
    <div className="time-highlights">
      {recent?.ref && (
        <button className="time-preview" onClick={() => showActivity(recent)}>
          <span className="label">Latest message · {hm(recent.at, true)}</span>
          <strong>
            <Mark state={state} name={recent.ref.lane} size="sm" /> {recent.ref.lane} · #{recent.ref.entry.seq}
          </strong>
          <span>{eventLabel(recent)}</span>
        </button>
      )}
      {outcome && (
        <button className="time-preview" data-kind={outcome.kind} onClick={() => showActivity(outcome)}>
          <span className="label">
            {outcomeLabel(outcome, recent)} · {hm(outcome.at, true)}
          </span>
          <strong>
            {outcome.lane && <Mark state={state} name={outcome.lane} size="sm" />} {outcome.lane || "Host"}
          </strong>
          <span>{eventLabel(outcome)}</span>
        </button>
      )}
    </div>
  );
}

function QuietWindow({ activity, g, m }: Pick<DashboardData, "activity" | "g" | "m">) {
  return (
    !g?.handoffs.length && (
      <div className="time-quiet">
        {activity.length ? (
          <button className="btn small" onClick={() => showActivity(activity.at(-1)!)}>
            Inspect latest · {activityType(activity.at(-1)!)} · {hm(activity.at(-1)!.at, true)} ›
          </button>
        ) : g && m && hasActivity(g, m) ? (
          "No labeled events in this window."
        ) : (
          "No activity in this window."
        )}
      </div>
    )
  );
}

function UnlinkedEvent({ unlinked }: { unlinked: TimeEvent }) {
  return (
    <div className="time-play">
      <span className="label">Playhead</span>
      <strong>{eventLabel(unlinked)}</strong>
      <span className="time-detail">{unlinked.fact}</span>
    </div>
  );
}

function isExchange(names: Props["names"], g: Geometry | null) {
  return names?.length === 2 && !!g?.handoffs.length;
}
function DashboardDetail({ g, m, props, live, activity, preview, chosen, highlights }: DashboardData) {
  const { selection, names, state } = props;
  if (selection) return <SelectedInterval {...{ g, m, selection, live, names }} />;
  if (preview && isExchange(names, g)) return null;
  if (preview)
    return highlights.recent?.ref || highlights.outcome ? (
      <OverviewHighlights state={state} {...highlights} />
    ) : (
      <QuietWindow {...{ activity, g, m }} />
    );
  return inspectEvent(chosen, props, m);
}
function inspectEvent(chosen: TimeEvent | undefined, props: Props, m: Model | null) {
  const { focus } = props;
  if (chosen && !chosen.ref && !chosen.record) return <UnlinkedEvent unlinked={chosen} />;
  return props.children?.(chosen, focus ? (m?.holders.get(focus) ?? []) : undefined);
}
function InspectBar({
  props,
  chosen,
  inspector,
}: Pick<DashboardData, "props" | "chosen"> & { inspector: ReturnType<typeof useInspector> }) {
  const { moment, names } = props;
  return (
    <div className="time-inspect-bar" ref={inspector}>
      <button
        className="time-return"
        onClick={() => {
          const view = inspector.current?.closest(".view");
          if (view?.querySelector(".time-browse")) view.scrollTop = 0;
          timeRoute({ at: null, moment: null, timeKind: null, handoffs: null });
        }}
      >
        ‹ Overview
      </button>
      {moment && (
        <span>
          {chosen ? activityType(chosen) : "Moment"} · {hm(moment, true)}.{iso(moment).slice(20, 23)}
        </span>
      )}
      {props.focus && !names && <button onClick={() => setParam("names", props.focus!)}>Only {props.focus}</button>}
    </div>
  );
}

function useDashboard(props: Props, g: Geometry | null, m: Model | null, ready: boolean) {
  const { moment, selection } = props;
  const events = ready ? (g?.ticks ?? []) : [];
  const activity = useMemo(() => (ready ? activityEvents(g, m) : []), [ready, g, m]);
  const inspector = useInspector(props);
  const params = new URLSearchParams(location.search);
  const at = params.get("at"),
    kind = params.get("timeKind");
  const chosen = moment === undefined ? undefined : activity.find((e) => matchesActivity(e, moment, at, kind));
  const preview = !moment && !props.entry && !selection;
  const pair = props.names?.length === 2;
  const highlights = overviewHighlights(events, preview);
  const railPreview = pair ? undefined : (highlights.recent ?? highlights.outcome);
  return { events, activity, inspector, chosen, preview, highlights, pair, railPreview };
}

function DashboardTools({
  props,
  recent,
  ready,
  g,
  m,
  ...tools
}: Pick<TimeToolsProps, "history" | "g" | "m" | "wall" | "live" | "range" | "windowKey" | "events"> & {
  props: Props;
  recent: Tick | undefined;
  ready: boolean;
}) {
  const { state, names, moment } = props;
  return (
    <TimeTools
      state={state}
      focus={props.focus || names?.[0] || recent?.ref?.lane}
      g={ready ? g : null}
      m={ready ? m : null}
      {...tools}
      {...{ moment, names }}
    />
  );
}

function PanelHeader({
  props,
  chosen,
  preview,
  ready,
  g,
  inspector,
}: Pick<DashboardData, "props" | "chosen" | "preview" | "g"> & {
  ready: boolean;
  inspector: ReturnType<typeof useInspector>;
}) {
  const { state, names, selection } = props;
  return (
    <>
      {preview && ready && names?.length === 2 && g && <PairReadout state={state} pair={names} items={g.handoffs} />}
      {!selection && !preview && <InspectBar {...{ props, chosen, inspector }} />}
    </>
  );
}

function TimeDashboard({
  g,
  m,
  wall,
  live,
  range,
  ready,
  unavailable,
  plot,
  props,
  windowKey,
}: {
  g: Geometry | null;
  m: Model | null;
  wall: boolean;
  live: boolean;
  range: Range | null;
  ready: boolean;
  unavailable: boolean;
  plot: React.ReactNode;
  props: Props;
  windowKey: string;
}) {
  const { state, moment, selection = null } = props;
  const { events, activity, inspector, chosen, preview, highlights, pair, railPreview } = useDashboard(
    props,
    g,
    m,
    ready,
  );
  return (
    <section className="timeline-view">
      <DashboardTools
        history={
          <HistoryRail
            mailStatus={m?.handoffStatus}
            pair={pair}
            preview={railPreview}
            events={activity}
            {...{ state, moment, ready, unavailable }}
          />
        }
        {...{ props, recent: highlights.recent, ready, g, m, wall, live, range, windowKey, events }}
      />
      <div className="time-panel">
        {plot}
        <PanelHeader {...{ props, chosen, preview, ready, g, inspector }} />
        {ready && <DashboardDetail {...{ g, m, props, live, activity, preview, chosen, highlights }} />}
        {ready && g && props.focus && moment && !selection && (
          <Handoffs items={g.handoffs} state={state} lane={props.focus} entry={props.entry} moment={moment} />
        )}
        <TimeEvents events={activity} {...{ state, moment, selection }} />
      </div>
    </section>
  );
}
// The optional global strip; on a record its own lane is at full strength. Given names, it is a score
// of those agents and the human, for a place inside a view: no opener, the same marks, hover, click and drag.
export function Score({
  state,
  names,
  focus = null,
  entry = null,
}: {
  state: HostState;
  names?: string[] | undefined;
  focus?: string | null | undefined;
  entry?: string | null | undefined;
}) {
  return (
    <nav className="score" aria-label="Time" data-names={names ? "" : undefined}>
      {!names && (
        <button
          type="button"
          className="strip-time"
          onClick={() => go(`${paths.timeline()}?range=24h`)}
          title="Open Time · Team above, human messages below · Gold: waiting · Red: failure · Drag to inspect an interval"
        >
          24h
        </button>
      )}
      <Time state={state} names={names} focus={focus} entry={entry} />
    </nav>
  );
}

function ForkShares({
  entry,
  chosen,
  edited,
  saw,
  context,
}: {
  entry: Entry;
  chosen: StoredEntry;
  edited?: StackEdit | undefined;
  saw?: Inference | undefined;
  context: ReturnType<typeof contextOf> | undefined;
}) {
  const { lane } = entry;
  return (
    <dl className="time-shares">
      <dt>from</dt>
      <dd>
        {lane} #{entry.seq} · {entry.id}
      </dd>
      <dt>shares</dt>
      <dd>entries #0–#{entry.seq}</dd>
      <dt>stack</dt>
      <dd>
        version {chosen.stack_version_id}
        {edited
          ? ` (${edited.origin})${edited.base_seq >= 0 ? `, which stands for the stack through #${edited.base_seq}` : ""}`
          : ""}
        , then the entries through #{entry.seq}
      </dd>
      {saw && context && (
        <>
          <dt>context</dt>
          <dd>
            ≈ {tokens(context.used)} tokens at inference {saw.id}, the host's estimate
          </dd>
        </>
      )}
      <dt>not shared</dt>
      <dd>shells, running commands, watchers and terminals</dd>
    </dl>
  );
}

// The selected entry and what the human can do from it: fork there, open what the model saw, compare a stack edit.
function CompareStack({ edited }: { edited: StackEdit }) {
  const { before, after } = edited;
  return (
    <button
      className="btn small"
      disabled={!before || !after}
      title={after ? "" : "No inference has sent the edited stack yet"}
      onClick={() => setParam("panel", `compare:${before}:${after}`)}
    >
      Compare stack · inference {before ?? "?"} → {after ?? "?"}
    </button>
  );
}
function entrySummary(row: StoredEntry) {
  const calls = callsOf(assistantOf({ entries: [row] }));
  if (calls.length) return calls.map((call) => actionTitle(call)).join(" · ");
  const item = row.entry;
  if (item.type === "message" && item.message.role === "toolResult")
    return `${item.message.toolName} · ${item.message.isError ? "Error" : "Result"}`;
  const line = entryLine(row);
  const process = line.match(/^Host: Process (\d+) (stdout|stderr):/);
  if (process) return `Process ${process[1]} · ${process[2] === "stderr" ? "Error stream" : "Output"}`;
  return line || item.type.replaceAll("_", " ");
}

function Around({ lane, rows, chosen }: { lane: string; rows: StoredEntry[]; chosen: StoredEntry }) {
  const i = rows.indexOf(chosen);
  if (i < 0 || rows.length < 2) return null;
  const adjacent = [rows[i - 1], rows[i + 1]];
  return (
    <nav className="time-around" aria-label="Surrounding entries">
      {adjacent.map(
        (row, n) =>
          row && (
            <button
              key={row.entry.id}
              data-entry={row.entry.id}
              onClick={() => showEvent(Date.parse(row.entry.timestamp), { lane, id: row.entry.id }, "entry")}
            >
              <span>{n ? "Next →" : "← Previous"}</span>
              <time dateTime={row.entry.timestamp}>
                #{row.seq} · {hm(Date.parse(row.entry.timestamp), true)}
              </time>
              <strong>{entrySummary(row).slice(0, 180)}</strong>
            </button>
          ),
      )}
    </nav>
  );
}
function useEntryPreview(chosen: StoredEntry, mark: TimeEvent | undefined) {
  const excerpt = useMemo(() => entryLine(chosen).slice(0, 600), [chosen]);
  const caption = mark ? eventLabel(mark) : entrySummary(chosen);
  const detail = mark && !signal(mark) ? mark.fact : excerpt;
  const pin = Number(new URLSearchParams(location.search).get("moment"));
  const different = pin > 0 && pin !== Date.parse(chosen.entry.timestamp);
  return { caption, detail, different, handoff: mark?.kind === "handoff" };
}

function useStackHistory(source: string, lane: string, chosen: StoredEntry) {
  const [inferences, setInferences] = useState<Inference[]>([]);
  const [edits, setEdits] = useState<StackEdit[]>([]);
  useEffect(() => {
    let active = true;
    api.inferences(source).then(
      (rows) => active && setInferences(rows),
      () => {},
    );
    api.stackEdits(source).then(
      (rows) => active && setEdits(rows),
      () => {},
    );
    return () => {
      active = false;
    };
  }, [source]);
  const entry = { lane, seq: chosen.seq, id: chosen.entry.id, at: Date.parse(chosen.entry.timestamp) };
  const saw = inferences.findLast((i) => Date.parse(i.created_at) <= entry.at);
  const edited = edits.find((v) => v.id === chosen.stack_version_id);
  const context = saw && contextOf(saw.readings);

  return { entry, saw, edited, context };
}

function EntryEvidence({ mark, detail }: { mark: TimeEvent | undefined; detail: string }) {
  return (
    <details className="time-evidence" open={mark?.kind === "handoff"}>
      <summary>
        {mark?.kind === "handoff" ? "Message preview" : mark && !signal(mark) ? "Event details" : "Entry preview"}
      </summary>
      <p className="time-excerpt">{detail}</p>
    </details>
  );
}

function EntrySubject({
  state,
  source,
  entry,
  info,
  different,
  caption,
}: {
  state: HostState;
  source: string;
  entry: Entry;
  info: HostState["trajectories"][number] | undefined;
  different: boolean;
  caption: string;
}) {
  const { lane } = entry;
  return (
    <span className="time-detail">
      <span className="label">{!info ? "Retired record" : different ? "Nearest entry" : "Playhead"}</span>
      <span>{entryFact({ lane, entry })}</span>
      <strong className="time-subject">
        <Mark state={state} name={lane} id={source} size="sm" />
        {caption.slice(0, 82)}
        {caption.length > 82 && "…"}
      </strong>
    </span>
  );
}

function useForkEntry(source: string, entryId: string, current: boolean) {
  const [pending, setPending] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  async function fork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!live || !current || pending) return;
    const f = event.currentTarget;
    const field = (key: string) => (f.elements.namedItem(key) as HTMLInputElement).value;
    const name = field("name").trim();
    const beside = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "beside";
    setPending(true);
    try {
      if (
        !(await api.operation("fork", {
          name,
          from: source,
          entry: entryId,
          message: field("message"),
          ...forkOptions(field),
        }))
      )
        return;
      if (!f.isConnected) return;
      form.current?.hidePopover();
      if (beside) setParam("panel", `agent:${name}`);
      else go(paths.trajectory(name));
    } finally {
      setPending(false);
    }
  }

  return { form, live, pending, fork };
}

function forkOptions(field: (key: string) => string) {
  return {
    ...(field("model") && { model: field("model") }),
    ...(field("effort") && { effort: field("effort") }),
  };
}

function EntryForkForm({
  forkState,
  history,
  chosen,
  info,
  state,
}: {
  forkState: ReturnType<typeof useForkEntry>;
  history: ReturnType<typeof useStackHistory>;
  chosen: StoredEntry;
  info: HostState["trajectories"][number] | undefined;
  state: HostState;
}) {
  const { form, live, pending, fork } = forkState;
  const [open, setOpen] = useState(false);
  const models = useLaunchCatalog(open, state.modelRevision);
  const { entry, saw, edited, context } = history;
  const disabled = pending || !live || !info;
  return (
    <div popover="auto" id="timeline-fork" ref={form} onToggle={(e) => setOpen(e.newState === "open")}>
      <form className="form fork" onSubmit={fork}>
        <span className="label">Fork from this exact entry</span>
        <ForkShares entry={entry} chosen={chosen} edited={edited} saw={saw} context={context} />
        <p className="fact-line">
          The fork gets the history through #{entry.seq} and shares the working directory as it is now.
        </p>
        <ForkSharing id={info?.id} />
        <input name="name" placeholder="Name of the fork" required />
        <input name="message" className="words" placeholder="First message (optional)" />
        <ModelFields fork info={info} state={state} models={models} />
        <div className="row">
          <button className="btn primary" disabled={disabled}>
            Create the fork
          </button>
          <button className="btn" value="beside" disabled={disabled}>
            Create beside
          </button>
        </div>
      </form>
    </div>
  );
}

function Playhead({
  state,
  lane,
  source,
  entry: chosen,
  rows,
  mark,
}: {
  state: HostState;
  lane: string;
  source: string;
  entry: StoredEntry;
  rows: StoredEntry[];
  mark?: TimeEvent | undefined;
}) {
  const info = state.trajectories.find((t) => t.id === source);

  const { pick, focusComposer } = useContext(Workspace);
  const { caption, detail, different, handoff } = useEntryPreview(chosen, mark);
  const forkState = useForkEntry(source, chosen.entry.id, !!info);
  const { live, pending } = forkState;
  const history = useStackHistory(source, lane, chosen);
  const { entry, saw, edited } = history;
  return (
    <div className="time-play" data-entry={entry.id} data-kind={mark?.kind}>
      <EntrySubject {...{ state, source, entry, info, different, caption }} />
      <span className="time-acts">
        {info && (
          <button className="btn small" popoverTarget="timeline-fork" disabled={!live || pending}>
            Fork from #{entry.seq}
          </button>
        )}
        {saw && (
          <button className="btn small" onClick={() => setParam("panel", `stack:${saw.id}`)}>
            Context · inference {saw.id}
          </button>
        )}
        {edited && <CompareStack edited={edited} />}
        <button className="btn small" onClick={() => go(paths.trajectory(source, entry.id))}>
          Read in chat ↗
        </button>
        <button
          className="btn"
          onClick={() => {
            if (pick(`entry:${source}/${entry.id}`)) focusComposer?.();
            else api.showRefusal("Could not attach this moment to the draft.");
          }}
        >
          <span aria-hidden="true">＋</span>Attach moment
        </button>
      </span>
      {detail && (detail !== caption || caption.length > 82) && <EntryEvidence key={entry.id} {...{ mark, detail }} />}
      {!handoff && <Around lane={lane} rows={rows} chosen={chosen} />}
      <EntryForkForm {...{ forkState, history, chosen, info, state }} />
    </div>
  );
}

// The score's full view, for deep work: messages, labels and a playhead whose actions sit under the lanes.
export function TimelineView({ state }: { state: HostState }) {
  const params = new URLSearchParams(location.search);
  const [at, names] = [params.get("at"), params.get("names")];
  const [lane, entry] = at ? [at.slice(0, at.lastIndexOf("/")), at.slice(at.lastIndexOf("/") + 1)] : [null, null];
  const moment = Number(params.get("moment"));
  const valid = moment > 0 && moment <= 8640000000000000;
  return (
    <Time
      state={state}
      full
      names={names?.split(",")}
      focus={lane}
      entry={entry}
      moment={valid ? moment : undefined}
      selection={parseRange(params.get("selection"))}
      onPick={(ref, at) => showEvent(at, ref.entry)}
    >
      {(mark, holders) =>
        entry && lane ? (
          <ResolveMoment state={state} lane={lane} entry={entry} mark={mark} holders={holders} />
        ) : (
          <p className="time-play empty-play fact-line">
            {valid ? (
              <>
                <span className="label">Playhead</span>
                <time dateTime={iso(moment)}>
                  {day(moment)} · {hm(moment, true)}
                </time>
              </>
            ) : (
              "Select an event to inspect it."
            )}
          </p>
        )
      }
    </Time>
  );
}

function momentSources(
  state: HostState,
  lane: string,
  entry: string,
  mark: TimeEvent | undefined,
  holders: string[] | undefined,
) {
  const active = state.trajectories.find((t) => t.name === lane)?.id;
  const exact = deliverySource(mark, lane, entry);
  const ids =
    holders === undefined ? "" : exact ? (holders.includes(exact) ? exact : "") : holders.join(",") || active || "";
  return { ids, exact };
}

function deliverySource(mark: TimeEvent | undefined, lane: string, entry: string) {
  // A delivery identifies its exact receiver even when a retired name was reused.
  const exact =
    mark?.kind === "handoff" && mark.record?.id === entry && mark.record.lane === lane ? mark.receiver : undefined;
  return exact;
}

function useMomentPage(lane: string, entry: string, ids: string) {
  const key = `${lane}/${entry}/${ids}`;
  const [page, setPage] = useState<{ key: string; source: string; rows: StoredEntry[]; error?: string }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!ids) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function resolve() {
      let found: { source: string; rows: StoredEntry[] } | undefined;
      for (const source of ids.split(",")) {
        const rows = await api.entriesWindow(source, { around: entry }, 50, signal);
        if (signal.aborted) return;
        if (!rows.some((row) => row.entry.id === entry)) continue;
        if (found)
          return setPage({
            key,
            source: "",
            rows: [],
            error: "More than one record contains this entry. Choose a record in the header.",
          });
        found = { source, rows };
      }
      setPage(found ? { key, ...found } : { key, source: "", rows: [], error: "Entry unavailable" });
    }
    void resolve().catch(() => {
      if (!signal.aborted) setPage({ key, source: "", rows: [], error: "Couldn’t verify this entry." });
    });
    return () => controller.abort();
  }, [key, attempt]);
  const chosen = page?.key === key ? page.rows.find((row) => row.entry.id === entry) : undefined;
  return {
    page,
    chosen,
    error: page?.key === key ? page.error : undefined,
    reload: () => {
      setPage(undefined);
      retry((n) => n + 1);
    },
  };
}

function MomentStatus({
  ids,
  holders,
  error,
  reload,
}: {
  ids: string;
  holders: string[] | undefined;
  error: string | undefined;
  reload: () => void;
}) {
  return (
    <p className="time-play empty-play fact-line" role="status">
      {!ids ? (
        holders ? (
          "No matching record in this time range."
        ) : (
          "Checking the record…"
        )
      ) : error ? (
        <>
          {error}{" "}
          <button className="link" onClick={reload}>
            Retry
          </button>
        </>
      ) : (
        "Loading entry…"
      )}
    </p>
  );
}
function sharedEvent(holders: string[] | undefined, kind: string | null, mark: TimeEvent | undefined) {
  return holders && holders.length > 1 && kind !== "entry" && (mark || kind);
}
// Resolve a name-keyed mark against exact records. The host can return an
// unrelated tail for an unknown entry, so HTTP success alone proves nothing.
function ResolveMoment({
  state,
  lane,
  entry,
  mark,
  holders,
}: {
  state: HostState;
  lane: string;
  entry: string;
  mark: TimeEvent | undefined;
  holders: string[] | undefined;
}) {
  const { ids, exact } = momentSources(state, lane, entry, mark, holders);
  const { page, chosen, error, reload } = useMomentPage(lane, entry, ids);
  if (!page || !chosen) return <MomentStatus {...{ ids, holders, error, reload }} />;
  // For reused names, even a unique nearby entry is not proof of who
  // produced a sampled event. Never place that event above a fork or attach
  // action. Require an explicit move to the entry, even at the same instant.
  const kind = new URLSearchParams(location.search).get("timeKind");
  if (!exact && sharedEvent(holders, kind, mark)) {
    const current = state.trajectories.some((t) => t.id === page.source);
    return (
      <div className="time-play time-shared">
        <div className="time-detail">
          <span className="label">Shared name · event owner unknown</span>
          {mark && <strong>{eventLabel(mark)}</strong>}
        </div>
        <div className="time-detail">
          <span className="label">
            Nearby entry · {current ? "Current" : "Retired"} {lane} · #{chosen.seq}
          </span>
          <strong>{entrySummary(chosen).slice(0, 120)}</strong>
        </div>
        <button
          className="btn small"
          onClick={() => showEvent(Date.parse(chosen.entry.timestamp), { lane, id: entry }, "entry")}
        >
          Inspect entry #{chosen.seq}
        </button>
      </div>
    );
  }
  return (
    <Playhead
      key={page.source}
      state={state}
      source={page.source}
      lane={lane}
      entry={chosen}
      rows={page.rows}
      mark={kind === "entry" ? undefined : mark}
    />
  );
}
