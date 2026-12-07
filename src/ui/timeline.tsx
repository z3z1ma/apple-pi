// The score: under the top bar on every view, a thin lane per active agent in roster order, one merged lane for the
// quiet agents and one for the human, over the whole session. /timeline is its full view, with a lane for every
// agent, where messages, labels and the playhead are drawn as well.
import { useContext, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";
import * as api from "./api.ts";
import { clock, type HostState, type Timeline as Read } from "./api.ts";
import { useRecords, useTiers } from "./attention.ts";
import { elapsed, Live, tokens, useNow } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { go, paths, setParam } from "./route.ts";
import "./timeline.css";

type Entry = Read["entries"][number];
type Ref = { lane: string; entry: Entry };
type Span = { lane: string; from: number; to: number; kind: "work" | "command" | "background" | "private" };
type Tick = { lane: string | null; at: number; kind: "wait" | "fail" | "fork" | "checkpoint" | "edit" | "said" | "host"; open?: boolean; ref?: Ref; label: string; fact: string };
type Edge = { kind: "fork" | "start" | "message"; from: string; to: string; at: number; end: number };
type Hit = { lane: string; at: number; ref?: Ref; tick?: Tick; fact: string };

const HUMAN = "human";
const QUIET = "quiet";
const ON_SCORE = new Set<Tick["kind"]>(["wait", "fail", "fork", "checkpoint", "edit"]);
const ROW = 32;
const AXIS = 28;
const CHAR = 6.7;
const ms = (iso: string) => Date.parse(iso);
const words = (line: string) => `“${line}”`;
const STEPS = [10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400].map((s) => s * 1000);
const local = (t: number) => new Date(t).getTimezoneOffset() * 60000;
const round = (t: number, step: number) => Math.ceil((t - local(t)) / step) * step + local(t);
const hm = (t: number, seconds = false) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined, hour12: false });

