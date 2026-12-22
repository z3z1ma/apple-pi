import {
  useId,
  useLayoutEffect,
  useState,
  memo,
  createContext,
  useContext,
  type ReactNode,
  useMemo,
  useRef,
  type PointerEvent,
} from "react";
import { clock, type CommandRecord, type StoredEntry } from "./api.ts";
import { assistantOf, callsOf, endOf, entryLine, finalOf, lasted, type Item, type Turn } from "./record-facts.ts";
import { go, paths } from "./route.ts";
import { useNow } from "./time.tsx";
import "./record-score.css";

type Timing = { ms: number; running: boolean; command: boolean };
type Pulse = { x: number; at: StoredEntry; timing: Timing | null; failed: boolean };

// Command execution excludes the queue and can outlast a monitor's launch
// result. For other tools measure response latency, never the next inference.
function callTiming(item: Item, id: string, record: CommandRecord | undefined, now: number): Timing | null {
  if (record) {
    if (!record.started_at) return null;
    const running = record.state === "running";
    const end = running ? now : Date.parse(record.ended_at ?? "");
    const ms = end - Date.parse(record.started_at);
    return ms >= 0 ? { ms, running, command: true } : null;
  }
  const result = item.entries.find(
    ({ entry }) => entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolCallId === id,
  );
  if (!result) return null;
  const ms = Date.parse(result.entry.timestamp) - Date.parse(item.entries[0].entry.timestamp);
  return ms >= 0 ? { ms, running: false, command: false } : null;
}

function pulseOf(item: Item, x: number, records: Map<string, CommandRecord>, now: number) {
  const calls = callsOf(assistantOf(item));
  if (!calls.length) return null;
  const failed = item.entries.some(
    ({ entry }) => entry.type === "message" && entry.message.role === "toolResult" && entry.message.isError,
  );
  const pulse: Pulse = { x, at: item.entries[0], timing: null, failed };
  for (const { id } of calls) {
    const record = records.get(id);
    const timing = callTiming(item, id, record, now);
    if (timing && timing.ms > (pulse.timing?.ms ?? -1)) pulse.timing = timing;
    if (endOf(record)?.ok === false) pulse.failed = true;
  }
  return { pulse, count: calls.length };
}

// Keep one fixed scale across sections, resizes and live updates. The log
// maps a 50ms read, a 1s command and a minute-long job to ~7, 14 and 23px.
// Ease into the last few pixels so minutes-long monitors still have range.
function amplitude(pulse: Pulse) {
  const height = 1 + 1.35 * Math.log1p((pulse.timing?.ms ?? 0) / 22);
  return height < 9 ? height : 12 - 3 * Math.exp((9 - height) / 3);
}

// Short exchanges keep a single target. In long exchanges mix time and item
// order so bursts remain addressable. The lens below retains the true time axis.
function scoreOf(turns: Turn[], records: Map<string, CommandRecord>, now: number) {
  let width = 0;
  const stops: { x: number; turn: number; at: StoredEntry }[] = [];
  const sections = turns.map(({ items }, turn) => {
    const start = Date.parse(items[0]!.entries[0].entry.timestamp);
    const end = Date.parse(items.at(-1)!.entries.at(-1)!.entry.timestamp);
    const span = Math.max(1, end - start);
    const detailed = items.length >= 8;
    const size = Math.min(120, Math.max(detailed ? items.length * 2 : 8, Math.round(span / 6500)));
    const pulses: Pulse[] = [];
    const x = width;
    width += size + 2;
    let calls = 0;
    let elapsed = 0;
    items.forEach((item, i) => {
      const at = item.entries[0];
      elapsed = Math.max(elapsed, Math.min(1, (Date.parse(at.entry.timestamp) - start) / span));
      const fraction = detailed ? (elapsed + i / (items.length - 1)) / 2 : elapsed;
      const position = x + fraction * (size - 1) + 0.5;
      const event = pulseOf(item, position, records, now);
      if (detailed || !i) stops.push({ x: position, turn, at });
      if (!event) return;
      pulses.push(event.pulse);
      calls += event.count;
    });
    return { x, pulses, size, calls, detailed };
  });
  return { sections, stops, width: width - 2 };
}

