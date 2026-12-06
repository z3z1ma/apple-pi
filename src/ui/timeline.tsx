// The time band: one lane per trajectory in roster order and one for the human, drawn from the host's timed
// records. A lane's thickness is the context its inferences sent; edges say who started, forked or wrote to whom.
import { useContext, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";
import * as api from "./api.ts";
import { clock, type HostState, type Timeline as Read } from "./api.ts";
import { elapsed, Live, tokens, useNow } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { go, paths, setParam } from "./route.ts";
import "./timeline.css";

type Size = "compact" | "medium" | "full";
type Entry = Read["entries"][number];
type At = { lane: string; seq: number };
type Point = { lane: string; at: number; seq: number | null; label: string; fact: string; target?: At };
type Mark = Point & { kind: "inference" | "command" | "edit" | "script" | "said" | "choice" | "request" | "private"; end?: number; queued?: number; background?: boolean; tone?: "fail" | "attn" | "run" | "done" };
type Edge = { kind: "fork" | "start" | "message"; from: string; to: string; at: number; end: number; fact: string; target: At };
type Bar = { at: number; label: string; fact: string };

const HUMAN = "human";
const ROW: Record<Size, number> = { compact: 14, medium: 34, full: 44 };
const THICK: Record<Size, number> = { compact: 6, medium: 8, full: 12 };
const AXIS: Record<Size, number> = { compact: 24, medium: 36, full: 36 };
const FOLDED = "apple-pi-time-folded";
const CHAR = 6.7;
const ms = (iso: string) => Date.parse(iso);
const words = (line: string) => `“${line}”`;
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400].map((s) => s * 1000);

// The host's records for the whole workspace, read again whenever the host reports a change of state or a new entry.
function useRead() {
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    let busy = false;
    let again = false;
    let gone = false;
    async function load() {
      if (busy) return void (again = true);
      busy = true;
      const next = await api.timeline().catch(() => null);
      busy = false;
      if (gone) return;
      if (next) setRead(next);
      if (again) {
        again = false;
        load();
      }
    }
    load();
    const off = api.onHostEvent((event) => event.type !== "partial" && load());
    return () => {
      gone = true;
      off();
    };
  }, []);
  return read;
}

