// The score: under the top bar on every view, a thin lane per agent that worked in the span, in roster order, and one
// for the human. A lane is drawn only where its agent worked. Time is worked time: an idle stretch that would take more
// room than its break mark, the one from the last work to now included, is drawn as that mark, with its length.
// /timeline is its full view, the same lanes at full size, where messages, labels and the playhead are drawn as well;
// there the human can turn the breaks off to see wall-clock time.
import {
  useContext,
  useEffect,
  useMemo,
  memo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";
import { useWindow } from "./windowing.ts";
import { namedViewer } from "./identity.ts";
import * as api from "./api.ts";
import { clock, type HostState, type Inference, type Score as Read, type StackEdit, type StoredEntry } from "./api.ts";
import { age, contextOf, Live, tokens } from "./facts.ts";
import { KEYS, KeyHint } from "./keys.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { When } from "./shell.tsx";
import { ModelFields, useModels } from "./trajectory.tsx";
import { writeRoute, go, paths, setParam } from "./route.ts";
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
  kind: "wait" | "fail" | "fork" | "checkpoint" | "edit" | "said" | "host";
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
const ON_SCORE = new Set<Tick["kind"]>(["wait", "fail", "fork", "checkpoint"]);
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
const STEPS = [10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400].map((s) => s * 1000);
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
const hm = (t: number, seconds = false) =>
  new Date(t).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
    hour12: false,
  });
// A span or wait still open reaches the host as null and is drawn to the present edge.
const open = (t: number | null | undefined) => t ?? Infinity;

// What the score draws, keyed by lane: a trajectory's name, or HUMAN. The host sends the span already reduced to the
// strip's width, and again whenever what runs or waits changes.
function model(read: Read) {
  const ids = new Map(read.agents.map((t) => [t.id, t.name]));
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
  const edges: Edge[] = read.edges.map((e) => ({ ...e, end: e.at }));
  // Creation order, each agent under the one that forked or started it, as the rail lists them.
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
    kids.get(parent)?.forEach((t) => (lanes.push({ key: t.name, t, depth }), walk(t.id, depth + 1)));
  walk(null, 0);
  lanes.push({ key: HUMAN, depth: 0 });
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
  const byChild = new Map(edges.map((e) => [e.to, e]));
  return { lanes, spans, ticks, edges, byChild, own, last: read.last, working: read.working, gaps };
}