// Everything the score draws, in host facts, keyed by lane: a trajectory's name, or HUMAN.
function model(read: Read, now: number, live: boolean) {
  const name = new Map(read.trajectories.map((t) => [t.id, t.name]));
  const who = (id: string | null) => (id ? name.get(id)! : "you");
  const own = new Map(read.trajectories.map((t) => [t.name, [] as Entry[]]));
  for (const e of read.entries) own.get(name.get(e.trajectory_id)!)!.push(e);
  const at = (lane: string, entry: Entry | undefined) => entry && { lane, entry };
  const near = (lane: string, t: number) => at(lane, own.get(lane)!.findLast((e) => ms(e.at) <= t) ?? own.get(lane)![0]);
  const bySeq = (lane: string, seq: number) => at(lane, own.get(lane)!.find((e) => e.seq === seq));
  const times = [
    ...read.entries.map((e) => ms(e.at)),
    ...read.trajectories.map((t) => ms(t.created_at)),
    ...read.commands.flatMap((c) => [c.queued_at, c.ended_at].filter((x): x is string => x !== null).map(ms)),
    ...read.checkpoints.map((c) => ms(c.created_at)),
    ...read.hosts.flatMap((h) => [h.started_at, h.stopped_at].filter((x): x is string => x !== null).map(ms)),
  ];
  const start = Math.min(...times);
  const last = Math.max(...times);
  const working = read.inferences.some((i) => i.stop_reason === null) || read.commands.some((c) => !c.background && (c.state === "running" || c.state === "queued"));
  const present = live && working ? Math.max(now, last) : last;
  const spans: Span[] = [];
  const ticks: Tick[] = [];
  const edges: Edge[] = [];

  for (const i of read.inferences) {
    const lane = name.get(i.trajectory_id)!;
    const from = ms(i.created_at);
    const reply = own.get(lane)!.find((e) => e.role === "assistant" && ms(e.at) >= from);
    if (i.stop_reason === null || reply) spans.push({ lane, kind: "work", from, to: i.stop_reason === null ? present : ms(reply!.at) });
    if (i.stop_reason === "error")
      ticks.push({ lane, kind: "fail", at: from, ref: near(lane, from), label: "inference failed", fact: `inference ${i.id} · ${lane} · ${clock(i.created_at)} · ${i.model.split("/").pop()} · failed: ${i.error}` });
  }
  for (const c of read.commands) {
    const lane = name.get(c.trajectory_id)!;
    const end = c.ended_at ? ms(c.ended_at) : present;
    spans.push({ lane, kind: c.background ? "background" : "command", from: ms(c.queued_at), to: end });
    const outcome = c.exit_code !== null ? `exit ${c.exit_code}` : c.state.replace("_", " ");
    if (["failed", "timed_out"].includes(c.state) || (c.exit_code && c.mismatch !== 0)) {
      const result = own.get(lane)!.find((e) => e.call_id === c.call_id);
      const took = c.started_at && c.ended_at ? ` · ${((end - ms(c.started_at)) / 1000).toFixed(1)}s` : "";
      ticks.push({ lane, kind: "fail", at: end, ref: at(lane, result) ?? near(lane, end), label: outcome, fact: `command ${c.id} · ${lane} · ${clock(c.queued_at)} · ${c.command.split("\n")[0]} · ${outcome}${took}${c.expect ? ` · expected ${c.expect}` : ""}` });
    }
  }
  for (const s of read.script_calls.filter((s) => s.is_error)) {
    const lane = name.get(s.trajectory_id)!;
    ticks.push({ lane, kind: "fail", at: ms(s.created_at), ref: bySeq(lane, s.seq) ?? near(lane, ms(s.created_at)), label: `ap ${s.name} failed`, fact: `script call ${s.id} · ${lane} · ${s.name} · ${clock(s.created_at)} · failed` });
  }
  for (const v of read.stack_versions.filter((v) => v.origin === "edit" || v.origin === "rollback")) {
    const lane = name.get(v.trajectory_id)!;
    const first = own.get(lane)!.find((e) => e.stack_version_id === v.id);
    const mine = read.inferences.filter((i) => i.trajectory_id === v.trajectory_id);
    const before = mine.findLast((i) => i.created_at < v.created_at);
    const after = mine.find((i) => i.stack_version_id === v.id);
    const context = before && after ? ` · context ${tokens(before.context)} → ${tokens(after.context)}` : "";
    ticks.push({ lane, kind: "edit", at: ms(v.created_at), ref: at(lane, first) ?? bySeq(lane, v.base_seq), label: `${v.origin}${context}`, fact: `stack version ${v.id} · ${v.origin} · ${lane} · ${clock(v.created_at)} · stands for the stack through #${v.base_seq}${context ? `${context} tokens, the host's estimate` : ""}${v.note ? ` · ${v.note}` : ""}` });
  }
  for (const m of read.messages) {
    const from = m.sender_id ? name.get(m.sender_id)! : HUMAN;
    const to = m.deliveries.map((d) => name.get(d.trajectory_id)!);
    const toWho = m.is_request ? `asks ${who(m.responder_id)}` : `→ ${to.join(", ") || (m.task_id !== null ? `task ${m.task_id}` : "nobody")}`;
    const fact = `${m.is_request ? "request" : "message"} ${m.id} · ${who(m.sender_id)} ${toWho} · ${clock(m.created_at)} · ${words(m.line)}`;
    const t = ms(m.created_at);
    const arrivals = m.deliveries.map((d) => ({ lane: name.get(d.trajectory_id)!, entry: d.seq !== null ? bySeq(name.get(d.trajectory_id)!, d.seq) : undefined }));
    for (const a of arrivals) edges.push({ kind: "message", from, to: a.lane, at: t, end: a.entry ? ms(a.entry.entry.at) : present });
    if (from === HUMAN) ticks.push({ lane: HUMAN, kind: "said", at: t, ref: arrivals.find((a) => a.entry)?.entry, label: m.line.startsWith("Chose ") ? m.line.split(":")[0].toLowerCase() : "you wrote", fact });
    else if (m.is_request && m.responder_id === null)
      ticks.push({ lane: HUMAN, kind: "wait", at: t, open: !m.answered_at, ref: near(from, t), label: m.answered_at ? `${from} asked you` : `${from} asks you`, fact: `${fact} · ${m.answered_at ? `answered ${clock(m.answered_at)}` : `open for ${elapsed(m.created_at, now)}`}` });
  }
  for (const [k, step] of read.private_steps.entries()) {
    const terminal = step.terminal_id.slice(0, 8);
    const next = read.private_steps.slice(k + 1).find((s) => s.terminal_id === step.terminal_id);
    const t = ms(step.created_at);
    if (step.event === "private step requested" && own.has(step.actor))
      ticks.push({ lane: HUMAN, kind: "wait", at: t, open: !next, ref: near(step.actor, t), label: `${step.actor} asks a private step`, fact: `private step asked by ${step.actor} in terminal ${terminal} · ${clock(step.created_at)} · ${words(step.note ?? "")} · ${next ? `begun ${clock(next.created_at)}` : `open for ${elapsed(step.created_at, now)}`}` });
    else if (step.event === "private step started") spans.push({ lane: HUMAN, kind: "private", from: t, to: next ? ms(next.created_at) : present });
  }
  for (const t of read.trajectories) {
    const created = ms(t.created_at);
    if (t.parent_id) {
      const parent = name.get(t.parent_id)!;
      const cut = bySeq(parent, t.parent_seq!);
      edges.push({ kind: "fork", from: parent, to: t.name, at: cut ? ms(cut.entry.at) : created, end: created });
      ticks.push({ lane: t.name, kind: "fork", at: created, ref: at(t.name, own.get(t.name)![0]) ?? cut, label: `fork of ${parent} #${t.parent_seq}`, fact: `fork · ${t.name} forked from ${parent} at #${t.parent_seq} by ${who(t.started_by)} · ${clock(t.created_at)}` });
    } else if (t.started_by) {
      const from = name.get(t.started_by)!;
      const call = t.start_seq !== null ? bySeq(from, t.start_seq) : undefined;
      edges.push({ kind: "start", from, to: t.name, at: call ? ms(call.entry.at) : created, end: created });
    }
  }
  for (const c of read.checkpoints) ticks.push({ lane: null, kind: "checkpoint", at: ms(c.created_at), label: "checkpoint", fact: `checkpoint ${c.id} · ${clock(c.created_at)} · ${c.dir}` });
  read.hosts.forEach((h, index) => {
    const before = read.hosts[index - 1];
    if (index > 0) ticks.push({ lane: null, kind: "host", at: ms(h.started_at), label: "host started", fact: `host ${h.hostname} pid ${h.pid} started · ${clock(h.started_at)}${before?.stop === "crash" ? ` · found host ${before.hostname} pid ${before.pid} stopped without a deliberate shutdown` : ""}` });
    if (h.stop && h.stop !== "crash" && h.stopped_at)
      ticks.push({ lane: null, kind: "host", at: ms(h.stopped_at), label: h.stop === "checkpoint" ? "restored" : "host stopped", fact: `host ${h.hostname} pid ${h.pid} ${h.stop === "checkpoint" ? "was running when a checkpoint was restored" : "stopped deliberately"} · ${clock(h.stopped_at)}` });
  });
  ticks.sort((a, b) => a.at - b.at);

  // Creation order, each agent under the one that forked or started it, as the rail lists them.
  const roster = (parent: string | null, depth: number): { key: string; t?: Read["trajectories"][number]; depth: number; from: number }[] =>
    read.trajectories.filter((t) => (t.parent_id ?? t.started_by) === parent).flatMap((t) => [{ key: t.name, t, depth, from: ms(t.created_at) }, ...roster(t.id, depth + 1)]);
  const lanes = [...roster(null, 0), { key: HUMAN, t: undefined, depth: 0, from: start }];
  return { lanes, spans, ticks, edges, own, start, last, present, working };
}

type Model = ReturnType<typeof model>;

// What the record prints for an entry, as one line of host facts.
function entryFact(read: Read, { lane, entry: e }: Ref) {
  const t = read.trajectories.find((x) => x.name === lane)!;
  const command = e.call_id ? read.commands.find((c) => c.trajectory_id === t.id && c.call_id === e.call_id) : undefined;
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

// The axis ends at the next round time after the present edge and grows a step at a time, so only that edge advances.
function axis(start: number, present: number) {
  const step = STEPS.find((s) => s * 4 >= present - start) ?? STEPS.at(-1)!;
  const end = round(present + 1, step);
  const grid: number[] = [];
  for (let t = round(start, step); t <= end; t += step) grid.push(t);
  return { from: start, to: end, grid, seconds: step < 60000 };
}

function Time({ state, full, focus = null, entry = null, here, onPick }: { state: HostState; full?: boolean; focus?: string | null; entry?: string | null; here?: boolean; onPick?: (ref: Ref) => void }) {
  const read = useRecords();
  const tiers = useTiers(state);
  const live = useContext(Live);
  const now = useNow();
  const hatch = useId();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hit, setHit] = useState<(Hit & { keys?: boolean }) | null>(null);
  const [cursor, setCursor] = useState(-1);
  const [view, setView] = useState<{ from: number; to: number } | null>(null);
  const drag = useRef<{ x: number; from: number; to: number; moved: boolean } | null>(null);
  // A click's coordinates are whole pixels; the press keeps the fractional position the hover resolved from.
  const pressed = useRef<Hit | null>(null);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ w: element.clientWidth, h: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [read !== null]);

  if (!read || read.trajectories.length === 0) return <div className="time-plot" ref={box} />;
  const m: Model = model(read, now, live);
  // On the strip the quiet agents share one lane, which keeps only their failures.
  const merged = full ? new Set<string>() : (tiers?.quiet ?? new Set<string>());
  const laneOf = (name: string) => (merged.has(name) ? QUIET : name);
  if (merged.size) {
    m.lanes = [...m.lanes.filter((l) => !merged.has(l.key) && l.key !== HUMAN), { key: QUIET, t: undefined, depth: 0, from: m.start }, m.lanes.at(-1)!];
    m.spans = m.spans.filter((s) => !merged.has(s.lane));
    m.ticks = m.ticks.filter((t) => !t.lane || !merged.has(t.lane) || t.kind === "fail");
  }
  const a = axis(m.start, m.present);
  const from = view?.from ?? a.from;
  const to = view?.to ?? a.to;
  const gutter = full ? (size.w < 560 ? 32 : 168) : 0;
  const plot = Math.max(0, size.w - gutter);
  const n = m.lanes.length;
  const gap = Math.min(8, size.h / n);
  const height = full ? AXIS + n * ROW : size.h;
  const index = new Map(m.lanes.map((lane, i) => [lane.key, i]));
  const y = (lane: string) => (full ? AXIS + index.get(laneOf(lane))! * ROW + 12 : size.h / 2 + (index.get(laneOf(lane))! - (n - 1) / 2) * gap);
  const x = (t: number) => ((t - from) / (to - from)) * plot;
  const work = full ? 6 : Math.max(1.5, Math.min(4, gap - 2));
  const tickH = full ? 14 : Math.min(10, Math.max(6, gap + 2));
  const shown = m.ticks.filter((t) => full || ON_SCORE.has(t.kind));
  const marks = shown.filter((t) => t.ref || t.kind === "checkpoint");
  const selected = entry && focus ? m.own.get(focus)?.find((e) => e.id === entry) : undefined;
  const strong = (lane: string) => full || !focus || lane === focus || lane === HUMAN || lane === QUIET;
  const touches = (e: Edge, lane: string | undefined) => lane !== undefined && (e.from === lane || e.to === lane);

  // One resolver for hover, click and keys: the nearest mark on the nearest lane, else that lane's nearest entry.
  function pick(px: number, py: number): Hit | null {
    const lane = m.lanes.reduce((best, l) => (Math.abs(y(l.key) - py) < Math.abs(y(best.key) - py) ? l : best)).key;
    const tick = shown
      .filter((t) => (t.lane === null || laneOf(t.lane) === lane) && Math.abs(x(t.at) - px) <= 6)
      .sort((p, q) => Math.abs(x(p.at) - px) - Math.abs(x(q.at) - px) || Number(p.lane === null) - Number(q.lane === null))[0];
    if (tick) return { lane, at: tick.at, ref: tick.ref, tick, fact: tick.fact };
    const list = m.own.get(lane) ?? [];
    if (!list.length || px > x(m.present) + 6) return null;
    const e = list.reduce((best, c) => (Math.abs(x(ms(c.at)) - px) < Math.abs(x(ms(best.at)) - px) ? c : best));
    const ref = { lane, entry: e };
    return { lane, at: ms(e.at), ref, fact: entryFact(read!, ref) };
  }
  const point = (event: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return pick(event.clientX - r.left - gutter, event.clientY - r.top);
  };
  function open(h: Hit | null) {
    if (!h?.ref) return;
    if (onPick) onPick(h.ref);
    else go(paths.trajectory(h.ref.lane, h.ref.entry.id));
  }
  const toHit = (t: Tick): Hit => ({ lane: t.lane ?? m.lanes[0].key, at: t.at, ref: t.ref, tick: t, fact: t.fact });
  function onKey(event: KeyboardEvent) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step && marks.length) {
      event.preventDefault();
      const next = cursor < 0 ? (step > 0 ? 0 : marks.length - 1) : Math.min(marks.length - 1, Math.max(0, cursor + step));
      setCursor(next);
      setHit({ ...toHit(marks[next]), keys: true });
    } else if (event.key === "Enter" && hit) open(hit);
    else if (event.key === "Escape") setHit(null);
  }
  function onWheel(event: WheelEvent) {
    if (!full) return;
    const span = to - from;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const around = from + ((event.clientX - box.current!.getBoundingClientRect().left - gutter) / plot) * span;
      const f = Math.exp(event.deltaY * 0.01);
      if (span * f > 2000) setView({ from: around - (around - from) * f, to: around + (to - around) * f });
    } else if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      const shift = ((event.shiftKey ? event.deltaY : event.deltaX) / plot) * span;
      setView({ from: from + shift, to: to + shift });
    }
  }
  function onPointerMove(event: PointerEvent) {
    const d = drag.current;
    if (d && Math.abs(event.clientX - d.x) > 3) {
      d.moved = true;
      const shift = ((d.x - event.clientX) / plot) * (d.to - d.from);
      return setView({ from: d.from + shift, to: d.to + shift });
    }
    setHit(point(event));
  }

  const hovered = hit?.ref?.lane ?? hit?.lane;
  const edges = m.edges.filter((e) => full || touches(e, hit && !hit.keys ? hovered : undefined));
  const labels = (() => {
    if (!full) return [];
    const play = selected && shown.find((t) => t.ref?.entry.id === selected.id);
    const taken = new Map<number, [number, number][]>();
    return [play, hit?.tick, ...shown.filter((t) => t.kind === "fail" || t.kind === "edit")]
      .filter((t, i, all): t is Tick => Boolean(t && t.lane && all.indexOf(t) === i))
      .flatMap((t) => {
        const w = t.label.length * CHAR;
        const lx = Math.max(0, Math.min(x(t.at) - 3, plot - w));
        const row = taken.get(index.get(t.lane!)!) ?? [];
        if (row.some(([l, r]) => lx < r + 8 && lx + w > l - 8)) return [];
        taken.set(index.get(t.lane!)!, [...row, [lx, lx + w]]);
        return [{ t, x: lx }];
      });
  })();

  const lane = (key: string, t?: Read["trajectories"][number], from0 = 0) => {
    const ly = y(key);
    return (
      <g key={key} className={`t-lane${t ? "" : key === QUIET ? " t-quiet" : " t-human"}${strong(key) ? "" : " t-dim"}`} style={t ? agentStyle(state, key) : undefined} data-lane={key}>
        <line className="t-idle" x1={x(from0)} x2={x(m.present)} y1={ly} y2={ly} />
        {m.spans
          .filter((s) => s.lane === key && (full || s.kind !== "background"))
          .map((s, j) => (
            <rect
              key={j}
              className={`t-${s.kind}`}
              x={x(s.from)}
              y={s.kind === "background" ? ly + work / 2 + 2 : ly - work / 2}
              width={Math.max(1.5, x(s.to) - x(s.from))}
              height={s.kind === "background" ? 3 : work}
              mask={s.kind === "work" ? undefined : `url(#${hatch})`}
            />
          ))}
      </g>
    );
  };

  const svg = (
    <svg
      className="time-svg"
      width={plot}
      height={height}
      tabIndex={0}
      role="group"
      aria-label={full ? "Lanes: arrow keys step through marks, Enter opens one" : "The score: arrow keys step through marks, Enter opens one"}
      onKeyDown={onKey}
      onBlur={() => setHit(null)}
      onWheel={onWheel}
      onPointerDown={(event) => {
        pressed.current = point(event);
        if (!full || event.button !== 0) return;
        drag.current = { x: event.clientX, from, to, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHit(null)}
      onPointerUp={() => setTimeout(() => (drag.current = null))}
      onClick={() => !drag.current?.moved && open(pressed.current)}
    >
      <defs>
        <pattern id={`${hatch}p`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="2" height="4" fill="#fff" />
        </pattern>
        <mask id={hatch} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
          <rect width="100%" height="100%" fill={`url(#${hatch}p)`} />
        </mask>
      </defs>
      {a.grid.map((t) => (
        <g key={t} className="t-grid">
          <line x1={x(t) + 0.5} x2={x(t) + 0.5} y1={full ? AXIS - 6 : 0} y2={height} />
          {full && x(t) < plot - 48 && (
            <text x={x(t) + 4} y={AXIS - 10}>
              {hm(t, a.seconds)}
            </text>
          )}
        </g>
      ))}
      {m.lanes.map((l) => lane(l.key, l.t, l.from))}
      {edges.map((e, i) => {
        const [x0, x1, y0, y1] = [x(e.at), x(e.end), y(e.from), y(e.to)];
        const bend = Math.max(12, Math.abs(x1 - x0) / 2);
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
      {shown.map((t, i) => {
        const tx = Math.round(x(t.at));
        const cls = `t-mark t-${t.kind}${t.open ? " t-open" : ""}${t.lane && !strong(t.lane) ? " t-dim" : ""}`;
        if (t.lane === null) return <line key={i} className={cls} x1={tx + 0.5} x2={tx + 0.5} y1={full ? AXIS - 6 : 0} y2={height} />;
        const ly = y(t.lane);
        if (t.kind === "fork") {
          if (full) return null;
          const parent = m.edges.find((e) => e.kind === "fork" && e.to === t.lane)!.from;
          return <line key={i} className={cls} style={agentStyle(state, t.lane)} x1={tx + 0.5} x2={tx + 0.5} y1={y(parent)} y2={ly} data-kind={t.kind} />;
        }
        if (t.kind === "edit") return <rect key={i} className={cls} x={tx - (full ? 3 : 1.5)} y={ly - (full ? 3 : work / 2 + 2)} width={full ? 6 : 3} height={full ? 6 : 2} data-kind={t.kind} data-entry={t.ref?.entry.id} />;
        if (t.kind === "said") return <circle key={i} className={cls} cx={tx} cy={ly} r={2.5} data-kind={t.kind} />;
        return <rect key={i} className={cls} x={tx - 1} y={ly - tickH / 2} width={2} height={tickH} data-kind={t.kind} data-entry={t.ref?.entry.id} />;
      })}
      {labels.map(({ t, x: lx }, i) => (
        <text key={i} className={`t-label t-label-${t.kind}`} x={lx} y={y(t.lane!) + 16}>
          {t.label}
        </text>
      ))}
      {selected && focus && <rect className="t-chosen" x={x(ms(selected.at)) - 3.5} y={y(focus) - 3.5} width={7} height={7} />}
      {hit && <rect className="t-hover" x={x(hit.at) - 4.5} y={y(hit.ref?.lane ?? hit.lane) - 4.5} width={9} height={9} />}
      <line className={`t-now${m.working && live ? " t-moving" : ""}`} x1={x(m.present) + 0.5} x2={x(m.present) + 0.5} y1={full ? AXIS - 6 : 0} y2={height} />
    </svg>
  );
  const tip = hit && (
    <p className="time-tip" role="status" data-entry={hit.ref?.entry.id} style={{ left: Math.max(0, Math.min(gutter + x(hit.at) - 12, size.w - 360)), top: (full ? y(hit.ref?.lane ?? hit.lane) + 12 : size.h) + 8 }}>
      <span>{hit.fact}</span>
      {hit.keys && (
        <span className="t-keys">
          <span className="kbd">←</span>
          <span className="kbd">→</span> marks <span className="kbd">↵</span> {onPick ? "sets the playhead" : "opens"} <span className="kbd">esc</span>
        </span>
      )}
    </p>
  );

  if (!full)
    return (
      <>
        <button className="score-open" aria-current={here ? "page" : undefined} onClick={() => go(paths.timeline())} title="Open the full Time view">
          <span className="label">Time</span>
          <span>
            {hm(from)}–{hm(to)}
          </span>
        </button>
        <div className="time-plot" ref={box}>
          {svg}
          {tip}
        </div>
      </>
    );
  return (
    <>
      <div className="time-full" ref={box}>
        <div className="time-names" style={{ width: gutter, paddingTop: AXIS }}>
          {m.lanes.map(({ key, t, depth }) => (
            <div key={key} className="time-name" style={{ height: ROW }} title={t ? key : "you"}>
              {t ? <Mark state={state} name={key} size="xs" /> : <span className="t-you" />}
              {gutter > 32 && <span style={{ paddingLeft: depth * 8 }}>{t ? (t.parent_id ? `⑂ ${key}` : key) : "you"}</span>}
            </div>
          ))}
        </div>
        {svg}
        {tip}
      </div>
      <p className="fact-line time-foot">
        <span>
          {clock(new Date(from).toISOString())} – {clock(new Date(to).toISOString())}
        </span>
        {!live && <b>last fact {clock(new Date(m.last).toISOString())}</b>}
        {view && (
          <button className="btn small" onClick={() => setView(null)}>
            Fit the session
          </button>
        )}
      </p>
    </>
  );
}

// The strip under the top bar on every view; on a record its own lane is at full strength.
export function Score({ state, focus, entry, here }: { state: HostState; focus: string | null; entry: string | null; here: boolean }) {
  return (
    <nav className="score" aria-label="Time">
      <Time state={state} focus={focus} entry={entry} here={here} />
    </nav>
  );
}

// The selected entry and what the human can do from it: fork there, open what the model saw, compare a stack edit.
function Playhead({ read, lane, entry }: { read: Read; lane: string; entry: Entry }) {
  const form = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  const owner = read.trajectories.find((t) => t.name === lane)!;
  const version = read.stack_versions.find((v) => v.id === entry.stack_version_id);
  const mine = read.inferences.filter((i) => i.trajectory_id === owner.id);
  const saw = mine.findLast((i) => ms(i.created_at) <= ms(entry.at));
  const edited = version && (version.origin === "edit" || version.origin === "rollback") ? version : undefined;
  const after = edited && mine.find((i) => i.stack_version_id === edited.id);
  const before = after && mine.findLast((i) => i.id < after.id && i.stack_version_id !== edited!.id);
  const first = owner.parent_id ? 0 : (read.entries.find((e) => e.trajectory_id === owner.id)?.seq ?? 0);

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
    <div className="time-play" data-entry={entry.id}>
      <span className="label">Playhead</span>
      <span className="fact-line">{entryFact(read, { lane, entry })}</span>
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
          <dl className="time-shares">
            <dt>from</dt>
            <dd>
              {lane} #{entry.seq} · {entry.id}
            </dd>
            <dt>shares</dt>
            <dd>
              entries #{first}–#{entry.seq}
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
          <p className="fact-line">
            The fork gets the history through #{entry.seq} and shares the working directory as it is now.
          </p>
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

// The score's full view, for deep work: messages, labels and a playhead whose actions sit under the lanes.
export function TimelineView({ state }: { state: HostState }) {
  const read = useRecords();
  const at = new URLSearchParams(location.search).get("at");
  const [lane, entry] = at ? [at.slice(0, at.lastIndexOf("/")), at.slice(at.lastIndexOf("/") + 1)] : [null, null];
  const chosen = read && lane ? read.entries.find((e) => e.id === entry && read.trajectories.find((t) => t.id === e.trajectory_id)?.name === lane) : undefined;
  return (
    <section className="timeline-view">
      <header className="viewhead">
        <div className="titles">
          <h1>Time</h1>
          <p className="fact-line">
            <span>
              Select an entry to set the playhead. <span className="kbd">⌘</span> or <span className="kbd">Ctrl</span> with the wheel zooms; <span className="kbd">⇧</span> with the wheel, or a drag, pans.
            </span>
          </p>
        </div>
      </header>
      <div className="time-panel">
        <Time state={state} full focus={lane} entry={entry} onPick={(ref) => setParam("at", `${ref.lane}/${ref.entry.id}`)} />
        {read && chosen && lane ? <Playhead read={read} lane={lane} entry={chosen} /> : <p className="time-play empty-play fact-line">No playhead. Select an entry on a lane.</p>}
      </div>
    </section>
  );
}