// Everything the band draws, in host facts, keyed by lane: a trajectory's name, or HUMAN.
function model(read: Read, now: number) {
  const name = new Map(read.trajectories.map((t) => [t.id, t.name]));
  const who = (id: string | null) => (id ? name.get(id)! : "you");
  const laneOf = (id: string | null) => (id ? name.get(id)! : HUMAN);
  const entries = new Map<string, Entry[]>();
  for (const t of read.trajectories) entries.set(t.name, []);
  for (const e of read.entries) entries.get(name.get(e.trajectory_id)!)!.push(e);
  const byId = new Map(read.entries.map((e) => [`${e.trajectory_id}/${e.id}`, e]));
  const byCall = new Map(read.entries.filter((e) => e.call_id).map((e) => [`${e.trajectory_id}/${e.call_id}`, e]));
  const seqAt = (lane: string, seq: number) => (entries.get(lane) ?? []).find((e) => e.seq === seq);
  const commandOf = new Map(read.commands.map((c) => [`${c.trajectory_id}/${c.call_id}`, c]));
  const marks: Mark[] = [];
  const edges: Edge[] = [];
  const bars: Bar[] = [];

  for (const i of read.inferences) {
    const lane = name.get(i.trajectory_id)!;
    const leaf = byId.get(`${i.trajectory_id}/${i.leaf_entry_id}`);
    const outcome = i.stop_reason === null ? "in flight" : i.stop_reason === "error" ? `failed: ${i.error}` : i.stop_reason;
    marks.push({
      lane,
      kind: "inference",
      at: ms(i.created_at),
      seq: leaf?.seq ?? null,
      label: "",
      tone: i.stop_reason === "error" ? "fail" : i.stop_reason === null ? "run" : undefined,
      fact: `inference ${i.id} · ${lane} · ${clock(i.created_at)} · ${i.model.split("/").pop()} · context ≈ ${tokens(i.context)} tokens, the host's estimate · ${outcome}`,
    });
  }
  for (const c of read.commands) {
    const lane = name.get(c.trajectory_id)!;
    const result = byCall.get(`${c.trajectory_id}/${c.call_id}`);
    const failed = (c.exit_code !== null && c.exit_code !== 0) || ["failed", "timed_out", "interrupted"].includes(c.state);
    const span = c.started_at && c.ended_at ? ` · ${((ms(c.ended_at) - ms(c.started_at)) / 1000).toFixed(1)}s` : c.started_at && c.state === "running" ? ` · running ${elapsed(c.started_at, now)}` : "";
    marks.push({
      lane,
      kind: "command",
      at: ms(c.started_at ?? c.queued_at),
      end: c.ended_at ? ms(c.ended_at) : c.state === "queued" || c.state === "running" ? now : ms(c.started_at ?? c.queued_at),
      queued: c.started_at ? undefined : ms(c.queued_at),
      background: c.background === 1,
      seq: result?.seq ?? null,
      label: c.exit_code !== null ? `exit ${c.exit_code}` : c.state === "exited" ? "" : c.state,
      tone: failed ? "fail" : c.state === "running" ? "run" : undefined,
      fact: `command ${c.id} · ${lane} · ${clock(c.queued_at)} · ${c.command.split("\n")[0]} · ${c.exit_code !== null ? `exit ${c.exit_code}` : c.state}${span}${c.expect ? ` · expected ${c.expect}` : ""}${c.background ? " · background" : ""}`,
    });
  }
  for (const v of read.stack_versions) {
    if (v.origin !== "edit" && v.origin !== "rollback") continue;
    const lane = name.get(v.trajectory_id)!;
    const first = (entries.get(lane) ?? []).find((e) => e.stack_version_id === v.id);
    marks.push({
      lane,
      kind: "edit",
      at: ms(v.created_at),
      seq: first?.seq ?? v.base_seq,
      label: `${v.origin} v${v.id}`,
      fact: `stack version ${v.id} · ${v.origin} · ${lane} · ${clock(v.created_at)} · stands for the stack through #${v.base_seq}${v.note ? ` · ${v.note}` : ""}`,
    });
  }
  for (const s of read.script_calls) {
    const lane = name.get(s.trajectory_id)!;
    marks.push({
      lane,
      kind: "script",
      at: ms(s.created_at),
      seq: s.seq >= 0 ? s.seq : null,
      label: `ap ${s.name}`,
      tone: s.is_error ? "fail" : undefined,
      fact: `script call ${s.id} · a script of ${lane} called ${s.name} without an inference · ${clock(s.created_at)}${s.is_error ? " · failed" : ""}`,
    });
  }
  for (const m of read.messages) {
    const from = laneOf(m.sender_id);
    const to = m.deliveries.map((d) => name.get(d.trajectory_id)!);
    const toWho = m.is_request ? `asks ${who(m.responder_id)}` : `→ ${to.join(", ") || (m.task_id !== null ? `task ${m.task_id}` : "nobody")}`;
    const fact = `${m.is_request ? "request" : "message"} ${m.id} · ${who(m.sender_id)} ${toWho} · ${clock(m.created_at)} · ${words(m.line)}`;
    const firstDelivery = m.deliveries.find((d) => d.seq !== null);
    const target = firstDelivery ? { lane: name.get(firstDelivery.trajectory_id)!, seq: firstDelivery.seq! } : undefined;
    if (from === HUMAN) {
      const choice = m.line.startsWith("Chose ") && m.line.includes("#option=");
      marks.push({ lane: HUMAN, kind: choice ? "choice" : "said", at: ms(m.created_at), seq: null, target, label: choice ? m.line.split(":")[0].toLowerCase() : "", fact });
    } else marks.push({ lane: from, kind: "said", at: ms(m.created_at), seq: null, label: m.is_request ? "request" : "", fact });
    if (m.is_request && m.responder_id === null)
      marks.push({
        lane: HUMAN,
        kind: "request",
        at: ms(m.created_at),
        end: m.answered_at ? ms(m.answered_at) : now,
        seq: null,
        target: { lane: from, seq: -1 },
        label: m.answered_at ? `answered ${clock(m.answered_at)}` : `${from} asks you`,
        tone: m.answered_at ? "done" : "attn",
        fact: `${fact} · ${m.answered_at ? `answered ${clock(m.answered_at)}` : `open for ${elapsed(m.created_at, now)}`}`,
      });
    for (const d of m.deliveries) {
      const lane = name.get(d.trajectory_id)!;
      const arrived = d.seq !== null ? seqAt(lane, d.seq) : undefined;
      edges.push({ kind: "message", from, to: lane, at: ms(m.created_at), end: arrived ? ms(arrived.at) : now, fact: `${fact} · ${arrived ? `arrived at ${lane} #${d.seq}` : "not delivered yet"}`, target: { lane, seq: d.seq ?? -1 } });
    }
  }
  for (const [k, step] of read.private_steps.entries()) {
    const terminal = step.terminal_id.slice(0, 8);
    const next = read.private_steps.slice(k + 1).find((s) => s.terminal_id === step.terminal_id);
    const until = next ? ms(next.created_at) : now;
    if (step.event === "private step requested" && read.trajectories.some((t) => t.name === step.actor)) {
      marks.push({ lane: step.actor, kind: "said", at: ms(step.created_at), seq: null, label: "private step", fact: `${step.actor} asks you for a private step in terminal ${terminal} · ${clock(step.created_at)} · ${words(step.note ?? "")}` });
      marks.push({ lane: HUMAN, kind: "request", at: ms(step.created_at), end: until, seq: null, target: { lane: step.actor, seq: -1 }, label: next ? "" : `${step.actor} asks a private step`, tone: next ? "done" : "attn", fact: `private step asked by ${step.actor} in terminal ${terminal} · ${clock(step.created_at)} · ${next ? `begun ${clock(next.created_at)}` : `open for ${elapsed(step.created_at, now)}`}` });
    } else if (step.event === "private step started")
      marks.push({ lane: HUMAN, kind: "private", at: ms(step.created_at), end: until, seq: null, label: "private input · not recorded", fact: `private input in terminal ${terminal} · ${clock(step.created_at)}${next ? ` to ${clock(next.created_at)}` : ", still private"} · not recorded` });
  }
  for (const t of read.trajectories) {
    const created = ms(t.created_at);
    if (t.parent_id) {
      const parent = name.get(t.parent_id)!;
      const cut = seqAt(parent, t.parent_seq!);
      edges.push({ kind: "fork", from: parent, to: t.name, at: cut ? ms(cut.at) : created, end: created, fact: `fork · ${t.name} forked from ${parent} at #${t.parent_seq}${t.started_by ? ` by ${who(t.started_by)}` : " by you"} · ${clock(t.created_at)}`, target: { lane: parent, seq: t.parent_seq! } });
    } else if (t.started_by || read.trajectories[0].id !== t.id) {
      const from = laneOf(t.started_by);
      const entry = t.start_seq !== null ? seqAt(from, t.start_seq) : undefined;
      edges.push({ kind: "start", from, to: t.name, at: entry ? ms(entry.at) : created, end: created, fact: `start · ${who(t.started_by)} started ${t.name}${entry ? ` at #${entry.seq}` : ""} · ${clock(t.created_at)}`, target: entry ? { lane: from, seq: entry.seq } : { lane: t.name, seq: -1 } });
    }
  }
  for (const c of read.checkpoints) bars.push({ at: ms(c.created_at), label: `checkpoint ${c.id.slice(0, 8)}`, fact: `checkpoint ${c.id} · ${clock(c.created_at)} · ${c.dir}` });
  read.hosts.forEach((h, index) => {
    const before = read.hosts[index - 1];
    if (index > 0) bars.push({ at: ms(h.started_at), label: before?.stop === "crash" ? "host changed · crash found" : "host started", fact: `host ${h.hostname} pid ${h.pid} started · ${clock(h.started_at)}${before?.stop === "crash" ? ` · found host ${before.hostname} pid ${before.pid} stopped without a deliberate shutdown` : ""}` });
    if (h.stop === "deliberate" && h.stopped_at) bars.push({ at: ms(h.stopped_at), label: "host stopped", fact: `host ${h.hostname} pid ${h.pid} stopped deliberately · ${clock(h.stopped_at)}` });
    if (h.stop === "checkpoint" && h.stopped_at) bars.push({ at: ms(h.stopped_at), label: "restored", fact: `restored from a checkpoint · ${clock(h.stopped_at)} · host ${h.hostname} pid ${h.pid} was running when it was taken` });
  });

  // Creation order with forks under their parent, as the rail lists them, from the records the band draws.
  const roster = (parent: string | null, depth: number): { key: string; t?: Read["trajectories"][number]; depth: number }[] =>
    read.trajectories.filter((t) => t.parent_id === parent).flatMap((t) => [{ key: t.name, t, depth }, ...roster(t.id, depth + 1)]);
  const lanes = [...roster(null, 0), { key: HUMAN, t: undefined, depth: 0 }];
  const times = [
    ...read.entries.map((e) => ms(e.at)),
    ...read.trajectories.map((t) => ms(t.created_at)),
    ...read.messages.map((m) => ms(m.created_at)),
    ...read.commands.flatMap((c) => [c.queued_at, c.ended_at].filter((x): x is string => x !== null).map(ms)),
    ...read.checkpoints.map((c) => ms(c.created_at)),
    ...read.hosts.flatMap((h) => [h.started_at, h.stopped_at].filter((x): x is string => x !== null).map(ms)),
  ];
  return { lanes, marks, edges, bars, entries, start: Math.min(...times), last: Math.max(...times), commandOf, name };
}

type Model = ReturnType<typeof model>;

// What the record prints for an entry, as one line of host facts.
function entryFact(m: Model, read: Read, lane: string, e: Entry) {
  const t = read.trajectories.find((x) => x.name === lane);
  const command = t && e.call_id ? m.commandOf.get(`${t.id}/${e.call_id}`) : undefined;
  const kind =
    e.type === "custom_message"
      ? e.source === "note" ? "host fact" : e.source === "watcher" ? "watcher line" : `message (${e.source})`
      : e.role === "toolResult"
        ? `${e.tool} result${command ? ` · command ${command.id} · ${command.exit_code !== null ? `exit ${command.exit_code}` : command.state}` : ""}${e.is_error ? " · error" : ""}`
        : e.role === "assistant"
          ? e.calls ? `called ${e.calls}` : "prose"
          : e.role === "user" ? "message from you" : (e.role ?? e.type).replaceAll("_", " ");
  return `${lane} #${e.seq} · ${clock(e.at)} · ${kind} · stack version ${e.stack_version_id}`;
}

function ticks(from: number, to: number, width: number) {
  const step = STEPS.find((s) => (s / (to - from)) * width >= 84) ?? STEPS.at(-1)!;
  const offset = new Date(from).getTimezoneOffset() * 60000;
  const first = Math.ceil((from - offset) / step) * step + offset;
  const out: number[] = [];
  for (let t = first; t <= to; t += step) out.push(t);
  return { out, seconds: step < 60000 };
}

// Labels on one row keep the order of time; one that would touch the previous is left to hover and focus.
function placeLabels<T extends { x: number; label: string }>(items: T[], width: number) {
  let end = -Infinity;
  return items
    .filter((item) => item.label)
    .sort((a, b) => a.x - b.x)
    .filter((item) => {
      const w = item.label.length * CHAR;
      if (item.x < end + 8 || item.x + w > width) return false;
      end = item.x + w;
      return true;
    });
}

export function TimeBand({
  state,
  size,
  focus = null,
  at = null,
  onSelect,
}: {
  state: HostState;
  size: Size;
  focus?: string | null;
  at?: { lane: string; entry: string } | null;
  onSelect?: (lane: string, entry: string) => void;
}) {
  const loaded = useRead();
  const live = useContext(Live);
  const clockNow = useNow();
  const hatch = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [bodyHeight, setBodyHeight] = useState(0);
  const [span, setSpan] = useState<{ from: number; to: number } | null>(null);
  const followEnd = useRef(0);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [edge, setEdge] = useState<number | null>(null);
  const [cursor, setCursor] = useState<Record<string, number>>({});
  const [shown, setShown] = useState<[number, number] | null>(null);
  const drag = useRef<{ x: number; from: number; to: number } | null>(null);
  const [folded, setFolded] = useState(() => size === "compact" && localStorage.getItem(FOLDED) === "true");
  function fold() {
    localStorage.setItem(FOLDED, String(!folded));
    setFolded(!folded);
  }

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
      setBodyHeight(element.clientHeight);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [loaded !== null]);

  // The record beside a compact band: which of its entries are on screen.
  useEffect(() => {
    if (size !== "compact" || !focus) return;
    const log = document.querySelector<HTMLElement>(".log");
    if (!log) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const view = log.getBoundingClientRect();
      const seqs = [...log.querySelectorAll<HTMLElement>("article.entry[data-seq]")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.bottom > view.top && r.top < view.bottom;
        })
        .map((el) => Number(el.dataset.seq));
      setShown(seqs.length ? [Math.min(...seqs), Math.max(...seqs)] : null);
    };
    const schedule = () => (frame ||= requestAnimationFrame(measure));
    log.addEventListener("scroll", schedule);
    const observer = new MutationObserver(schedule);
    observer.observe(log, { childList: true });
    schedule();
    return () => {
      log.removeEventListener("scroll", schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [size, focus, loaded !== null]);

  if (!loaded || loaded.trajectories.length === 0) return <section className={`timeband ${size}`} aria-label="Time" ref={box} />;
  const read: Read = loaded;

  const m = model(read, clockNow);
  const now = live ? Math.max(clockNow, m.last) : m.last;
  // Following now, the end of the axis moves only when now reaches it, so nothing drawn slides every second.
  if (now > followEnd.current - (followEnd.current - m.start) * 0.04 || followEnd.current <= m.start) followEnd.current = m.start + (now - m.start) * 1.25 + 1000;
  const from = span?.from ?? m.start;
  const to = span?.to ?? followEnd.current;
  const gutter = width < 560 ? 32 : size === "full" ? 168 : size === "medium" ? 140 : 120;
  const plot = Math.max(0, width - gutter);
  const axis = AXIS[size];
  const row = size === "full" && bodyHeight ? Math.max(ROW.full, Math.floor((bodyHeight - axis - 4) / m.lanes.length)) : ROW[size];
  const x = (t: number) => ((t - from) / (to - from)) * plot;
  const index = new Map(m.lanes.map((lane, i) => [lane.key, i]));
  const y = (lane: string) => axis + (index.get(lane) ?? 0) * row + row / 2;
  const height = axis + m.lanes.length * row + 4;
  const maxContext = Math.max(1, ...read.inferences.map((i) => i.context));
  const thickness = (context: number) => 2 + (THICK[size] - 2) * (context / maxContext);
  const selected = edge !== null ? m.edges[edge] : null;
  const strong = (lane: string) => (selected ? selected.from === lane || selected.to === lane : !focus || focus === lane);

  const entriesOf = (lane: string): Entry[] => {
    const t = read.trajectories.find((x) => x.name === lane);
    const own = m.entries.get(lane) ?? [];
    if (!t?.parent_id) return own;
    const parent = m.name.get(t.parent_id)!;
    return [...entriesOf(parent).filter((e) => e.seq <= t.parent_seq!), ...own];
  };
  const entryNear = (lane: string, t: number) => {
    const list = entriesOf(lane);
    return list.findLast((e) => ms(e.at) <= t) ?? list[0];
  };
  function select(target: At | undefined, lane: string, t: number) {
    const list = entriesOf(target?.lane ?? lane);
    const e = target && target.seq >= 0 ? list.find((x) => x.seq === target.seq) : entryNear(target?.lane ?? lane, t);
    if (!e) return;
    const owner = target?.lane ?? lane;
    if (onSelect) onSelect(owner, e.id);
    else go(paths.trajectory(owner, e.id));
  }
  const show = (event: { clientX: number; clientY: number }, text: string) => {
    const r = box.current!.getBoundingClientRect();
    setTip({ x: event.clientX - r.left, y: event.clientY - r.top, text });
  };
  const showAt = (px: number, py: number, text: string) => setTip({ x: px + gutter, y: py, text });

  function zoom(factor: number, around = (from + to) / 2) {
    const next = { from: around - (around - from) * factor, to: around + (to - around) * factor };
    if (next.to - next.from < 2000) return;
    setSpan(next);
  }
  function onWheel(event: WheelEvent) {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      zoom(Math.exp(event.deltaY * 0.01), from + ((event.clientX - box.current!.getBoundingClientRect().left - gutter) / plot) * (to - from));
    } else if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      const shift = ((event.shiftKey ? event.deltaY : event.deltaX) / plot) * (to - from);
      setSpan({ from: from + shift, to: to + shift });
    }
  }
  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || (event.target as Element).closest("[data-hit]")) return;
    drag.current = { x: event.clientX, from, to };
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
  }
  function onPointerMove(event: PointerEvent) {
    const d = drag.current;
    if (!d || Math.abs(event.clientX - d.x) < 3) return;
    const shift = ((d.x - event.clientX) / plot) * (d.to - d.from);
    setSpan({ from: d.from + shift, to: d.to + shift });
  }
  function onLaneKey(event: KeyboardEvent, lane: string) {
    const list = entriesOf(lane);
    if (!list.length) return;
    const current = cursor[lane] ?? list.length - 1;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step) {
      event.preventDefault();
      const next = Math.min(list.length - 1, Math.max(0, current + step));
      setCursor({ ...cursor, [lane]: next });
      showAt(x(ms(list[next].at)), y(lane) - row / 2, entryFact(m, read, lane, list[next]));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select({ lane, seq: list[current].seq }, lane, 0);
    } else if (event.key === "Escape") setEdge(null);
  }

  const { out: tickTimes, seconds } = ticks(from, to, plot);
  const tickLabel = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined, hour12: false });
  const curve = (x0: number, y0: number, x1: number, y1: number) => {
    const bend = Math.max(12, Math.abs(x1 - x0) / 2);
    return `M${x0} ${y0} C${x0 + bend} ${y0} ${x1 - bend} ${y1} ${x1} ${y1}`;
  };
  const playLane = at && index.has(at.lane) ? at.lane : null;
  const playEntry = playLane ? entriesOf(playLane).find((e) => e.id === at!.entry) : undefined;
  const barLabels = size === "compact" ? [] : placeLabels(m.bars.map((b) => ({ ...b, x: x(b.at) + 4 })), plot - 120);

  return (
    <section className={`timeband ${size}${selected ? " edge-selected" : ""}`} aria-label="Time" data-following={span ? "false" : "true"}>
      <header className="tb-h">
        {size === "compact" && (
          <button
            className="tb-fold"
            aria-expanded={!folded}
            aria-label={folded ? "Show the time band" : "Hide the time band"}
            title={folded ? "Show the time band" : "Hide the time band"}
            onClick={fold}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d={folded ? "M6 4l4 4-4 4" : "M4 6l4 4 4-4"} />
            </svg>
          </button>
        )}
        <span className="label">Time</span>
        <span className="tb-range">
          {clock(new Date(from).toISOString())} – {span ? clock(new Date(to).toISOString()) : "now"}
          {!live && <b className="tb-last"> · last fact {clock(new Date(m.last).toISOString())}</b>}
        </span>
        <span className="tb-tools" hidden={folded}>
          <button className="btn small" aria-label="Zoom out" onClick={() => zoom(1.6)}>
            −
          </button>
          <button className="btn small" aria-label="Zoom in" onClick={() => zoom(1 / 1.6)}>
            +
          </button>
          <button className="btn small" aria-pressed={!span} onClick={() => setSpan(null)} title="Fit the whole session and follow now">
            Follow now
          </button>
          {size !== "full" && (
            <button className="btn small" onClick={() => go(paths.timeline())}>
              Full view
            </button>
          )}
        </span>
      </header>
      <div className="tb-body" ref={box} hidden={folded} onWheel={onWheel} onPointerLeave={() => setTip(null)}>
        <div className="tb-names" style={{ width: gutter, paddingTop: axis }}>
          {m.lanes.map(({ key, t, depth }) => (
            <div key={key} className={`tb-name${strong(key) ? "" : " dim"}`} style={{ height: row, ...(t ? agentStyle(state, t.name) : {}) }} title={key === HUMAN ? "you" : key}>
              {t ? <Mark state={state} name={t.name} size="xs" /> : <span className="tb-you" />}
              {gutter > 32 && (
                <span className="nm" style={{ paddingLeft: depth * 8 }}>
                  {t ? (t.parent_id ? `⑂ ${t.name}` : t.name) : "you"}
                </span>
              )}
            </div>
          ))}
        </div>
        <svg
          className="tb-plot"
          width={plot}
          height={height}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => (drag.current = null)}
          onClick={(event) => (event.target as Element).closest("[data-hit]") === null && !drag.current && setEdge(null)}
        >
          <defs>
            <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="3" height="6" className="tb-hatch" />
            </pattern>
          </defs>
          <line className="tb-axis" x1={0} x2={plot} y1={axis - 0.5} y2={axis - 0.5} />
          {tickTimes.map((t) => (
            <g key={t} className="tb-tick">
              <line x1={x(t) + 0.5} x2={x(t) + 0.5} y1={axis} y2={height} />
              <line className="tb-tick-mark" x1={x(t) + 0.5} x2={x(t) + 0.5} y1={axis - 5} y2={axis} />
              <text x={x(t) + 4} y={size === "compact" ? 15 : 13}>
                {tickLabel(t)}
              </text>
            </g>
          ))}
          {m.lanes.map(({ key }, i) => (
            <line key={key} className="tb-rule" x1={0} x2={plot} y1={axis + (i + 1) * row} y2={axis + (i + 1) * row} />
          ))}

          {m.bars.map((b, i) => (
            <g key={i} className="tb-bar" data-hit onPointerMove={(event) => show(event, b.fact)}>
              <line x1={x(b.at)} x2={x(b.at)} y1={axis - 19} y2={height} />
              <rect className="tb-hitbar" x={x(b.at) - 3} y={axis - 19} width={6} height={height} />
            </g>
          ))}
          {m.lanes.map(({ key, t }) => {
            const ly = y(key);
            const dim = !strong(key);
            if (!t)
              return (
                <g key={key} className={`tb-lane human${dim ? " dim" : ""}`}>
                  <line className="tb-human" x1={x(m.start)} x2={x(now)} y1={ly} y2={ly} />
                  <rect data-hit className="tb-hitlane" x={0} y={ly - row / 2} width={plot} height={row} tabIndex={-1} />
                </g>
              );
            const info = t;
            const own = m.entries.get(key) ?? [];
            const inferences = read.inferences.filter((i) => i.trajectory_id === info.id);
            const inFlight = inferences.some((i) => i.stop_reason === null) || state.trajectories.some((s) => s.name === key && s.state === "running");
            const begin = ms(info.created_at);
            const end = inFlight ? now : Math.max(begin, ...own.map((e) => ms(e.at)));
            const segments = inferences.map((inf, j) => ({ from: ms(inf.created_at), to: j + 1 < inferences.length ? ms(inferences[j + 1].created_at) : end, h: thickness(inf.context) }));
            const parent = info.parent_id ? m.name.get(info.parent_id)! : null;
            const cutAt = parent ? entriesOf(parent).find((e) => e.seq === info.parent_seq) : undefined;
            const ghostFrom = parent ? Math.min(...entriesOf(parent).map((e) => ms(e.at))) : 0;
            return (
              <g key={key} className={`tb-lane${dim ? " dim" : ""}${focus === key ? " focus" : ""}`} style={agentStyle(state, t.name)} data-lane={key}>
                {cutAt && <line className="tb-ghost" x1={x(ghostFrom)} x2={x(ms(cutAt.at))} y1={ly} y2={ly} />}
                <rect className="tb-thread" x={x(begin)} y={ly - 1} width={Math.max(1, x(end) - x(begin))} height={2} />
                {segments.map((s, j) => (
                  <rect key={j} className={`tb-ctx${j === segments.length - 1 && inFlight ? " grow" : ""}`} x={x(s.from)} y={ly - s.h / 2} width={Math.max(1, x(s.to) - x(s.from))} height={s.h} />
                ))}
                <rect
                  data-hit
                  className="tb-hitlane"
                  x={0}
                  y={ly - row / 2}
                  width={plot}
                  height={row}
                  tabIndex={0}
                  role="button"
                  aria-label={`${key}'s lane: arrow keys step through its entries, Enter opens one`}
                  onKeyDown={(event) => onLaneKey(event, key)}
                  onBlur={() => setTip(null)}
                  onPointerMove={(event) => {
                    const r = (event.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                    const e = entryNear(key, from + ((event.clientX - r.left) / plot) * (to - from));
                    if (e) show(event, entryFact(m, read, key, e));
                  }}
                  onClick={(event) => {
                    const r = (event.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                    select(undefined, key, from + ((event.clientX - r.left) / plot) * (to - from));
                  }}
                />
              </g>
            );
          })}

          {m.edges.map((e, i) => {
            const x0 = x(e.at);
            const x1 = x(e.end);
            const y0 = y(e.from);
            const y1 = y(e.to);
            const d = curve(x0, y0, x1, y1);
            const on = edge === i;
            return (
              <g key={i} className={`tb-edge ${e.kind}${on ? " on" : ""}${selected && !on ? " dim" : ""}`} data-edge={e.kind} data-from={e.from} data-to={e.to}>
                <path d={d} />
                <rect className="tb-end" x={x1 - 1.5} y={y1 - 3.5} width={3} height={7} />
                <path
                  data-hit
                  className="tb-hitedge"
                  d={d}
                  onPointerMove={(event) => show(event, e.fact)}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (on) select(e.target, e.to, e.end);
                    else setEdge(i);
                  }}
                />
              </g>
            );
          })}

          {m.marks.map((mark, i) => {
            const mx = x(mark.at);
            const my = y(mark.lane);
            const dim = !strong(mark.lane);
            const common = {
              "data-hit": true,
              "data-kind": mark.kind,
              onPointerMove: (event: PointerEvent) => show(event, mark.fact),
              onClick: (event: { stopPropagation: () => void }) => {
                event.stopPropagation();
                select(mark.target ?? (mark.seq !== null ? { lane: mark.lane, seq: mark.seq } : undefined), mark.lane, mark.at);
              },
            };
            const cls = `tb-mark ${mark.kind}${mark.tone ? ` ${mark.tone}` : ""}${dim ? " dim" : ""}`;
            if (mark.kind === "command") {
              // A background command runs beside its lane, under it, so the lane stays readable while it runs.
              const h = mark.background ? 3 : THICK[size] - 1;
              const top = mark.background ? my + THICK[size] / 2 + 2 : my - h / 2;
              const qx = mark.queued !== undefined ? x(mark.queued) : mx;
              return (
                <g key={i} className={cls} {...common}>
                  {mark.queued !== undefined && <rect x={qx} y={top} width={Math.max(3, x(mark.end!) - qx)} height={h} fill={`url(#${hatch})`} className="tb-queued" />}
                  {mark.queued === undefined && <rect x={mx} y={top} width={Math.max(3, x(mark.end!) - mx)} height={h} />}
                  <rect className="tb-hitmark" x={qx} y={mark.background ? top - 2 : my - row / 2 + 2} width={Math.max(6, x(mark.end!) - qx)} height={mark.background ? h + 4 : row - 4} />
                </g>
              );
            }
            if (mark.kind === "private") return <rect key={i} className={cls} {...common} x={mx} y={my - 4} width={Math.max(3, x(mark.end!) - mx)} height={8} fill={`url(#${hatch})`} />;
            if (mark.kind === "request") {
              // Requests open at the same time sit one above another on the human's lane.
              const slot = m.marks.filter((other) => other.kind === "request" && other.end! > mark.at && (other.at < mark.at || (other.at === mark.at && m.marks.indexOf(other) < i))).length;
              return <rect key={i} className={cls} {...common} x={mx} y={my - 2 - slot * 6} width={Math.max(3, x(mark.end!) - mx)} height={4} />;
            }
            if (mark.kind === "edit" || mark.kind === "choice") return <rect key={i} className={cls} {...common} x={mx - 3.5} y={my - 3.5} width={7} height={7} />;
            if (mark.kind === "script") return <rect key={i} className={cls} {...common} x={mx - 0.5} y={my - row / 2 + 3} width={1} height={row - 6} />;
            if (mark.kind === "said") return <circle key={i} className={cls} {...common} cx={mx} cy={my} r={2.5} />;
            return <circle key={i} className={cls} {...common} cx={mx} cy={my} r={size === "compact" ? 2 : 2.5} />;
          })}

          {row >= ROW.medium &&
            m.lanes.flatMap(({ key }) =>
              placeLabels(
                m.marks.filter((mark) => mark.lane === key).map((mark) => ({ ...mark, x: x(mark.at) })),
                plot,
              ).map((mark, i) => (
                <text key={`${key}${i}`} className={`tb-label${mark.tone ? ` ${mark.tone}` : ""}${strong(key) ? "" : " dim"}`} x={mark.x + 3} y={y(key) + THICK[size] / 2 + 12}>
                  {mark.label}
                </text>
              )),
            )}

          {focus && shown && index.has(focus) && (() => {
            const list = entriesOf(focus).filter((e) => e.seq >= shown[0] && e.seq <= shown[1]);
            if (!list.length) return null;
            const x0 = x(ms(list[0].at));
            const x1 = x(ms(list.at(-1)!.at));
            return <rect className="tb-shown" x={x0 - 3} y={y(focus) - row / 2 + 1} width={Math.max(6, x1 - x0 + 6)} height={row - 2} aria-label="the part the record shows" />;
          })()}

          {barLabels.map((b, i) => (
            <g key={i} className="tb-chip" data-hit onPointerMove={(event) => show(event, b.fact)}>
              <rect x={b.x - 4} y={axis - 19} width={b.label.length * CHAR + 8} height={15} />
              <text x={b.x} y={axis - 8}>
                {b.label}
              </text>
            </g>
          ))}

          {playEntry && playLane && (
            <g className="tb-playhead">
              <line x1={x(ms(playEntry.at))} x2={x(ms(playEntry.at))} y1={axis - 19} y2={height} />
              <rect x={x(ms(playEntry.at)) - 4} y={y(playLane) - 4} width={8} height={8} />
            </g>
          )}

          <g className={`tb-now${live ? "" : " stale"}`}>
            <line x1={x(now)} x2={x(now)} y1={axis - 19} y2={height} />
          </g>
        </svg>
        {tip && (
          <p className="tb-tip" role="status" style={{ left: Math.min(tip.x + 12, Math.max(0, width - 420)), top: tip.y + 14 }}>
            {tip.text}
          </p>
        )}
      </div>
      {!folded && playEntry && playLane && <Playhead read={read} m={m} lane={playLane} entry={playEntry} entriesOf={entriesOf} />}
    </section>
  );
}