// Each visible column favors its tallest call. Taper only into empty
// columns, so a long command cannot inflate its short neighbor, or bridge
// the gap between sections. The sparse dots are the resting centerline.
function envelope(score: ReturnType<typeof scoreOf>, width: number) {
  const count = Math.max(1, Math.floor(width / 3));
  const pitch = score.width / count;
  const bins = Array.from({ length: count }, () => ({ peak: 0, total: 0, calls: 0 }));
  const tails = Array<number>(count).fill(-1);
  for (const { x, size, pulses } of score.sections) {
    const from = Math.round(x / pitch);
    const to = Math.round((x + size) / pitch);
    tails.fill(0, from, to);
    for (const pulse of pulses) {
      const i = Math.floor(pulse.x / pitch);
      const height = amplitude(pulse);
      const bin = bins[i]!;
      bin.peak = Math.max(bin.peak, height);
      bin.total += height;
      bin.calls++;
      for (let j = Math.max(from, i - 3); j < Math.min(to, i + 4); j++) {
        tails[j] = Math.max(tails[j]!, height * 0.53 ** Math.abs(i - j));
      }
    }
  }
  return {
    pitch,
    path: bins
      .map(({ peak, total, calls }, i) => {
        // On crowded tracks preserve isolated spikes but distinguish a burst
        // of long jobs from a single slow command among quick ones.
        const h = calls ? 0.6 * peak + (0.4 * total) / calls : tails[i]!;
        if (h < 0) return "";
        // Snap the two-pixel bars in display space, not logical score units.
        const x = (Math.round(((i + 0.5) * width) / count) * score.width) / width;
        return `M${x},${14 - h}v${2 * h}`;
      })
      .join(""),
  };
}

// Reuse the trace while scrubbing. Bound its DOM cost by the physical width
// of the lens, not the number of calls in a continuous run.
const TurnFilm = memo(function TurnFilm({ pulses, start, span }: { pulses: Pulse[]; start: string; span: number }) {
  const bins = new Map<number, { height: number; failed: boolean }>();
  const origin = Date.parse(start);
  for (const pulse of pulses) {
    const fraction = (Date.parse(pulse.at.entry.timestamp) - origin) / Math.max(1, span);
    const x = Math.round(345 * Math.max(0, Math.min(1, fraction)));
    const prev = bins.get(x);
    bins.set(x, { height: Math.max(prev?.height ?? 0, amplitude(pulse)), failed: pulse.failed || !!prev?.failed });
  }
  const path = (error: boolean) =>
    [...bins]
      .filter(([, b]) => error === b.failed)
      .map(([x, { height }]) => `M${x + 1} ${14 - height}v${2 * height}`)
      .join("");
  return (
    <div className="turn-film">
      <svg viewBox="0 0 347 28" preserveAspectRatio="none">
        <path d={path(false)} />
        <path d={path(true)} />
      </svg>
    </div>
  );
});

function durationLabel(section: ReturnType<typeof scoreOf>["sections"][number], at: StoredEntry) {
  const selected = section.detailed
    ? section.pulses.find((p) => p.at === at)
    : section.pulses.reduce<Pulse | undefined>(
        (best, p) => ((p.timing?.ms ?? -1) > (best?.timing?.ms ?? -1) ? p : best),
        undefined,
      );
  const timing = selected?.timing;
  if (!timing) return "";
  const ms = timing.ms;
  const duration = ms < 1000 ? `${ms}ms` : ms < 60000 ? `${+(ms / 1000).toFixed(2)}s` : lasted(ms);
  const kind = timing.running ? "running" : timing.command ? "runtime" : "to result";
  const prefix = !section.detailed && section.calls > 1 ? "Longest · " : "";
  return `${prefix}${duration} ${kind}`;
}

// Preview the actual exchange without changing the reader's place. Plot call
// timestamps along this turn only, marking recorded tool errors in red.
function TurnLens({
  turn,
  mark,
  fine,
  pulses,
  duration,
  position,
  calls,
  at,
}: {
  at: StoredEntry | null;
  turn: Turn;
  mark: ReactNode;
  position: string;
  fine: boolean;
  pulses: Pulse[];
  duration: string;
  calls: number;
}) {
  const start = turn.items[0]!.entries[0].entry.timestamp;
  const end = turn.items.at(-1)!.entries.at(-1)!.entry.timestamp;
  const span = Date.parse(end) - Date.parse(start);
  const final = finalOf(turn);
  const prompt = turn.head && entryLine(turn.head.entries[0]);
  return (
    <div className="turn-lens" aria-hidden="true">
      <div>
        {mark}
        <strong>{prompt || "Record activity"}</strong>
        <span>{position}</span>
      </div>
      {calls > 0 && (
        <div className="lens-plot">
          <TurnFilm pulses={pulses} start={start} span={span} />
          {at && (
            <i
              style={{
                left: `${100 * Math.max(0, Math.min(1, (Date.parse(at.entry.timestamp) - Date.parse(start)) / Math.max(1, span)))}%`,
              }}
            />
          )}
        </div>
      )}
      <div>
        <time>{clock(start)}</time>
        <span>
          {calls} {calls === 1 ? "call" : "calls"} · {lasted(span)}
        </span>
        <time>{clock(end)}</time>
      </div>

      {at ? (
        <p>
          <b>
            #{at.seq} · {clock(at.entry.timestamp)} <span className="score-duration">{duration}</span>
          </b>{" "}
          {entryLine(at).slice(0, 480)}
        </p>
      ) : (
        <>
          <span className="score-duration">{duration}</span>
          {final && <p>{entryLine(final.entries[0]).slice(0, 480)}</p>}
        </>
      )}
      {at && (
        <small className="scrub-hint">
          {fine ? "Fine · Move sideways to step · Release to open" : "Drag down for fine control"}
        </small>
      )}
    </div>
  );
}