// What runs and what waits: the score is read again when any of it starts or ends, or an agent is added.
const moves = (state: HostState) =>
  [
    state.trajectories.length,
    ...state.trajectories.filter((t) => t.lifted).map((t) => t.id),
    ...state.trajectories.flatMap((t) => (t.inference?.stop_reason === null ? [t.inference.id] : [])),
    "c",
    ...state.commands.map((c) => c.id),
    "r",
    ...state.requests.map((r) => r.id),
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

const parseRange = (value: string | null) => {
  const [a, b] = (value ?? "").split("-").map(Number);
  return a !== undefined && b !== undefined && Number.isFinite(a) && Number.isFinite(b) && a < b
    ? { from: a, to: b }
    : null;
};
const rangeOf = (a: number, b: number) => `${Math.round(Math.min(a, b))}-${Math.round(Math.max(a, b))}`;
// A wheel moves the range in place: no history entry per step.
function replaceRange(value: string) {
  const url = new URL(location.href);
  url.searchParams.set("range", value);
  writeRoute(url, true);
  dispatchEvent(new Event("route"));
}

type Props = {
  state: HostState;
  full?: boolean;
  names?: string[] | undefined;
  focus?: string | null | undefined;
  entry?: string | null | undefined;
  here?: boolean | undefined;
  onPick?: (ref: Ref) => void;
};

type Size = { w: number; h: number; s1: number; s2: number; s3: number; s4: number; s6: number };
type Range = NonNullable<ReturnType<typeof parseRange>>;
type Model = ReturnType<typeof model>;

function scoreGutter(size: Size, full: boolean) {
  return full ? (size.w < 560 ? Math.min(size.s6 * 3, Math.floor(size.w * 0.3)) : size.s6 * 5) : 0;
}
function strongLane(full: boolean, focus: Props["focus"], key: string) {
  return full || !focus || key === focus || key === HUMAN;
}
function useScoreData(state: HostState, full: boolean, range: Range | null, duration: number) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, s1: 4, s2: 8, s3: 12, s4: 16, s6: 32 });
  const width = Math.max(1, size.w - scoreGutter(size, full));
  const [read, setRead] = useState<Read | null>(null);
  const moved = moves(state);
  const live = useContext(Live);
  const [now, setNow] = useState(Date.now());
  const from = range?.from,
    to = range?.to;
  // Movement queues one trailing refresh, but must not invalidate an in-flight
  // result: continuous activity could otherwise starve the strip of updates.
  const flight = useRef<{ busy: boolean; pending?: () => void }>({ busy: false });
  const request = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!live || !size.w) return;
    const slot = flight.current;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      slot.busy = true;
      const span = from !== undefined && to !== undefined ? { from, to } : { from: Date.now() - duration };
      try {
        const next = await api.score(span, width, size.s2);
        if (current) {
          setRead(next);
          setNow(Date.now());
        }
      } catch {
        // Keep the last successfully read score while the host is unavailable.
      } finally {
        slot.busy = false;
        const pending = slot.pending;
        delete slot.pending;
        if (pending) pending();
        else if (current && from === undefined) timer = setTimeout(schedule, 30_000);
      }
    };
    function schedule() {
      clearTimeout(timer);
      if (slot.busy) slot.pending = schedule;
      else void refresh();
    }
    request.current = schedule;
    return () => {
      current = false;
      request.current = null;
      delete slot.pending;
      clearTimeout(timer);
    };
  }, [from, to, duration, width, size.w, size.s2, live]);
  useEffect(() => request.current?.(), [from, to, duration, width, size.w, size.s2, live, moved]);
  const m = useMemo(() => read && model(read), [read]);
  // The present edge moves while something works, and only as often as it moves a pixel.
  const every = useRef(1000);
  const working = Boolean(m && m.working);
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

  return { box, size, m, now, live, every };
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
  const height = full ? axisH + n * s6 : size.h;
  const index = new Map(lanes.map((lane, i) => [lane.key, i]));
  // The same lanes at two sizes: a lane pitch each in the full view, sharing the strip's height on the score.
  const pitch = full ? s6 : Math.min(s3, size.h / n);
  const yLane = (key: string) => (height + (full ? axisH : 0)) / 2 + (index.get(key)! - (n - 1) / 2) * pitch;
  const axis = scale(from, to, wall ? [] : m.gaps, plot, (label) => label.length * CHAR + 2 * s3, s1 / 2);
  const x = axis.x;
  const top = full ? axisH - s1 : 0;
  const shown = ticks.filter((t) => (full ? true : ON_SCORE.has(t.kind) && (t.kind !== "wait" || t.open)));
  const marks = shown.filter((t) => t.ref || t.kind === "checkpoint");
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
    ticksByLane: Map.groupBy(shown, (t) => t.lane),
    waits: shown.filter((t) => t.kind === "wait"),
    first: 0,
    offset: 0,
    canvasHeight: height,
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
  const offset = first ? g.axisH + first * g.size.s6 : 0;
  const canvasHeight = g.axisH + end * g.size.s6 - offset;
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
  const tick = shown
    .filter((t) => (t.lane === null || t.lane === lane) && Math.abs(x(t.at) - px) <= s2)
    .sort(
      (p, q) => Math.abs(x(p.at) - px) - Math.abs(x(q.at) - px) || Number(p.lane === null) - Number(q.lane === null),
    )[0];
  if (tick) return { lane, at: tick.at, ref: tick.ref, tick, fact: tick.fact };
  if (px > x(present) + s2) return null;
  const list = m.own.get(lane) ?? [];
  const visible = list.slice(firstFrom(list, g.from), firstFrom(list, g.to + 1));
  const near = nearestEntry(visible, axis.time(px), x, px);
  if (!near) return null;
  const ref = { lane, entry: near };
  return { lane, at: near.at, ref, fact: entryFact(ref) };
}
function visibleHit(hit: (Hit & { keys?: boolean }) | null, g: Geometry) {
  return hit && g.index.has(hit.ref?.lane ?? hit.lane) && hit.at >= g.from && hit.at <= g.to ? hit : null;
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
  const [cross, setCross] = useState<number | null>(null);
  const [cursor, setCursor] = useState(-1);
  const [brush, setBrush] = useState<[number, number] | null>(null);
  const drag = useRef<{ x: number; to: number; moved: boolean } | null>(null);
  // A click's coordinates are whole pixels; the press keeps the fractional position the hover resolved from.
  const pressed = useRef<Hit | null>(null);
  const tip = useRef<HTMLParagraphElement>(null);
  const pick = (px: number, py: number) => pickAt(m, g, px, py);
  const local = (event: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return [event.clientX - r.left - gutter, event.clientY - r.top] as const;
  };
  function open(h: Hit | null) {
    if (!h?.ref) return;
    if (onPick) onPick(h.ref);
    else go(paths.trajectory(h.ref.lane, h.ref.entry.id));
  }
  const toHit = (t: Tick): Hit => ({ lane: t.lane ?? lanes[0]!.key, at: t.at, ref: t.ref, tick: t, fact: t.fact });
  function onKey(event: KeyboardEvent) {
    const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (move && marks.length) {
      event.preventDefault();
      const next =
        cursor < 0 ? (move > 0 ? 0 : marks.length - 1) : Math.min(marks.length - 1, Math.max(0, cursor + move));
      setCursor(next);
      const target = toHit(marks[next]!);
      revealMark(box.current!, g, target);
      setHit({ ...target, keys: true });
      setCross(x(marks[next]!.at));
    } else if (event.key === "Enter" && hit) open(hit);
    else if (event.key === "Escape") {
      setHit(null);
      setCross(null);
    }
  }
  function onWheel(event: WheelEvent) {
    if (!full) return;
    const [px] = local(event);
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const around = axis.time(px);
      const f = Math.exp(event.deltaY * 0.01);
      if ((to - from) * f > STEPS[0]!) replaceRange(rangeOf(around - (around - from) * f, around + (to - around) * f));
    } else if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      const shift = event.shiftKey ? event.deltaY : event.deltaX;
      replaceRange(rangeOf(axis.time(shift), axis.time(plot + shift)));
    }
  }
  function onPointerMove(event: PointerEvent) {
    const [px, py] = local(event);
    const d = drag.current;
    if (d && (d.moved || Math.abs(px - d.x) > s1)) {
      d.moved = true;
      d.to = Math.max(0, Math.min(plot, px));
      setHit(null);
      setCross(null);
      return setBrush([d.x, d.to]);
    }
    setCross(px);
    setHit(pick(px, py));
  }
  function onPointerUp() {
    const d = drag.current;
    if (d?.moved) {
      const value = rangeOf(axis.time(d.x), axis.time(d.to));
      if (full) setParam("range", value);
      else go(`${paths.timeline()}?range=${value}`);
    }
    setBrush(null);
    setTimeout(() => drag.current === d && (drag.current = null));
  }

  function onPointerCancel() {
    drag.current = null;
    pressed.current = null;
    setBrush(null);
    setCross(null);
    setHit(null);
  }
  function onPointerDown(event: PointerEvent) {
    const [px, py] = local(event);
    pressed.current = pick(px, py);
    if (event.button !== 0) return;
    drag.current = { x: px, to: 0, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onPointerLeave(event: PointerEvent) {
    setCross(null);
    if (!tip.current?.contains(event.relatedTarget as Node)) setHit(null);
  }
  return {
    hit,
    cross,
    brush,
    tip,
    setHit,
    onKey,
    onWheel,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onPointerDown,
    onPointerLeave,
    onClick: () => !drag.current?.moved && open(pressed.current),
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
  const place = (lane: string, at: number, text: string, kind: string, fit = Infinity) => {
    const chars = Math.min(text.length, Math.floor(fit / CHAR));
    if (chars < Math.min(text.length, 3)) return [];
    const label = chars < text.length ? `${text.slice(0, chars - 1)}…` : text;
    const w = label.length * CHAR;
    const lx = Math.max(0, Math.min(x(at), plot - w));
    const row = taken.get(lane) ?? [];
    if (row.some(([l, r]) => lx < r + s2 && lx + w > l - s2)) return [];
    row.push([lx, lx + w]);
    taken.set(lane, row);
    return [{ lane, x: lx, text: label, kind }];
  };
  const marked = [
    ...new Set([
      play,
      hit?.tick && shown.includes(hit.tick) ? hit.tick : undefined,
      ...shown.filter((t) => t.kind === "fail" || t.kind === "edit" || (t.kind === "wait" && t.open)),
    ]),
  ].filter((t): t is Tick => Boolean(t && t.lane));
  return [
    ...marked.flatMap((t) => place(t.lane!, t.at, t.label, t.kind)),
    ...spans
      .filter((s) => s.kind === "command")
      .flatMap((s) => place(s.lane, s.from, s.words, "span", x(end(s.to)) - x(s.from))),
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
    size: { s1, s2, s3 },
  } = g;
  const strong = (key: string) => strongLane(g.full, focus, key);
  return shown.map((t, i) => {
    const tx = Math.round(x(end(t.at)));
    const cls = tickClass(t, strong);
    if (t.lane === null)
      return t.kind === "checkpoint" ? (
        <rect key={i} className={cls} x={tx - 1} y={top} width={2} height={s2} data-kind={t.kind} />
      ) : (
        <line key={i} className={cls} x1={tx + 0.5} x2={tx + 0.5} y1={top} y2={height} />
      );
    const ly = yLane(t.lane);
    if (t.kind === "fork") return <ForkMark key={i} g={g} t={t} tx={tx} ly={ly} cls={cls} state={state} />;
    if (t.kind === "said")
      return <circle key={i} className={cls} cx={tx} cy={ly} r={s1 / 2 + 0.5} data-kind={t.kind} />;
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
        y={ly - s3 / 2}
        width={2}
        height={s3}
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
  const { s3, s6 } = size;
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
    const every = STEPS.find((s) => s * axis.k >= 8 * CHAR + s3) ?? STEPS.at(-1)!;
    const stretches = [from, ...axis.breaks.flatMap((b) => [b.from, b.to]), to];
    for (let i = 0; i < stretches.length; i += 2)
      for (let t = round(stretches[i]!, every); t <= stretches[i + 1]!; t += every) grid.push(t);
  }
  const seconds = grid.length > 1 && grid[1]! - grid[0]! < 60000;
  const stretchEnd = (t: number) => {
    const b = axis.breaks.find((b) => b.from >= t);
    return b ? b.x : plot;
  };

  return (
    <>
      {grid.map((t) => (
        <g key={t} className="t-grid">
          <line x1={x(t) + 0.5} x2={x(t) + 0.5} y1={top} y2={height} />
          {x(t) + 4 + 8 * CHAR < stretchEnd(t) && (
            <text x={x(t) + 4} y={axisH - s3}>
              {hm(t, seconds)}
            </text>
          )}
        </g>
      ))}
      {full &&
        lanes
          .slice(g.first ? 0 : 1)
          .map(
            (l) =>
              l.depth === 0 && (
                <line
                  key={l.key}
                  className="t-group"
                  x1={0}
                  x2={plot}
                  y1={yLane(l.key) - s6 / 2 + 0.5}
                  y2={yLane(l.key) - s6 / 2 + 0.5}
                />
              ),
          )}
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
  const few = m.edges.length <= index.size;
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
function ScorePlot({ g, m, state, controls, focus, selected, range, here, live }: PlotProps) {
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
  const { hit, onKey, onWheel, setHit } = controls;
  const labels = placeLabels(g, selected, hit);
  const brushRange =
    !full && here && range && range.from < g.to && range.to > g.from
      ? { from: Math.max(g.from, range.from), to: Math.min(g.to, range.to) }
      : null;
  return (
    <svg
      className="time-svg"
      width={plot}
      height={canvasHeight}
      viewBox={full ? `0 ${offset} ${plot} ${canvasHeight}` : undefined}
      style={full ? { marginTop: offset } : undefined}
      tabIndex={0}
      role="group"
      aria-label={full ? "Lanes" : "The score — last 24 hours"}
      data-from={g.from}
      data-to={g.to}
      onKeyDown={onKey}
      onBlur={() => setHit(null)}
      onWheel={onWheel}
      onPointerDown={controls.onPointerDown}
      onPointerMove={controls.onPointerMove}
      onPointerLeave={controls.onPointerLeave}
      onPointerUp={controls.onPointerUp}
      onPointerCancel={controls.onPointerCancel}
      onClick={controls.onClick}
    >
      <AxisLines g={g} />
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
      <TickMarks g={g} state={state} focus={focus} />
      {labels.map((l, i) => (
        <text key={i} className={`t-label t-label-${l.kind}`} x={l.x} y={yLane(l.lane) - s2}>
          {l.text}
        </text>
      ))}
      <PlotOverlays {...{ g, m, selected, controls, live }} />
    </svg>
  );
}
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
      {selected && <line className="t-play" x1={x(selected.at)} x2={x(selected.at)} y1={top} y2={height} />}
      {cross !== null && cross >= 0 && cross <= plot && (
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
            .map((s) => [s.lane, s.words]),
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
function crossTime(g: Geometry, cross: number | null) {
  return cross !== null && cross >= 0 && cross <= g.plot ? g.axis.time(cross) : null;
}
function ScoreTip({ g, controls, state, onPick }: PlotProps & { onPick: Props["onPick"] }) {
  const { hit, tip, setHit, cross } = controls;
  const {
    end,
    full,
    size,
    gutter,
    x,
    yLane,
    size: { s2, s3, s4 },
  } = g;
  const at = crossTime(g, cross);
  const doing = activityAt(g, at);
  return (
    hit && (
      <p
        ref={tip}
        className="time-tip"
        role="status"
        data-entry={hit.ref?.entry.id}
        data-agent={hit.ref?.lane}
        onPointerLeave={() => setHit(null)}
        style={{
          left: Math.max(0, Math.min(gutter + x(end(hit.at)) - s3, size.w - 360)),
          top: (full ? (hit.ref ? yLane(hit.ref.lane) : yLane(hit.lane)) + s3 : size.h) + s2 + (full ? 0 : s4),
        }}
      >
        <span>{hit.fact}</span>
        <ActivityRows doing={doing} state={state} />
        {hit.keys && (
          <span className="t-keys">
            <KeyHint of={KEYS.score.marks} />
            <KeyHint of={onPick ? { ...KEYS.score.open, does: "sets the playhead" } : KEYS.score.open} />
            <KeyHint of={KEYS.score.clear} />
          </span>
        )}
      </p>
    )
  );
}
const LaneNames = memo(function LaneNames({
  g,
  state,
  list,
}: {
  g: Geometry;
  state: HostState;
  list: React.RefObject<HTMLDivElement | null>;
}) {
  const {
    gutter,
    axisH,
    lanes,
    size: { s1, s6 },
  } = g;
  return (
    <div className="time-names" style={{ width: gutter, height: g.height, paddingTop: axisH }}>
      <div ref={list} role="list" aria-label="Timeline lanes" style={{ marginTop: g.first * s6 }}>
        {lanes.map(({ key, t, depth }) => (
          <div
            key={key}
            className="time-name"
            role="listitem"
            aria-posinset={g.index.get(key)! + 1}
            aria-setsize={g.index.size}
            data-top={depth === 0 || undefined}
            style={{ height: s6 }}
            title={t ? key : humanLane()}
          >
            {t ? <Mark state={state} name={key} size="xs" /> : <span className="t-you" />}
            <span style={{ paddingInlineStart: Math.min(3, depth) * s1 }}>{t ? key : humanLane()}</span>
          </div>
        ))}
      </div>
    </div>
  );
});
function TimeTools({
  g,
  m,
  wall,
  live,
  range,
  windowKey,
}: {
  g: Geometry | null;
  m: Model | null;
  wall: boolean;
  live: boolean;
  range: Range | null;
  windowKey: string;
}) {
  return (
    <div className="time-tools">
      <div className="time-controls" role="group" aria-label="Time controls">
        <select
          aria-label="Time window"
          value={range ? "custom" : windowKey}
          onChange={(e) => setParam("range", e.target.value === DEFAULT_WINDOW.key ? null : e.target.value)}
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
        <button className="btn" aria-pressed={wall} onClick={() => setParam("clock", wall ? null : "wall")}>
          Wall clock
        </button>
      </div>
      <p className="time-extent">
        {g && (
          <>
            <time dateTime={iso(g.from)}>{new Date(g.from).toLocaleString()}</time>
            {" – "}
            <time dateTime={iso(g.to)}>{new Date(g.to).toLocaleString()}</time>
          </>
        )}
        {!live && m && <b>Last fact {clock(iso(m.last))}</b>}
      </p>
    </div>
  );
}
type PlotProps = {
  g: Geometry;
  m: Model;
  state: HostState;
  controls: Controls;
  focus: Props["focus"];
  selected?: Entry | undefined;
  range: Range | null;
  here?: boolean | undefined;
  live: boolean;
};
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
  const { cross } = controls;
  const { axis, plot, gutter, height } = g;
  const selected =
    entry && focus ? m.own.get(focus)?.find((e) => e.id === entry && e.at >= g.from && e.at <= g.to) : undefined;
  const props = { g: drawn, m, state, controls, focus, selected, range, here, live };
  return (
    <>
      {g.full && <LaneNames g={drawn} state={state} list={ref} />}
      <ScorePlot {...props} />
      {cross !== null && cross >= 0 && cross <= plot && (
        <span className="time-cross" style={{ left: `clamp(6ch, ${gutter + cross}px, 100% - 6ch)`, top: height }}>
          <When at={iso(axis.time(cross))} />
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
function Time(props: Props) {
  const { state, full = false, names } = props;
  const params = new URLSearchParams(location.search);
  const range = parseRange(params.get("range"));
  const window = timeWindow(params.get("range"));
  const duration = full ? window.duration : DEFAULT_WINDOW.duration;
  const wall = full && params.get("clock") === "wall";
  const custom = full ? range : null;
  const { box, size, m, now, live, every } = useScoreData(state, full, custom, duration);
  const g = useScoreGeometry(m, size, now, full, custom, duration, wall, names);
  const className = full ? "time-full" : "time-plot";
  if (g) every.current = Math.max(1000, 1 / g.axis.k);
  return (
    <>
      {full && <TimeTools g={g} m={m} wall={wall} live={live} range={range} windowKey={window.key} />}
      <div className={className} ref={box}>
        {g && m && (
          <ScoreContents {...props} g={g} m={m} box={box} range={scoreBrush(range, window, g.present)} live={live} />
        )}
      </div>
    </>
  );
}
// The strip under the top bar on every view; on a record its own lane is at full strength. Given names, it is a score
// of those agents and the human, for a place inside a view: no opener, the same marks, hover, click and drag.
export function Score({
  state,
  names,
  focus = null,
  entry = null,
  here = false,
}: {
  state: HostState;
  names?: string[] | undefined;
  focus?: string | null | undefined;
  entry?: string | null | undefined;
  here?: boolean | undefined;
}) {
  return (
    <nav className="score" aria-label="Time" data-names={names ? "" : undefined}>
      <Time state={state} names={names} focus={focus} entry={entry} here={here} />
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
function Playhead({ state, lane, entry: chosen }: { state: HostState; lane: string; entry: StoredEntry }) {
  const info = state.trajectories.find((t) => t.name === lane);
  const form = useRef<HTMLDivElement>(null);
  const [models, loadModels] = useModels();
  const live = useContext(Live);
  const [inferences, setInferences] = useState<Inference[]>([]);
  const [edits, setEdits] = useState<StackEdit[]>([]);
  useEffect(() => {
    api.inferences(lane).then(setInferences, () => setInferences([]));
    api.stackEdits(lane).then(setEdits, () => setEdits([]));
  }, [lane]);
  const entry = { lane, seq: chosen.seq, id: chosen.entry.id, at: Date.parse(chosen.entry.timestamp) };
  const saw = inferences.findLast((i) => Date.parse(i.created_at) <= entry.at);
  const edited = edits.find((v) => v.id === chosen.stack_version_id);
  const context = saw && contextOf(saw.readings);

  async function fork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = event.currentTarget;
    const field = (key: string) => (f.elements.namedItem(key) as HTMLInputElement).value;
    const name = field("name").trim();
    const beside = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "beside";
    if (
      !(await api.operation("fork", {
        name,
        from: lane,
        entry: entry.id,
        message: field("message"),
        ...(field("model") && { model: field("model") }),
        ...(field("effort") && { effort: field("effort") }),
      }))
    )
      return;
    form.current?.hidePopover();
    if (beside) setParam("panel", `agent:${name}`);
    else go(paths.trajectory(name));
  }

  return (
    <div className="time-play" data-entry={entry.id}>
      <span className="label">Playhead</span>
      <span className="fact-line">{entryFact({ lane, entry })}</span>
      <span className="time-acts">
        <button className="btn small" popoverTarget="timeline-fork" disabled={!live}>
          Fork from #{entry.seq}
        </button>
        {saw && (
          <button className="btn small" onClick={() => setParam("panel", `stack:${saw.id}`)}>
            Context · inference {saw.id}
          </button>
        )}
        {edited && <CompareStack edited={edited} />}
        <button className="btn small" onClick={() => go(paths.trajectory(lane, entry.id))}>
          Read in the record
        </button>
      </span>
      <div popover="auto" id="timeline-fork" ref={form} onToggle={(e) => e.newState === "open" && loadModels()}>
        <form className="form fork" onSubmit={fork}>
          <span className="label">Fork from this exact entry</span>
          <ForkShares entry={entry} chosen={chosen} edited={edited} saw={saw} context={context} />
          <p className="fact-line">
            The fork gets the history through #{entry.seq} and shares the working directory as it is now.
          </p>
          <input name="name" placeholder="Name of the fork" required />
          <input name="message" className="words" placeholder="First message (optional)" />
          <ModelFields {...(info ? { info } : {})} fallback={state.model} models={models} />
          <div className="row">
            <button className="btn primary">Create the fork</button>
            <button className="btn" value="beside">
              Create beside
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// The score's full view, for deep work: messages, labels and a playhead whose actions sit under the lanes.
export function TimelineView({ state }: { state: HostState }) {
  const params = new URLSearchParams(location.search);
  const [at, names] = [params.get("at"), params.get("names")];
  const [lane, entry] = at ? [at.slice(0, at.lastIndexOf("/")), at.slice(at.lastIndexOf("/") + 1)] : [null, null];
  const [chosen, setChosen] = useState<StoredEntry | null>(null);
  useEffect(() => {
    if (!lane || !entry) return;
    let active = true;
    api.entriesWindow(lane, { around: entry }).then(
      (list) => {
        if (active) setChosen(list.find((e) => e.entry.id === entry) ?? null);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [lane, entry]);
  return (
    <section className="timeline-view">
      <header className="viewhead">
        <div className="titles">
          <h1>Time</h1>
        </div>
      </header>
      <div className="time-panel">
        <Time
          state={state}
          full
          names={names?.split(",")}
          focus={lane}
          entry={entry}
          onPick={(ref) => setParam("at", `${ref.lane}/${ref.entry.id}`)}
        />
        {chosen && chosen.entry.id === entry && lane ? (
          <Playhead state={state} lane={lane} entry={chosen} />
        ) : (
          <p className="time-play empty-play fact-line">No playhead</p>
        )}
      </div>
    </section>
  );
}
