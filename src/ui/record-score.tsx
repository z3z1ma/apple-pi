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
import "./record-score.css";

// Short exchanges keep a single target. In long exchanges mix time and item
// order so bursts remain addressable. The lens below retains the true time axis.
function scoreOf(turns: Turn[]) {
  let width = 0;
  const stops: { x: number; turn: number; at: StoredEntry }[] = [];
  const sections = turns.map(({ items }, turn) => {
    const start = Date.parse(items[0]!.entries[0].entry.timestamp);
    const end = Date.parse(items.at(-1)!.entries.at(-1)!.entry.timestamp);
    const span = Math.max(1, end - start);
    const detailed = items.length >= 8;
    const size = Math.min(120, Math.max(detailed ? items.length * 2 : 8, Math.round(span / 6500)));
    const bins = Array<number>(size).fill(0);
    const x = width;
    width += size + 2;
    let calls = 0;
    let elapsed = 0;
    items.forEach((item, i) => {
      const at = item.entries[0];
      elapsed = Math.max(elapsed, Math.min(1, (Date.parse(at.entry.timestamp) - start) / span));
      const fraction = detailed ? (elapsed + i / (items.length - 1)) / 2 : elapsed;
      const index = Math.round(fraction * (size - 1));
      if (detailed || !i) stops.push({ x: x + fraction * (size - 1) + 0.5, turn, at });
      const count = callsOf(assistantOf(item)).length;
      bins[index] = bins[index]! + count;
      calls += count;
    });
    return { x, bins, size, calls, detailed };
  });
  return { sections, stops, width: width - 2 };
}

// At phone widths or after paging, a logical tick can be smaller than a
// pixel. Draw a peak envelope at the actual display density instead of
// dropping narrow spikes or turning a long run into a continuous block.
function envelope(score: ReturnType<typeof scoreOf>, width: number) {
  const count = Math.min(score.width, Math.max(1, Math.round(width / 2.8)));
  const pitch = score.width / count;
  const peaks = Array<number>(count).fill(-1);
  for (const section of score.sections) {
    section.bins.forEach((value, i) => {
      const index = Math.floor((section.x + i + 0.5) / pitch);
      peaks[index] = Math.max(peaks[index]!, value);
    });
  }
  return {
    pitch,
    path: peaks
      .map((n, i) => {
        if (n < 0) return "";
        const height = n ? Math.min(11, 2 + 2.5 * Math.sqrt(n)) : 1;
        return `M${(i + 0.5) * pitch},${14 - height}v${2 * height}`;
      })
      .join(""),
  };
}

// Reuse the trace while scrubbing. Bound its DOM cost by the physical width
// of the lens, not the number of calls in a continuous run.
const TurnFilm = memo(function TurnFilm({ turn, start, span }: { turn: Turn; start: string; span: number }) {
  const bins = new Map<number, boolean>();
  const origin = Date.parse(start);
  for (const item of turn.items) {
    if (!callsOf(assistantOf(item)).length) continue;
    const fraction = (Date.parse(item.entries[0].entry.timestamp) - origin) / Math.max(1, span);
    const x = Math.round(345 * Math.max(0, Math.min(1, fraction)));
    if (!bins.get(x))
      bins.set(
        x,
        item.entries.some(
          ({ entry }) => entry.type === "message" && entry.message.role === "toolResult" && !!entry.message.isError,
        ),
      );
  }
  const path = (error: boolean) =>
    [...bins]
      .filter(([, failed]) => error === failed)
      .map(([x]) => `M${x + 1} 5v13`)
      .join("");
  return (
    <div className="turn-film">
      <svg viewBox="0 0 347 23" preserveAspectRatio="none">
        <path d={path(false)} />
        <path d={path(true)} />
      </svg>
    </div>
  );
});

// Preview the actual exchange without changing the reader's place. Plot call
// timestamps along this turn only, marking recorded tool errors in red.
function TurnLens({
  turn,
  mark,
  fine,
  position,
  calls,
  at,
}: {
  at: StoredEntry | null;
  turn: Turn;
  mark: ReactNode;
  position: string;
  fine: boolean;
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
          <TurnFilm turn={turn} start={start} span={span} />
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
            #{at.seq} · {clock(at.entry.timestamp)}
          </b>{" "}
          {entryLine(at).slice(0, 480)}
        </p>
      ) : (
        final && <p>{entryLine(final.entries[0]).slice(0, 480)}</p>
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
  mark,
  turns,
  reading,
  preview,
  onPreview,
  onSeek,
}: {
  mark: ReactNode;
  partial: boolean;
  turns: Turn[];
  reading: number | null;
  preview: number | undefined;
  onPreview: (seq: number | undefined) => void;
  onSeek: (index: number, at?: StoredEntry) => void;
}) {
  const score = useMemo(() => scoreOf(turns), [turns]);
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
  const wave = useMemo(() => (stops.length ? envelope(score, width) : null), [score, width]);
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
  const summary = `${label} · #${stop.at.seq} · ${clock(stop.at.entry.timestamp)} · ${section.calls} tool ${section.calls === 1 ? "call" : "calls"}`;
  return (
    <div
      ref={track}
      className="turn-score"
      style={{ maxWidth: Math.min(370, score.width * 3.1) }}
      role="slider"
      tabIndex={0}
      aria-label="Conversation position"
      aria-description="Arrows step one position. Page Up and Page Down step ten. Drag down then sideways for fine control."
      aria-valuemin={1}
      aria-valuemax={stops.length}
      aria-valuenow={selected + 1}
      aria-valuetext={summary}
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
        <path d={wave.path} strokeWidth={wave.pitch * 0.64} opacity={0.52} />
        <path d={wave.path} strokeWidth={wave.pitch * 0.64} opacity={1} clipPath={`url(#${clip})`} />
        {section.detailed && (
          <path className="score-caret" d={`M${stop.x},1v26`} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        )}
        <path d={`M${section.x},28h${section.size}`} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      {preview !== undefined && (
        <TurnLens
          turn={turns[stop.turn]!}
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
