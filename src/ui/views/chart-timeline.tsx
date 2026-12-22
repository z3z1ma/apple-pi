// Timeline span layout and links, lane labels, readout and range selection.
import { useId, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { charts as schemas } from "../../instruments/components/charts.ts";
import { clock, duration, Title, tone, useWidth, when } from "./common.tsx";
import { useAgents, useView } from "./host.tsx";
import { AXIS, AxisLabels, rangeOf, Shade, timeAxis, useBrush } from "./chart-axis.tsx";
import { CH } from "./plot.tsx";
import type { Renderers } from "./registry.tsx";
const LANE = 28;
const MIN_SPAN = 4;
export const Timeline: Renderers<typeof schemas>["Timeline"] = (view) =>
  view.props.items.length ? (
    <TimelinePlot {...view} />
  ) : (
    <p className="chart-empty" style={{ height: LANE * 2 }}>
      No spans yet.
    </p>
  );

const TimelinePlot: Renderers<typeof schemas>["Timeline"] = ({ props, bindings }) => {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [shown, setShown] = useState<number | null>(null);
  const { open } = useView();
  const agentOf = useAgents();
  const hatch = useId();
  const arrow = useId();
  const now = Date.now();
  const spans = props.items.map((item) => ({
    ...item,
    from: when(item.start),
    to: item.end == null ? Math.max(now, when(item.start)) : when(item.end),
  }));
  const markers = (props.markers ?? []).map((m) => ({ ...m, t: when(m.at) }));
  const lanes = [...new Set(spans.map((s) => s.lane))];
  const times = [...spans.flatMap((s) => [s.from, s.to]), ...markers.map((m) => m.t)];
  const { step, ticks } = timeAxis(Math.min(...times), Math.max(...times), width);
  const [t0, t1] = [ticks[0]!, ticks.at(-1)!];
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * width;
  const nowShown = now >= t0 && now <= t1;
  const nowLabelled = () =>
    nowShown && !markers.some((m) => x(m.t) < x(now) && x(m.t) + (m.label.length + 2) * CH > x(now) - 4 * CH);
  const markerTop = () => (markers.length || nowShown ? 20 : 0);
  const top = markerTop();
  const laneY = (lane: string) => top + lanes.indexOf(lane) * LANE;
  const height = top + lanes.length * LANE + AXIS;
  const box = (s: (typeof spans)[number]) => {
    const left = x(s.from);
    return { left, width: Math.max(MIN_SPAN, x(s.to) - left), y: laneY(s.lane) + 8, h: LANE - 16 };
  };
  const byId = new Map(spans.filter((s) => s.id != null).map((s) => [s.id, s]));
  const brush = useBrush(props.range, bindings?.range, (a, b) => ({
    from: new Date(t0 + (a / width) * (t1 - t0)).toISOString(),
    to: new Date(t0 + (b / width) * (t1 - t0)).toISOString(),
  }));
  const range = rangeOf(props.range);
  const reading = shown === null ? null : spans[shown];
  const readingText = () =>
    reading
      ? [
          reading.lane,
          reading.label,
          `${clock(reading.from)} → ${reading.end == null ? "now" : clock(reading.to)}`,
          duration((reading.to - reading.from) / 1000),
          reading.status,
        ]
          .filter(Boolean)
          .join(" · ")
      : range
        ? `${clock(when(range.from as string))} → ${clock(when(range.to as string))}`
        : "";
  // A link leaves its span's end, steps right, and runs on the lanes' edges to the next span's start.
  const routes = (props.links ?? []).map((link): [number, number][] => {
    const [a, b] = [byId.get(link.from), byId.get(link.to)];
    if (!a || !b) throw new Error(`link ${link.from} → ${link.to}: no span has id ${a ? link.to : link.from}`);
    const [p, q] = [box(a), box(b)];
    const [ya, yb] = [p.y + p.h / 2, q.y + q.h / 2];
    const out = p.left + p.width;
    const edge = (ya + yb) / 2 + (yb > ya ? -LANE / 2 + 4 : LANE / 2 - 4);
    return q.left - out >= 12
      ? [
          [out, ya],
          [out + 6, ya],
          [out + 6, yb],
          [q.left, yb],
        ]
      : [
          [out, ya],
          [out + 6, ya],
          [out + 6, edge],
          [q.left - 6, edge],
          [q.left - 6, yb],
          [q.left, yb],
        ];
  });
  // A label beside its span starts after the link lines on its row and ends before the next span.
  const labelOf = (s: (typeof spans)[number], i: number) => {
    if (!s.label) return null;
    const b = box(s);
    const need = s.label.length * CH + 8;
    if (b.width >= need) return { x: b.left + 4, inside: true };
    const [top, bottom] = [b.y, b.y + b.h];
    const next = Math.min(
      width,
      ...spans.filter((o, j) => j !== i && o.lane === s.lane && o.from >= s.to).map((o) => x(o.from)),
    );
    const lines = routes
      .flatMap((points) => points.slice(1).map((q, k) => [points[k]!, q] as const))
      .filter(([p, q]) => Math.min(p[1], q[1]) <= bottom && Math.max(p[1], q[1]) >= top)
      .map(([p, q]) => [Math.min(p[0], q[0]), Math.max(p[0], q[0])] as const)
      .sort((m, n) => m[0] - n[0]);
    let at = b.left + b.width + 4;
    for (const [from, to] of lines) if (to >= at && from - 4 < at + need) at = to + 4;
    return at + need <= next ? { x: at, inside: false } : null;
  };
  const spanKey = (e: KeyboardEvent, ref: (typeof spans)[number]["ref"]) => {
    if (ref && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      open(ref);
    }
  };
  const spanTone = (s: (typeof spans)[number], state: ReturnType<typeof tone>) =>
    s.end == null && state !== "pending" && state !== "waiting" ? "running" : state;
  const renderSpan = (s: (typeof spans)[number], i: number) => {
    const b = box(s);
    const state = tone(s.status ?? "");
    const displayTone = spanTone(s, state);
    const agent = agentOf(s.lane);
    const text = labelOf(s, i);
    const name = [s.lane, s.label, s.status].filter(Boolean).join(" · ");
    return (
      <g
        key={i}
        className="tl-span"
        data-lane={s.lane}
        data-tone={displayTone}
        data-agent={agent ? "" : undefined}
        style={agent?.style}
        role={s.ref ? "button" : undefined}
        tabIndex={s.ref ? 0 : undefined}
        aria-label={s.ref ? name : undefined}
        onPointerDown={(e) => s.ref && e.stopPropagation()}
        onPointerEnter={() => setShown(i)}
        onPointerLeave={() => setShown(null)}
        onFocus={() => setShown(i)}
        onBlur={() => setShown(null)}
        onClick={() => s.ref && open(s.ref)}
        onKeyDown={(e) => spanKey(e, s.ref)}
      >
        <title>{name}</title>
        <rect
          x={b.left}
          y={b.y}
          width={b.width}
          height={b.h}
          fill={state === "pending" ? `url(#${CSS.escape(hatch)})` : undefined}
        />
        {text && (
          <text className="span-label" data-inside={text.inside || undefined} x={text.x} y={b.y + b.h / 2} dy="0.32em">
            {s.label}
          </text>
        )}
      </g>
    );
  };
  const renderOverlay = () => (
    <>
      {nowLabelled() && (
        <text className="now" x={x(now) - 4} y={12} textAnchor="end">
          now
        </text>
      )}
      {range && (
        <Shade
          from={x(when(range.from as string))}
          to={x(when(range.to as string))}
          top={top}
          height={lanes.length * LANE}
        />
      )}
      {brush.drag && <Shade from={brush.drag[0]} to={brush.drag[1]} top={top} height={lanes.length * LANE} />}
    </>
  );
  const renderTimeline = () =>
    width > 0 && (
      <svg
        width={width}
        height={height}
        role="group"
        tabIndex={bindings?.range ? 0 : undefined}
        aria-label={`${spans.length} spans${bindings?.range ? "; drag to set a range, Escape clears it" : ""}`}
        onPointerDown={brush.down}
        onPointerMove={brush.move}
        onPointerUp={brush.up}
        onLostPointerCapture={brush.cancel}
        onKeyDown={brush.keys}
      >
        <defs>
          <pattern id={hatch} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
            <rect className="hatch-ground" width="5" height="5" />
            <line className="hatch" x1="0" y1="0" x2="0" y2="5" />
          </pattern>
          <marker id={arrow} viewBox="0 0 6 6" refX="6" refY="3" markerWidth="6" markerHeight="6" orient="auto">
            <path className="arrow" d="M0,0 L6,3 L0,6 z" />
          </marker>
        </defs>
        {lanes.map((lane, i) => (
          <line
            key={lane}
            className="lane-rule"
            x1={0}
            x2={width}
            y1={top + (i + 1) * LANE - 0.5}
            y2={top + (i + 1) * LANE - 0.5}
          />
        ))}
        {ticks.slice(1, -1).map((t) => (
          <line key={t} className="rule" x1={x(t)} x2={x(t)} y1={top} y2={top + lanes.length * LANE} />
        ))}
        <AxisLabels
          ticks={ticks.map((t) => ({ x: x(t), text: clock(t, step) }))}
          low={0}
          high={width}
          y={top + lanes.length * LANE + 16}
        />
        {routes.map((points, i) => (
          <path key={i} className="link" d={`M${points.join(" L")}`} markerEnd={`url(#${CSS.escape(arrow)})`} />
        ))}
        {spans.map(renderSpan)}
        {markers.map((m, i) => (
          <line key={i} className="marker" x1={x(m.t)} x2={x(m.t)} y1={top - 4} y2={top + lanes.length * LANE} />
        ))}
        {nowShown && <line className="now" x1={x(now)} x2={x(now)} y1={top - 4} y2={top + lanes.length * LANE} />}
        <g className="marker">
          <AxisLabels
            ticks={markers.map((m) => ({ x: x(m.t) + (m.label.length * CH) / 2 + 4, text: m.label }))}
            low={0}
            high={width}
            y={12}
          />
        </g>
        {renderOverlay()}
      </svg>
    );
  return (
    <figure className="timeline">
      <div className="timeline-grid" style={{ "--top": `${top}px` } as CSSProperties}>
        <div className="lane-names">
          {lanes.map((lane) => (
            <span key={lane} className="lane-name" title={lane} style={agentOf(lane)?.style}>
              {agentOf(lane)?.mark}
              <span className="lane-text">{lane}</span>
            </span>
          ))}
        </div>
        <div ref={ref} className="timeline-plot" data-brush={bindings?.range ? "" : undefined}>
          {renderTimeline()}
        </div>
      </div>
      <Title>
        <span className="chart-reading" aria-live="polite">
          {readingText()}
        </span>
      </Title>
    </figure>
  );
};
