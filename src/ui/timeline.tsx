// The score: under the top bar on every view, a thin lane per agent in roster order and one for the human. A lane is
// drawn only where its agent worked. When the lanes would sit closer than the lane pitch, each top-level agent's lane
// carries its whole team. Time is worked time: an idle stretch that would take more room than its break mark, the one
// from the last work to now included, is drawn as that mark, with its length. /timeline is its full view, with
// a lane for every agent, where messages, labels and the playhead are drawn as well; there the human can turn the
// breaks off to see wall-clock time.
import { useContext, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";
import * as api from "./api.ts";
import { clock, type HostState, type Inference, type Score as Read, type StackEdit, type StoredEntry } from "./api.ts";
import { lastVisit } from "./attention.ts";
import { age, contextOf, indexOf, Live, tokens, topOf } from "./facts.ts";
import { KEYS, KeyHint } from "./keys.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { When } from "./shell.tsx";
import { ModelFields, useModels } from "./trajectory.tsx";
import { go, paths, setParam } from "./route.ts";
import "./timeline.css";

type Entry = Read["entries"][number];
type Ref = { lane: string; entry: Entry };
type Span = { lane: string; from: number; to: number; kind: "work" | "command" | "background" | "private"; words: string };
type Tick = {
  lane: string | null;
  at: number;
  kind: "wait" | "fail" | "fork" | "checkpoint" | "edit" | "said" | "host";
  open?: boolean;
  until?: number;
  from?: string;
  ref?: Ref;
  label: string;
  fact: string;
};
type Edge = { kind: "fork" | "start"; from: string; to: string; at: number; end: number };
type Hit = { lane: string; at: number; ref?: Ref; tick?: Tick; fact: string };
type Gap = { from: number; to: number };

const HUMAN = "human";
const ON_SCORE = new Set<Tick["kind"]>(["wait", "fail", "fork", "checkpoint"]);
const CHAR = 6.7;
const iso = (t: number) => new Date(t).toISOString();
const STEPS = [10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400].map((s) => s * 1000);
const local = (t: number) => new Date(t).getTimezoneOffset() * 60000;
const round = (t: number, step: number) => Math.ceil((t - local(t)) / step) * step + local(t);
// The first entry at or after t in a list ordered by time.
function firstFrom(list: Entry[], t: number) {
  let [lo, hi] = [0, list.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].at < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
const hm = (t: number, seconds = false) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined, hour12: false });
// A span or wait still open reaches the host as null and is drawn to the present edge.
const open = (t: number | null | undefined) => t ?? Infinity;