export function TurnScore({
  partial,
  records,
  mark,
  turns,
  reading,
  preview,
  onPreview,
  onSeek,
}: {
  mark: ReactNode;
  partial: boolean;
  records: Map<string, CommandRecord>;
  turns: Turn[];
  reading: number | null;
  preview: number | undefined;
  onPreview: (seq: number | undefined) => void;
  onSeek: (index: number, at?: StoredEntry) => void;
}) {
  const now = useNow();
  const live = useMemo(() => [...records.values()].some((r) => r.state === "running"), [records]);
  const tick = live ? now : 0;
  const score = useMemo(() => scoreOf(turns, records, tick), [turns, records, tick]);
  const { stops, sections } = score;
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(370);
  const clip = useId();
  useLayoutEffect(() => {
    const node = track.current;
    if (!node) return;
    const resize = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width) setWidth(Math.round(entry.contentRect.width));
    });
    resize.observe(node);
    return () => resize.disconnect();
  }, [!!stops.length]);
  const wave = useMemo(() => (stops.length ? envelope(score, Math.max(width, 1)) : null), [score, width]);
  const dragging = useRef<{ id: number; x: number; y: number; seq: number; fine: boolean } | null>(null);
  const [fine, setFine] = useState(false);
  const position = (seq: number | null) =>
    seq === null
      ? stops.length - 1
      : Math.max(
          0,
          stops.findLastIndex((s) => s.at.seq <= seq),
        );
  const current = position(reading);
  const selected = preview === undefined ? current : position(preview);
  const stop = stops[selected];
  if (!stop || !wave) return null;
  const section = sections[stop.turn]!;
  function hit(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * score.width;
    const turn = Math.max(
      0,
      sections.findLastIndex((s) => s.x - 1 <= x),
    );
    return stops.findLastIndex((s, i) => {
      const prior = stops[i - 1];
      return s.turn < turn || (s.turn === turn && (!prior || prior.turn !== turn || x >= (s.x + prior.x) / 2));
    });
  }
  function seek(index: number) {
    onPreview(undefined);
    const target = stops[Math.max(0, Math.min(stops.length - 1, index))]!;
    onSeek(target.turn, sections[target.turn]!.detailed ? target.at : undefined);
  }
  const label = `Section ${stop.turn + 1} of ${turns.length}${partial ? " loaded" : ""}`;
  const duration = durationLabel(section, stop.at);
  const summary = `${label} · #${stop.at.seq} · ${clock(stop.at.entry.timestamp)} · ${section.calls} tool ${section.calls === 1 ? "call" : "calls"}`;
  return (
    <div
      ref={track}
      className="turn-score"
      style={{ maxWidth: Math.min(370, Math.max(78, score.width * 4.5)) }}
      role="slider"
      tabIndex={0}
      aria-label="Conversation position"
      aria-description="Taller peaks mean longer calls. Arrows step one position. Page Up and Page Down step ten. Drag down then sideways for fine control."
      aria-valuemin={1}
      aria-valuemax={stops.length}
      aria-valuenow={selected + 1}
      aria-valuetext={[summary, duration].filter(Boolean).join(" · ")}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const seq = stops[hit(event)]!.at.seq;
        dragging.current = { id: event.pointerId, x: event.clientX, y: event.clientY, seq, fine: false };
        event.currentTarget.setPointerCapture(event.pointerId);
        onPreview(seq);
      }}
      onPointerMove={(event) => {
        if (!event.isPrimary) return;
        const drag = dragging.current;
        if (!drag) return onPreview(stops[hit(event)]?.at.seq);
        if (drag.id !== event.pointerId) return;
        // Latch once, so going back across the threshold doesn't jump.
        if (!drag.fine && event.clientY - drag.y > 32) {
          drag.fine = true;
          drag.x = event.clientX;
          setFine(true);
        }
        if (drag.fine) {
          const shift = Math.trunc((event.clientX - drag.x) / 9);
          if (!shift) return;
          drag.x += shift * 9;
          drag.seq = stops[Math.min(stops.length - 1, Math.max(0, position(drag.seq) + shift))]!.at.seq;
        } else drag.seq = stops[hit(event)]!.at.seq;
        onPreview(drag.seq);
      }}
      onPointerUp={(event) => {
        const drag = dragging.current;
        if (drag?.id !== event.pointerId) return;
        dragging.current = null;
        setFine(false);
        seek(position(drag.seq));
      }}
      onLostPointerCapture={() => {
        dragging.current = null;
        setFine(false);
        onPreview(undefined);
      }}
      onPointerLeave={() => {
        if (dragging.current === null) onPreview(undefined);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && preview !== undefined) {
          event.preventDefault();
          event.stopPropagation();
          dragging.current = null;
          setFine(false);
          onPreview(undefined);
          return;
        }
        const positions: Record<string, number> = {
          PageUp: current - 10,
          PageDown: current + 10,
          Home: 0,
          End: stops.length - 1,
          ArrowUp: current + 1,
          ArrowRight: current + 1,
          ArrowDown: current - 1,
          ArrowLeft: current - 1,
        };
        const index = positions[event.key];
        if (index === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        seek(index);
      }}
    >
      <svg viewBox={`0 0 ${score.width} 30`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <clipPath id={clip}>
            <rect x={section.x} y={0} width={section.size} height={28} />
          </clipPath>
        </defs>
        <path d={wave.path} strokeWidth={wave.pitch * 0.64} opacity={0.74} />
        <path d={wave.path} strokeWidth={wave.pitch * 0.64} opacity={1} clipPath={`url(#${clip})`} />
        {section.detailed && (
          <path className="score-caret" d={`M${stop.x},1v26`} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        )}
        <path d={`M${section.x},28h${section.size}`} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      {preview !== undefined && (
        <TurnLens
          turn={turns[stop.turn]!}
          pulses={section.pulses}
          duration={duration}
          at={section.detailed ? stop.at : null}
          mark={mark}
          fine={fine}
          position={label}
          calls={section.calls}
        />
      )}
    </div>
  );
}