// The selected entry and what the human can do from it: fork there, open what the model saw, compare a stack edit.
function Playhead({ read, m, lane, entry, entriesOf }: { read: Read; m: Model; lane: string; entry: Entry; entriesOf: (lane: string) => Entry[] }) {
  const form = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  const owner = read.trajectories.find((t) => t.name === lane);
  const version = read.stack_versions.find((v) => v.id === entry.stack_version_id);
  const mine = read.inferences.filter((i) => i.trajectory_id === owner?.id);
  const saw = mine.findLast((i) => ms(i.created_at) <= ms(entry.at));
  const edited = version && (version.origin === "edit" || version.origin === "rollback") ? version : undefined;
  const after = edited && mine.find((i) => i.stack_version_id === edited.id);
  const before = after && mine.findLast((i) => i.id < after.id && i.stack_version_id !== edited!.id);
  const first = entriesOf(lane)[0];

  async function fork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = event.currentTarget;
    const field = (key: string) => (f.elements.namedItem(key) as HTMLInputElement).value;
    const name = field("name").trim();
    if (!(await api.operation("fork", { name, from: lane, entry: entry.id, message: field("message") }))) return;
    form.current?.hidePopover();
    go(paths.trajectory(name));
  }

  return (
    <div className="tb-play" data-entry={entry.id}>
      <span className="label">Playhead</span>
      <span className="fact-line">
        <b>
          {lane} #{entry.seq}
        </b>
        <span>{clock(entry.at)}</span>
        <span>{entryFact(m, read, lane, entry).split(" · ")[2]}</span>
        {version && (
          <span>
            stack version {version.id} · {version.origin}
          </span>
        )}
      </span>
      <span className="tb-acts">
        <button className="btn small" popoverTarget="timeline-fork" disabled={!live}>
          Fork from #{entry.seq}
        </button>
        {saw && (
          <button className="btn small" onClick={() => setParam("panel", `stack:${saw.id}`)}>
            What it saw · inference {saw.id}
          </button>
        )}
        {edited && (
          <button className="btn small" disabled={!before || !after} title={after ? "" : "No inference has sent the edited stack yet"} onClick={() => setParam("panel", `compare:${before!.id}:${after!.id}`)}>
            Compare stack · inference {before?.id ?? "?"} → {after?.id ?? "?"}
          </button>
        )}
        <button className="btn small" onClick={() => go(paths.trajectory(lane, entry.id))}>
          Read in the record
        </button>
      </span>
      <div popover="auto" id="timeline-fork" ref={form}>
        <form className="form fork" onSubmit={fork}>
          <span className="label">Fork from this exact entry</span>
          <dl className="tb-shares">
            <dt>from</dt>
            <dd>
              {lane} #{entry.seq} · {entry.id}
            </dd>
            <dt>shares</dt>
            <dd>
              entries #{first?.seq ?? 0}–#{entry.seq}
            </dd>
            {version && (
              <>
                <dt>stack</dt>
                <dd>
                  version {version.id} ({version.origin}){version.base_seq >= 0 ? `, which stands for the stack through #${version.base_seq}, then the entries through #${entry.seq}` : `, then the entries through #${entry.seq}`}
                </dd>
              </>
            )}
            {saw && (
              <>
                <dt>context</dt>
                <dd>≈ {tokens(saw.context)} tokens at inference {saw.id}, the host's estimate</dd>
              </>
            )}
            <dt>not shared</dt>
            <dd>shells, running commands, watchers and terminals</dd>
          </dl>
          <input name="name" placeholder="Name of the fork" required />
          <input name="message" className="words" placeholder="First message (optional)" />
          <div className="row">
            <button className="btn primary">Create the fork</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// The band's own view, for deep work: every lane at full height; selecting an entry sets the playhead here.
export function TimelineView({ state }: { state: HostState }) {
  const at = new URLSearchParams(location.search).get("at");
  const [lane, entry] = at ? [at.slice(0, at.lastIndexOf("/")), at.slice(at.lastIndexOf("/") + 1)] : [];
  return (
    <section className="timeline-view">
      <header className="viewhead">
        <div className="titles">
          <h1>Time</h1>
          <p className="fact-line">
            <span>Select an entry on a lane to set the playhead. Ctrl or ⌘ with the wheel zooms; shift with the wheel or a drag pans.</span>
          </p>
        </div>
      </header>
      <TimeBand state={state} size="full" at={lane && entry ? { lane, entry } : null} onSelect={(l, e) => setParam("at", `${l}/${e}`)} />
    </section>
  );
}