// What the score draws, keyed by lane: a trajectory's name, or HUMAN. The host sends the span already reduced to the
// strip's width; what happened since is added from the state as it changes (see useLive).
function model(read: Read, live: { agents: Read["agents"]; spans: Span[]; ticks: Tick[] }) {
  const known = new Set(read.agents.map((t) => t.id));
  const agents = [...read.agents, ...live.agents.filter((t) => !known.has(t.id))];
  const ids = new Map(agents.map((t) => [t.id, t.name]));
  const own = new Map<string, Entry[]>(agents.map((t) => [t.name, []]));
  for (const e of read.entries) own.get(e.lane)?.push(e);
  const spans: Span[] = [...read.runs.map((r) => ({ lane: r.lane, kind: r.kind, from: r.from, to: open(r.to), words: r.count > 1 ? `${r.words} · ${r.count} runs` : r.words })), ...live.spans];
  const ticks: Tick[] = [
    ...read.marks.map((m) => ({
      lane: m.lane,
      kind: m.kind as Tick["kind"],
      at: m.at,
      open: m.open,
      until: m.until === undefined ? undefined : open(m.until),
      from: m.from,
      ref: m.entry && { lane: m.entry.lane, entry: m.entry },
      label: m.label,
      fact: m.count > 1 ? `${m.fact} · ${m.count - 1} more here` : m.fact,
    })),
    ...live.ticks,
  ].sort((a, b) => a.at - b.at);
  const edges: Edge[] = read.edges.map((e) => ({ ...e, end: e.at }));
  // Creation order, each agent under the one that forked or started it, as the rail lists them.
  const kids = new Map<string | null, Read["agents"]>();
  for (const t of agents) {
    const up = t.parent_id ?? t.started_by;
    const key = up && ids.has(up) ? up : null;
    kids.set(key, [...(kids.get(key) ?? []), t]);
  }
  const lanes: { key: string; t?: Read["agents"][number]; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => kids.get(parent)?.forEach((t) => (lanes.push({ key: t.name, t, depth }), walk(t.id, depth + 1)));
  walk(null, 0);
  lanes.push({ key: HUMAN, t: undefined, depth: 0 });
  const last = Math.max(read.last, ...live.spans.map((s) => s.from), ...live.ticks.map((t) => t.at));
  // Idle: no work or command running and no recorded fact. The last gap reaches the present.
  const busy = [...spans.filter((s) => s.kind === "work" || s.kind === "command").map((s) => [s.from, s.to]), ...[...read.entries, ...ticks].map((e) => [e.at, e.at])].sort((a, b) => a[0] - b[0]);
  const gaps: Gap[] = [];
  let reach = read.from;
  for (const [from, to] of busy) {
    if (from > reach) gaps.push({ from: reach, to: from });
    reach = Math.max(reach, to);
  }
  gaps.push({ from: reach, to: Infinity });
  return { lanes, spans, ticks, edges, own, start: read.from, last, working: read.working || live.spans.some((s) => s.to === Infinity), gaps };
}

// What happened since the score was read, from the host state as it changes: work and commands that run now, what
// ended since, and the failures and asks that came.
function useLive(state: HostState, since: number) {
  const seen = useRef<{ since: number; inferences: Map<string, NonNullable<HostState["trajectories"][number]["inference"]>>; commands: Map<number, HostState["commands"][number]>; spans: Span[]; ticks: Tick[] }>(null);
  if (seen.current?.since !== since) seen.current = { since, inferences: new Map(), commands: new Map(), spans: [], ticks: [] };
  const log = seen.current;
  const now = Date.now();
  for (const t of state.trajectories) {
    const was = log.inferences.get(t.name);
    if (was && was.id !== t.inference?.id) log.spans.push({ lane: t.name, kind: "work", from: Date.parse(was.created_at), to: Date.parse(t.last_entry_at ?? iso(now)), words: "inferring" });
    if (was && t.inference?.id === was.id && t.inference.stop_reason !== null) {
      log.spans.push({ lane: t.name, kind: "work", from: Date.parse(was.created_at), to: Date.parse(t.last_entry_at ?? iso(now)), words: "inferring" });
      if (t.inference.stop_reason === "error") log.ticks.push({ lane: t.name, kind: "fail", at: Date.parse(t.inference.created_at), label: "inference failed", fact: `inference ${t.inference.id} · ${t.name} · failed: ${t.inference.error}` });
    }
    if (t.inference && t.inference.stop_reason === null && Date.parse(t.inference.created_at) >= since) log.inferences.set(t.name, t.inference);
    else log.inferences.delete(t.name);
  }
  const running = new Set(state.commands.map((c) => c.id));
  for (const [id, c] of log.commands)
    if (!running.has(id)) {
      log.spans.push({ lane: c.trajectory, kind: c.background ? "background" : "command", from: Date.parse(c.queued_at), to: now, words: c.command.split("\n")[0] });
      log.commands.delete(id);
    }
  for (const c of state.commands) if (Date.parse(c.queued_at) >= since) log.commands.set(c.id, c);
  const spans = [
    ...log.spans,
    ...[...log.inferences].map(([lane, i]) => ({ lane, kind: "work" as const, from: Date.parse(i.created_at), to: Infinity, words: "inferring" })),
    ...[...log.commands.values()].map((c) => ({ lane: c.trajectory, kind: c.background ? ("background" as const) : ("command" as const), from: Date.parse(c.queued_at), to: Infinity, words: c.command.split("\n")[0] })),
  ];
  const asks = state.requests
    .filter((r) => r.sender && Date.parse(r.created_at) >= since)
    .map((r) => ({ lane: r.sender, kind: "wait" as const, at: Date.parse(r.created_at), open: true, until: Infinity, label: `${r.sender} asks you`, fact: `request ${r.id} · ${r.sender} asks you · “${r.body.split("\n")[0]}” · open` }));
  const { byName } = indexOf(state);
  const agents = state.trajectories
    .filter((t) => Date.parse(t.created_at) >= since)
    .map((t) => ({ id: t.id, name: t.name, parent_id: byName.get(t.parent ?? "")?.id ?? null, started_by: byName.get(t.started_by ?? "")?.id ?? null, created_at: t.created_at }));
  const forks = agents.filter((t) => t.parent_id).map((t) => ({ lane: t.name, kind: "fork" as const, at: Date.parse(t.created_at), from: byName.get(t.name)!.parent!, label: `fork of ${byName.get(t.name)!.parent}`, fact: `fork · ${t.name} forked from ${byName.get(t.name)!.parent}` }));
  return { agents, spans, ticks: [...log.ticks, ...asks, ...forks] };
}

// What the record prints for an entry, as one line of host facts.
const entryFact = ({ lane, entry: e }: Ref) => `${lane} #${e.seq} · ${clock(iso(e.at))}`;

// The x of a time on an axis of worked time over [from, to] in a given width. The longest idle stretch becomes a break
// of the given width while drawing it to scale would take more room than that; then the next longest, and so on. Each
// stretch of work between them takes at least the least width work is drawn with.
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
    if ((g.to - g.from) * (rest / live) <= w || rest - w <= least * (breaks.length + 2) || label === "idle 0s") break;
    breaks.push({ ...g, label, w, x: 0 });
    live -= g.to - g.from;
    rest -= w;
  }
  breaks.sort((a, b) => a.from - b.from);
  const bounds = [from, ...breaks.flatMap((b) => [b.from, b.to]), to];
  const stretches = breaks.length ? bounds.flatMap((t, i) => (i % 2 ? [] : [{ from: t, to: bounds[i + 1], pad: bounds[i + 1] > t || (i > 0 && i < bounds.length - 2) ? least : 0 }])) : [{ from, to, pad: 0 }];
  const k = (rest - stretches.reduce((sum, s) => sum + s.pad, 0)) / live;
  const pieces: (Gap & { x: number; w: number; idle: boolean })[] = [];
  let px = 0;
  stretches.forEach((s, i) => {
    pieces.push({ from: s.from, to: s.to, x: px, w: (s.to - s.from) * k + s.pad, idle: false });
    px += pieces.at(-1)!.w;
    const b = breaks[i];
    if (b) (pieces.push({ from: b.from, to: b.to, x: (b.x = px), w: b.w, idle: true }), (px += b.w));
  });
  const x = (t: number) => {
    const p = pieces.findLast((p) => p.from < t || (p.from === t && !p.idle)) ?? pieces[0];
    if (t > p.to) return p.x + p.w + (t - p.to) * k;
    if (t < p.from) return p.x + (t - p.from) * k;
    return p.x + (p.to > p.from ? ((t - p.from) / (p.to - p.from)) * p.w : 0);
  };
  const time = (q: number) => {
    const p = pieces.findLast((p) => p.x <= q) ?? pieces[0];
    if (q > p.x + p.w) return p.to + (q - p.x - p.w) / k;
    if (q < p.x) return p.from + (q - p.x) / k;
    return p.from + (p.w ? ((q - p.x) / p.w) * (p.to - p.from) : 0);
  };
  return { x, time, breaks, k };
}