export function TimeJump({ name, at, compact = false }: { name: string; at: StoredEntry; compact?: boolean }) {
  const ms = Date.parse(at.entry.timestamp);
  const label = `Open ${name} #${at.seq} in Time · ${clock(at.entry.timestamp)}`;
  const ref = encodeURIComponent(`${name}/${at.entry.id}`);
  return (
    <button
      type="button"
      className="record-time"
      title={label}
      aria-label={label}
      onClick={() => go(`${paths.timeline()}?range=${ms - 1800000}-${ms + 1800000}&at=${ref}&moment=${ms}`)}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        stroke="currentColor"
        strokeWidth="1.3"
        fill="none"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M2 4h9M6 8h5M3 12h8M13 2v12" />
      </svg>
      {!compact && <span>Time</span>}
    </button>
  );
}

// A single time axis for the commands in one expanded disclosure. Background
// monitors can outlive their tool result, so include their actual end times.
const ExecutionWindow = createContext<{ start: number; end: number } | null>(null);

export function ActivityWindow({
  items,
  records,
  now,
  children,
}: {
  items: Item[];
  records: Map<string, CommandRecord>;
  now: number;
  children: ReactNode;
}) {
  let start = Date.parse(items[0]!.entries[0].entry.timestamp);
  let end = Date.parse(items.at(-1)!.entries.at(-1)!.entry.timestamp);
  for (const item of items) {
    for (const call of callsOf(assistantOf(item))) {
      const record = records.get(call.id);
      if (!record?.started_at) continue;
      start = Math.min(start, Date.parse(record.started_at));
      if (record.ended_at) end = Math.max(end, Date.parse(record.ended_at));
      else if (record.state === "running") end = Math.max(end, now);
    }
  }
  return <ExecutionWindow.Provider value={{ start, end }}>{children}</ExecutionWindow.Provider>;
}

export function CommandBar({ record }: { record: CommandRecord }) {
  const axis = useContext(ExecutionWindow);
  if (!axis || !record.started_at || (!record.ended_at && record.state !== "running")) return null;
  const duration = axis.end - axis.start;
  if (!(duration > 0)) return null;
  const start = Date.parse(record.started_at);
  const end = record.ended_at ? Date.parse(record.ended_at) : axis.end;
  const title = `${clock(record.started_at)} – ${record.ended_at ? clock(record.ended_at) : "running"} · ${Math.max(0, end - start)}ms`;
  return (
    <span className="command-axis" data-failed={endOf(record)?.ok === false} title={title} aria-hidden="true">
      <span
        style={{ left: `${(100 * (start - axis.start)) / duration}%`, width: `${(100 * (end - start)) / duration}%` }}
      />
    </span>
  );
}