const parseRange = (value: string | null) => {
  const [a, b] = (value ?? "").split("-").map(Number);
  return a < b ? { from: a, to: b } : null;
};
const rangeOf = (a: number, b: number) => `${Math.round(Math.min(a, b))}-${Math.round(Math.max(a, b))}`;
// A wheel moves the range in place: no history entry per step.
function replaceRange(value: string) {
  const url = new URL(location.href);
  url.searchParams.set("range", value);
  history.replaceState(null, "", url.pathname + url.search);
  dispatchEvent(new Event("route"));
}

type Props = { state: HostState; full?: boolean; names?: string[]; focus?: string | null; entry?: string | null; here?: boolean; onPick?: (ref: Ref) => void };

function Time({ state, full, names, focus = null, entry = null, here, onPick }: Props) {
  const live = useContext(Live);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, s1: 4, s2: 8, s3: 12, s4: 16, s6: 32 });
  const [hit, setHit] = useState<(Hit & { keys?: boolean }) | null>(null);
  const [cross, setCross] = useState<number | null>(null);
  const [cursor, setCursor] = useState(-1);
  const [brush, setBrush] = useState<[number, number] | null>(null);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  // A click's coordinates are whole pixels; the press keeps the fractional position the hover resolved from.
  const pressed = useRef<Hit | null>(null);
  const tip = useRef<HTMLParagraphElement>(null);
  // The span is the one asked for, else the time since the human last looked, else the whole history.
  const params = new URLSearchParams(location.search);
  const range = parseRange(params.get("range"));
  const span = full && range ? range : { from: lastVisit ? Date.parse(lastVisit) : undefined, to: undefined };
  const width = Math.max(1, size.w - (full ? (size.w < 560 ? size.s6 : size.s6 * 5) : 0));
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    if (!size.w) return;
    let current = true;
    api.score(span, width, size.s2).then((next) => current && (setRead(next), setNow(Date.now())), () => {});
    return () => void (current = false);
  }, [span.from, span.to, width, size.s2]);
  const added = useLive(state, read && !(full && range) ? read.to : Infinity);
  const m = read && model(read, added);
  // The present edge moves only while something works, and only as often as it moves a pixel.
  const [now, setNow] = useState(Date.now());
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
      setSize({ w: element.clientWidth, h: element.clientHeight, s1: token("--s1"), s2: token("--s2"), s3: token("--s3"), s4: token("--s4"), s6: token("--s6") });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  if (!read || !m) return <div className={full ? "time-full" : "time-plot"} ref={box} />;
  const { s1, s2, s3, s4, s6 } = size;
  const wall = full && params.get("clock") === "wall";
  const present = live ? Math.max(now, m.last) : m.last;
  const own = m.own;
  const end = (t: number) => Math.min(t, present);

  // On the strip, when the lanes would sit closer than the lane pitch, each top-level agent's lane carries the marks of
  // its whole team. A score for a set of agents keeps a lane for each of them and the human's.
  const keep = names && new Set([...names, HUMAN]);
  const busy = m.lanes.filter((l) => l.t && (!keep || keep.has(l.key)));
  const team = !full && !keep && size.h / (busy.length + 1) < s2;
  const { byName } = indexOf(state);
  const lanesOf = new Map<string, string>();
  const topName = (name: string) => {
    const t = byName.get(name);
    return (t && topOf(state, t)?.name) ?? name;
  };
  for (const l of m.lanes) if (l.t) lanesOf.set(l.key, team ? topName(l.key) : l.key);
  const laneOf = (name: string) => lanesOf.get(name) ?? name;
  const used = new Set(busy.map((l) => laneOf(l.key)));
  const lanes = [...m.lanes.filter((l) => l.t && used.has(l.key)).map((l) => ({ ...l, depth: team ? 0 : l.depth })), m.lanes.at(-1)!];
  const kept = (lane: string | null) => !keep || lane === null || keep.has(lane);
  const spans = m.spans.filter((s) => kept(s.lane));
  const ticks = m.ticks.filter((t) => (t.lane === HUMAN ? kept(t.ref?.lane ?? null) : kept(t.lane)));

  const worked = present - m.start - m.gaps.reduce((sum, g) => sum + Math.max(0, Math.min(g.to, present) - g.from), 0);
  const step = STEPS.find((s) => s * 4 >= (wall ? present - m.start : worked)) ?? STEPS.at(-1)!;
  const from = full && range ? range.from : m.start;
  const to = full && range ? range.to : full ? round(present + 1, step) : present;
  const gutter = full ? (size.w < 560 ? s6 : s6 * 5) : 0;
  const plot = Math.max(1, size.w - gutter);
  const axisH = s6 - s1;
  const n = lanes.length;
  const height = full ? axisH + n * s6 : size.h;
  const index = new Map(lanes.map((lane, i) => [lane.key, i]));
  const pitch = Math.min(s3, size.h / n);
  const yLane = (key: string) => (full ? axisH + index.get(key)! * s6 + s6 / 2 : size.h / 2 + (index.get(key)! - (n - 1) / 2) * pitch);
  const y = (name: string) => yLane(laneOf(name));
  const axis = scale(from, to, wall ? [] : m.gaps, plot, (label) => label.length * CHAR + 2 * s3, s1 / 2);
  const x = axis.x;
  every.current = Math.max(1000, 1 / axis.k);
  const top = full ? axisH - s1 : 0;
  const shown = ticks.filter((t) => (full ? true : ON_SCORE.has(t.kind) && (t.kind !== "wait" || t.open)));
  const marks = shown.filter((t) => t.ref || t.kind === "checkpoint");
  const selected = entry && focus ? own.get(focus)?.find((e) => e.id === entry) : undefined;
  const strong = (key: string) => full || !focus || key === laneOf(focus) || key === HUMAN;
  const touches = (e: Edge, lane: string | undefined) => lane !== undefined && (e.from === lane || e.to === lane);

  // One resolver for hover, click and keys: the nearest mark on the nearest lane, else that lane's nearest entry.
  function pick(px: number, py: number): Hit | null {
    const lane = lanes.reduce((best, l) => (Math.abs(yLane(l.key) - py) < Math.abs(yLane(best.key) - py) ? l : best)).key;
    const tick = shown
      .filter((t) => (t.lane === null || laneOf(t.lane) === lane) && Math.abs(x(t.at) - px) <= s2)
      .sort((p, q) => Math.abs(x(p.at) - px) - Math.abs(x(q.at) - px) || Number(p.lane === null) - Number(q.lane === null))[0];
    if (tick) return { lane, at: tick.at, ref: tick.ref, tick, fact: tick.fact };
    if (px > x(present) + s2) return null;
    let near: Ref | undefined;
    for (const [name, list] of own) {
      if (laneOf(name) !== lane || !list.length || !kept(name)) continue;
      const i = firstFrom(list, axis.time(px));
      for (const e of [list[i - 1], list[i]])
        if (e && (!near || Math.abs(x(e.at) - px) < Math.abs(x(near.entry.at) - px))) near = { lane: name, entry: e };
    }
    return near ? { lane, at: near.entry.at, ref: near, fact: entryFact(near) } : null;
  }
  const local = (event: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return [event.clientX - r.left - gutter, event.clientY - r.top];
  };
  function open(h: Hit | null) {
    if (!h?.ref) return;
    if (onPick) onPick(h.ref);
    else go(paths.trajectory(h.ref.lane, h.ref.entry.id));
  }
  const toHit = (t: Tick): Hit => ({ lane: t.lane ? laneOf(t.lane) : lanes[0].key, at: t.at, ref: t.ref, tick: t, fact: t.fact });
  function onKey(event: KeyboardEvent) {
    const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (move && marks.length) {
      event.preventDefault();
      const next = cursor < 0 ? (move > 0 ? 0 : marks.length - 1) : Math.min(marks.length - 1, Math.max(0, cursor + move));
      setCursor(next);
      setHit({ ...toHit(marks[next]), keys: true });
      setCross(x(marks[next].at));
    } else if (event.key === "Enter" && hit) open(hit);
    else if (event.key === "Escape") (setHit(null), setCross(null));
  }
  function onWheel(event: WheelEvent) {
    if (!full) return;
    const [px] = local(event);
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const around = axis.time(px);
      const f = Math.exp(event.deltaY * 0.01);
      if ((to - from) * f > STEPS[0]) replaceRange(rangeOf(around - (around - from) * f, around + (to - around) * f));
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
      setHit(null);
      setCross(null);
      return setBrush([d.x, Math.max(0, Math.min(plot, px))]);
    }
    setCross(px);
    setHit(pick(px, py));
  }
  function onPointerUp() {
    const d = drag.current;
    if (d?.moved && brush) {
      const value = rangeOf(axis.time(brush[0]), axis.time(brush[1]));
      if (full) setParam("range", value);
      else go(`${paths.timeline()}?range=${value}`);
    }
    setBrush(null);
    setTimeout(() => (drag.current = null));
  }

  const hovered = hit && !hit.keys ? (hit.ref?.lane ?? hit.lane) : undefined;
  const few = m.edges.length <= lanes.length;
  const edges = m.edges.filter((e) => kept(e.from) && kept(e.to) && ((full && few) || touches(e, hovered)));
  const labels = (() => {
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
      taken.set(lane, [...row, [lx, lx + w]]);
      return [{ lane, x: lx, text: label, kind }];
    };
    const marked = [play, hit?.tick, ...shown.filter((t) => t.kind === "fail" || t.kind === "edit" || (t.kind === "wait" && t.open))].filter((t, i, list): t is Tick => Boolean(t && t.lane && list.indexOf(t) === i));
    return [
      ...marked.flatMap((t) => place(laneOf(t.lane!), t.at, t.label, t.kind)),
      ...spans.filter((s) => s.kind === "command").flatMap((s) => place(laneOf(s.lane), s.from, s.words, "span", x(end(s.to)) - x(s.from))),
    ];
  })();

  // A lane's work as one path: the spans in its hue, joined where they touch.
  function workPath(key: string, kinds: Span["kind"][]) {
    const ly = yLane(key);
    const runs = spans
      .filter((s) => laneOf(s.lane) === key && kinds.includes(s.kind))
      .map((s) => [x(s.from), Math.max(x(end(s.to)), x(s.from) + s1 / 2)])
      .sort((a, b) => a[0] - b[0]);
    const joined: number[][] = [];
    for (const r of runs) {
      const prev = joined.at(-1);
      if (prev && r[0] <= prev[1] + 1) prev[1] = Math.max(prev[1], r[1]);
      else joined.push([...r]);
    }
    return joined.map(([a, b]) => `M${a} ${ly}H${b}`).join("");
  }

  const lane = (key: string, t?: Read["agents"][number]) => {
    const ly = yLane(key);
    const waits = shown.filter((w) => w.kind === "wait" && key === HUMAN);
    return (
      <g key={key} className={`t-lane${t ? "" : " t-human"}${strong(key) ? "" : " t-dim"}`} style={t ? agentStyle(state, key) : undefined} data-lane={key}>
        <path className="t-work" d={workPath(key, full ? ["work"] : ["work", "command", "private"])} />
        {full && <path className="t-command" d={workPath(key, ["command", "private"])} />}
        {full &&
          spans
            .filter((s) => laneOf(s.lane) === key && s.kind === "background")
            .map((s, j) => <line key={j} className="t-background" x1={x(s.from)} x2={x(end(s.to))} y1={ly + s2} y2={ly + s2} />)}
        {waits.map((w, j) => (
          <line key={j} className={`t-wait-line${w.open ? " t-open" : ""}`} x1={x(w.at)} x2={x(end(w.until!))} y1={ly} y2={ly} />
        ))}
      </g>
    );
  };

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
    for (let i = 0; i < stretches.length; i += 2) for (let t = round(stretches[i], every); t <= stretches[i + 1]; t += every) grid.push(t);
  }
  const seconds = grid.length > 1 && grid[1] - grid[0] < 60000;
  const stretchEnd = (t: number) => {
    const b = axis.breaks.find((b) => b.from >= t);
    return b ? b.x : plot;
  };

  const svg = (
    <svg
      className="time-svg"
      width={plot}
      height={height}
      tabIndex={0}
      role="group"
      aria-label={full ? "Lanes" : "The score"}
      data-lanes={team ? "team" : "agent"}
      onKeyDown={onKey}
      onBlur={() => setHit(null)}
      onWheel={onWheel}
      onPointerDown={(event) => {
        pressed.current = pick(...(local(event) as [number, number]));
        if (event.button !== 0) return;
        drag.current = { x: local(event)[0], moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={onPointerMove}
      onPointerLeave={(event) => {
        setCross(null);
        if (!tip.current?.contains(event.relatedTarget as Node)) setHit(null);
      }}
      onPointerUp={onPointerUp}
      onClick={() => !drag.current?.moved && open(pressed.current)}
    >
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
        lanes.slice(1).map((l) => l.depth === 0 && <line key={l.key} className="t-group" x1={0} x2={plot} y1={yLane(l.key) - s6 / 2 + 0.5} y2={yLane(l.key) - s6 / 2 + 0.5} />)}
      {breaks}
      {!full && here && range && <rect className="t-range" x={x(range.from)} y={0.5} width={Math.max(1, x(range.to) - x(range.from))} height={size.h - 1} />}
      {lanes.map((l) => lane(l.key, l.t))}
      {edges.map((e, i) => {
        const [x0, x1, y0, y1] = [x(e.at), x(end(e.end)), y(e.from), y(e.to)];
        const bend = Math.max(s3, Math.abs(x1 - x0) / 2);
        const on = touches(e, hovered) || touches(e, selected && focus ? focus : undefined);
        return <path key={i} className={`t-edge t-${e.kind}${on ? " t-on" : ""}`} style={e.kind === "fork" ? agentStyle(state, e.to) : undefined} d={`M${x0} ${y0} C${x0 + bend} ${y0} ${x1 - bend} ${y1} ${x1} ${y1}`} data-edge={e.kind} />;
      })}
      {shown.map((t, i) => {
        const tx = Math.round(x(end(t.at)));
        const cls = `t-mark t-${t.kind}${t.open ? " t-open" : ""}${t.lane && !strong(laneOf(t.lane)) ? " t-dim" : ""}`;
        if (t.lane === null) return t.kind === "checkpoint" ? <rect key={i} className={cls} x={tx - 1} y={top} width={2} height={s2} data-kind={t.kind} /> : <line key={i} className={cls} x1={tx + 0.5} x2={tx + 0.5} y1={top} y2={height} />;
        const ly = y(t.lane);
        if (t.kind === "fork") {
          if (full) return null;
          const py = index.has(laneOf(t.from!)) ? y(t.from!) : ly;
          const d = py === ly ? `M${tx} ${ly}q${s1} 0 ${s2} ${-s1}` : `M${tx} ${py}C${tx + s1} ${py} ${tx + s1} ${ly} ${tx + s2} ${ly}`;
          return <path key={i} className={cls} style={agentStyle(state, t.lane)} d={d} data-kind={t.kind} data-entry={t.ref?.entry.id} />;
        }
        if (t.kind === "said") return <circle key={i} className={cls} cx={tx} cy={ly} r={s1 / 2 + 0.5} data-kind={t.kind} />;
        if (t.kind === "edit") return <rect key={i} className={cls} x={tx - s1 / 2} y={ly - s1 / 2} width={s1} height={s1} data-kind={t.kind} data-entry={t.ref?.entry.id} />;
        return <rect key={i} className={cls} x={tx - 1} y={ly - s3 / 2} width={2} height={s3} data-kind={t.kind} data-entry={t.ref?.entry.id} />;
      })}
      {labels.map((l, i) => (
        <text key={i} className={`t-label t-label-${l.kind}`} x={l.x} y={yLane(l.lane) - s2}>
          {l.text}
        </text>
      ))}
      {selected && <line className="t-play" x1={x(selected.at)} x2={x(selected.at)} y1={top} y2={height} />}
      {cross !== null && cross >= 0 && cross <= plot && <line className="t-cross" x1={Math.round(cross) + 0.5} x2={Math.round(cross) + 0.5} y1={top} y2={height} />}
      {brush && <rect className="t-range t-brush" x={Math.min(...brush)} y={0.5} width={Math.abs(brush[1] - brush[0])} height={height - 1} />}
      <line className={`t-now${m.working && live ? " t-moving" : ""}`} x1={x(present) + 0.5} x2={x(present) + 0.5} y1={top} y2={height} />
    </svg>
  );
  const at = cross !== null && cross >= 0 && cross <= plot ? axis.time(cross) : null;
  const foot = at !== null && (
    <span className="time-cross" style={{ left: gutter + cross!, top: height }}>
      <When at={iso(at)} />
    </span>
  );
  // What each agent was doing under the crosshair, in words; the human's lane says who waits.
  const doing =
    at === null
      ? []
      : [
          ...new Map(
            spans
              .filter((s) => s.kind !== "private" && s.from <= at && at <= end(s.to))
              .sort((a, b) => Number(a.kind === "work") - Number(b.kind === "work"))
              .reverse()
              .map((s) => [s.lane, s.words]),
          ),
          ...ticks.filter((t) => t.kind === "wait" && t.at <= at && at <= end(t.until!)).map((t) => [HUMAN, t.label] as [string, string]),
        ];
  const tipped = hit && (
    <p
      ref={tip}
      className="time-tip"
      role="status"
      data-entry={hit.ref?.entry.id}
      data-agent={hit.ref?.lane}
      onPointerLeave={() => setHit(null)}
      style={{ left: Math.max(0, Math.min(gutter + x(end(hit.at)) - s3, size.w - 360)), top: (full ? (hit.ref ? y(hit.ref.lane) : yLane(hit.lane)) + s3 : size.h) + s2 + (full ? 0 : s4) }}
    >
      <span>{hit.fact}</span>
      {doing.length > 0 && (
        <span className="t-doing">
          {doing.map(([who, words]) => (
            <span key={who + words} className="t-doing-row">
              {who === HUMAN ? <span className="t-you" /> : <Mark state={state} name={who} size="xs" />}
              <span>{who === HUMAN ? "you" : who}</span>
              <span className="t-doing-words">{words}</span>
            </span>
          ))}
        </span>
      )}
      {hit.keys && (
        <span className="t-keys">
          <KeyHint of={KEYS.score.marks} />
          <KeyHint of={onPick ? { ...KEYS.score.open, does: "sets the playhead" } : KEYS.score.open} />
          <KeyHint of={KEYS.score.clear} />
        </span>
      )}
    </p>
  );

  if (!full)
    return (
      <>
        <div className="time-plot" ref={box}>
          {svg}
          {foot}
          {tipped}
        </div>
      </>
    );
  return (
    <>
      <div className="time-full" ref={box}>
        <div className="time-names" style={{ width: gutter, paddingTop: axisH }}>
          {lanes.map(({ key, t, depth }) => (
            <div key={key} className="time-name" data-top={depth === 0 || undefined} style={{ height: s6 }} title={t ? key : "you"}>
              {t ? <Mark state={state} name={key} size="xs" /> : <span className="t-you" />}
              {gutter > s6 && <span style={{ paddingLeft: depth * s2 }}>{t ? (t.parent_id ? `⑂ ${key}` : key) : "you"}</span>}
            </div>
          ))}
        </div>
        {svg}
        {foot}
        {tipped}
      </div>
      <p className="fact-line time-foot">
        <span>
          {clock(iso(from))} – {clock(iso(to))}
        </span>
        {!live && <b>last fact {clock(iso(m.last))}</b>}
        <button className="btn small" aria-pressed={wall} onClick={() => setParam("clock", wall ? null : "wall")}>
          Wall clock
        </button>
        {range && (
          <button className="btn small" onClick={() => setParam("range", null)}>
            Fit the session
          </button>
        )}
      </p>
    </>
  );
}

// The strip under the top bar on every view; on a record its own lane is at full strength. Given names, it is a score
// of those agents and the human, for a place inside a view: no opener, the same marks, hover, click and drag.
export function Score({ state, names, focus = null, entry = null, here = false }: { state: HostState; names?: string[]; focus?: string | null; entry?: string | null; here?: boolean }) {
  return (
    <nav className="score" aria-label="Time" data-names={names ? "" : undefined}>
      <Time state={state} names={names} focus={focus} entry={entry} here={here} />
    </nav>
  );
}

// The selected entry and what the human can do from it: fork there, open what the model saw, compare a stack edit.
function Playhead({ state, lane, entry: chosen }: { state: HostState; lane: string; entry: StoredEntry }) {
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
  const [before, after] = [edited?.before, edited?.after];
  const context = saw && contextOf(saw.readings);

  async function fork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = event.currentTarget;
    const field = (key: string) => (f.elements.namedItem(key) as HTMLInputElement).value;
    const name = field("name").trim();
    if (!(await api.operation("fork", { name, from: lane, entry: entry.id, message: field("message"), ...(field("model") && { model: field("model") }), ...(field("effort") && { effort: field("effort") }) }))) return;
    form.current?.hidePopover();
    go(paths.trajectory(name));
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
            What it saw · inference {saw.id}
          </button>
        )}
        {edited && (
          <button className="btn small" disabled={!before || !after} title={after ? "" : "No inference has sent the edited stack yet"} onClick={() => setParam("panel", `compare:${before}:${after}`)}>
            Compare stack · inference {before ?? "?"} → {after ?? "?"}
          </button>
        )}
        <button className="btn small" onClick={() => go(paths.trajectory(lane, entry.id))}>
          Read in the record
        </button>
      </span>
      <div popover="auto" id="timeline-fork" ref={form} onToggle={(e) => e.newState === "open" && loadModels()}>
        <form className="form fork" onSubmit={fork}>
          <span className="label">Fork from this exact entry</span>
          <dl className="time-shares">
            <dt>from</dt>
            <dd>
              {lane} #{entry.seq} · {entry.id}
            </dd>
            <dt>shares</dt>
            <dd>
              entries #0–#{entry.seq}
            </dd>
            <dt>stack</dt>
            <dd>
              version {chosen.stack_version_id}
              {edited ? ` (${edited.origin})${edited.base_seq >= 0 ? `, which stands for the stack through #${edited.base_seq}` : ""}` : ""}, then the entries through #{entry.seq}
            </dd>
            {saw && context && (
              <>
                <dt>context</dt>
                <dd>≈ {tokens(context.used)} tokens at inference {saw.id}, the host's estimate</dd>
              </>
            )}
            <dt>not shared</dt>
            <dd>shells, running commands, watchers and terminals</dd>
          </dl>
          <p className="fact-line">
            The fork gets the history through #{entry.seq} and shares the working directory as it is now.
          </p>
          <input name="name" placeholder="Name of the fork" required />
          <input name="message" className="words" placeholder="First message (optional)" />
          <ModelFields info={state.trajectories.find((t) => t.name === lane)} fallback={state.model} models={models} />
          <div className="row">
            <button className="btn primary">Create the fork</button>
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
    setChosen(null);
    if (lane && entry) api.entriesWindow(lane, { around: entry }).then((list) => setChosen(list.find((e) => e.entry.id === entry) ?? null), () => {});
  }, [lane, entry]);
  return (
    <section className="timeline-view">
      <header className="viewhead">
        <div className="titles">
          <h1>Time</h1>
        </div>
      </header>
      <div className="time-panel">
        <Time state={state} full names={names?.split(",")} focus={lane} entry={entry} onPick={(ref) => setParam("at", `${ref.lane}/${ref.entry.id}`)} />
        {chosen && lane ? <Playhead state={state} lane={lane} entry={chosen} /> : <p className="time-play empty-play fact-line">No playhead</p>}
      </div>
    </section>
  );
}
