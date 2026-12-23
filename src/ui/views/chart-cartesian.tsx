// Cartesian plots: choose scales and mark geometry from a chart model, then handle cursor/brush interaction in SVG.
import { useId, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { clock, formatted, niceTicks, useWidth, when, type Format } from "./common.tsx";
import { useAgents } from "./host.tsx";
import { AXIS, AxisLabels, at, atY, fitLabel, rangeOf, Shade, timeAxis, useBrush } from "./chart-axis.tsx";
import { bins, extent, fewer, OTHER, quartiles, stackedMarks } from "./chart-model.ts";
import {
  CELL,
  CH,
  datum,
  dismissReading,
  isPressed,
  keyOf,
  PLOT,
  Readout,
  short,
  type ChartProps,
  type Look,
  type Model,
  type PlotProps,
  type Reading,
  type Value,
} from "./plot.tsx";

// A path through points that keeps, per pixel column, the first, lowest, highest and last; a gap starts a new run.
function trace(points: ([number, number] | null)[]) {
  let d = "";
  let run: [number, number][] = [];
  let column: [number, number][] = [];
  const flush = () => {
    if (!column.length) return;
    const low = column.reduce((a, b) => (b[1] > a[1] ? b : a));
    const high = column.reduce((a, b) => (b[1] < a[1] ? b : a));
    const kept =
      column.length <= 4
        ? column
        : [column[0]!, ...[low, high].sort((a, b) => column.indexOf(a) - column.indexOf(b)), column.at(-1)!];
    run.push(...kept.filter((p, i) => kept.indexOf(p) === i));
    column = [];
  };
  const end = () => {
    flush();
    if (run.length) d += `M${run.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}`;
    run = [];
  };
  for (const p of points) {
    if (!p) end();
    else {
      if (column.length && Math.round(column[0]![0]) !== Math.round(p[0])) flush();
      column.push(p);
    }
  }
  end();
  return d;
}

type MarkFlags = ReturnType<typeof markFlags>;
function markFlags({ m: given, props, hidden }: PlotProps) {
  const mark = props.mark;
  const heat = mark === "heat";
  const scatter = mark === "scatter";
  const histogram = mark === "histogram";
  const shown = given.names.map((_, i) => i).filter((i) => !hidden.has(i));
  const band = ["bar", "stacked", "heat", "box", "histogram"].includes(mark) || given.kind === "category";

  return { mark, heat, scatter, histogram, shown, band };
}
function fitModel(given: Model, histogram: boolean, band: boolean, mark: ChartProps["mark"], pw: number) {
  const m = histogram
    ? bins(given, pw)
    : band && mark !== "box"
      ? fewer(given, Math.max(2, Math.floor(pw / 4)))
      : given;
  return m;
}
function histogramTicks(m: Model, shown: number[], pad: { left: number }, f: Format) {
  const ticks = niceTicks(...extent(m, "stacked", shown), 4);
  pad.left = 12 + Math.max(...ticks.map((t) => short(t, f).length)) * CH;
  return ticks;
}
function verticalAxis(
  { m: given, props, domain }: PlotProps,
  width: number,
  agentOf: ReturnType<typeof useAgents>,
  { mark, heat, histogram, shown }: MarkFlags,
  f: Format,
) {
  const nameWidth = Math.min(
    width * 0.4,
    Math.max(0, ...given.names.map((n) => n.length)) * CH + (given.names.some((n) => agentOf(n)) ? 16 : 0),
  );
  const [lo, hi] = domain ?? extent(given, mark, shown);
  const yTicks = heat || histogram ? [] : niceTicks(lo, hi, 4);
  const bubble = mark === "scatter" && props.size;
  const pad = {
    left: (bubble ? 24 : 12) + (heat ? nameWidth : Math.max(...yTicks.map((t) => short(t, f).length), 1) * CH),
    right: bubble ? 20 : 12,
    top: bubble ? 20 : 8,
  };
  return { lo, hi, yTicks, bubble, pad };
}

// Keep the full type scale at chat widths; shorten the grid, not its labels.
function verticalHeight(m: Model, heat: boolean, title: PlotProps["title"], width: number) {
  return heat
    ? m.names.length * CELL
    : title !== undefined
      ? PLOT * 0.625
      : Math.max(144, Math.min(PLOT, Math.round(width * 0.4)));
}

function verticalLayout(view: PlotProps, width: number, agentOf: ReturnType<typeof useAgents>, flags: MarkFlags) {
  const { m: given, props, title } = view;
  const { mark, heat, histogram, shown, band } = flags;
  const f = (props.format ?? "number") as Format;
  const { lo, hi, yTicks, bubble, pad } = verticalAxis(view, width, agentOf, flags, f);
  const pw = Math.max(0, width - pad.left - pad.right);
  const m = fitModel(given, histogram, band, mark, pw);
  const { xs } = m;
  // Folding categories can make “other” much taller than any individual input.
  let ticks = yTicks;
  if (histogram) ticks = histogramTicks(m, shown, pad, f);
  else if (m !== given && !heat) {
    const [min, max] = extent(m, mark, shown);
    ticks = niceTicks(Math.min(lo, min), Math.max(hi, max), 4);
    pad.left = 12 + Math.max(...ticks.map((t) => short(t, f).length)) * CH;
  }
  const [heatLow, heatHigh] = heat && m !== given ? extent(m, mark, shown) : [lo, hi];
  const heatMax = Math.max(Math.abs(heatLow), Math.abs(heatHigh));
  const plotWidth = Math.max(0, width - pad.left - pad.right);
  const plotHeight = verticalHeight(m, heat, title, width);
  const axisY = pad.top + plotHeight + (bubble ? 12 : 0);
  const height = axisY + AXIS;

  return { f, m, xs, pad, ticks, plotWidth, plotHeight, axisY, height, heatMax, heatLow };
}
type VerticalLayout = ReturnType<typeof verticalLayout>;
function xDomain(m: Model, band: boolean) {
  const { xs } = m;
  const now = Date.now();
  let step = xs.length < 2 ? 1 : Infinity;
  let largest = 0;
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i]! - xs[i - 1]!;
    step = Math.min(step, gap);
    largest = Math.max(largest, gap);
  }
  const live = m.kind === "time" && !band && xs.length > 0 && now >= xs.at(-1)! && now - xs.at(-1)! <= largest;
  const [x0, x1] = [xs[0] ?? 0, live ? now : (xs.at(-1) ?? 1)];
  return { now, live, step, x0, x1 };
}
function horizontalScale({ m, xs, pad, ticks, plotWidth, plotHeight }: VerticalLayout, { band, histogram }: MarkFlags) {
  const { now, live, step, x0, x1 } = xDomain(m, band);
  const bw = plotWidth / Math.max(1, xs.length);
  const indexOf = band ? new Map(xs.map((x, i) => [x, i])) : null;
  const sx = (x: number) =>
    band
      ? pad.left + ((indexOf!.get(x) ?? 0) + 0.5) * bw
      : pad.left + (x1 === x0 ? plotWidth / 2 : ((x - x0) / (x1 - x0)) * plotWidth);
  const [y0, y1] = [ticks[0] ?? 0, ticks.at(-1) ?? 1];
  const sy = (y: number) => pad.top + plotHeight - ((y - y0) / (y1 - y0 || 1)) * plotHeight;
  const binWidth = histogram && xs.length > 1 ? xs[1]! - xs[0]! : 0;

  return { now, live, step, x0, x1, bw, sx, sy, binWidth };
}
type HorizontalScale = ReturnType<typeof horizontalScale>;
function horizontalTicks(
  { m, xs, pad, plotWidth }: VerticalLayout,
  { histogram, band }: MarkFlags,
  { step, x0, x1, bw, sx, binWidth }: HorizontalScale,
) {
  const label = (x: number, unit?: number) =>
    x === Infinity
      ? OTHER
      : histogram
        ? `${short(x)}–${short(x + binWidth)}`
        : m.kind === "time"
          ? clock(x, unit ?? step)
          : m.kind === "number"
            ? short(x)
            : String(m.raw(x));
  const xTicks = histogram
    ? [...xs, (xs.at(-1) ?? 0) + binWidth].map((x, i) => ({ at: pad.left + i * bw, text: short(x) }))
    : band
      ? (() => {
          const every = Math.ceil(
            (xs.length * (xs.reduce((n, x) => Math.max(n, label(x).length), 0) * CH + 16)) / Math.max(1, plotWidth),
          );
          const folded = xs.at(-1) === Infinity;
          return xs
            .filter((x, i) => x === Infinity || (i % every === 0 && (!folded || i + every < xs.length)))
            .map((x) => ({ at: sx(x), text: label(x) }));
        })()
      : m.kind === "time"
        ? (() => {
            const t = timeAxis(x0, x1, plotWidth);
            return t.ticks.filter((x) => x >= x0 && x <= x1).map((x) => ({ at: sx(x), text: clock(x, t.step) }));
          })()
        : niceTicks(x0, x1, plotWidth / 80)
            .filter((x) => x >= x0 && x <= x1)
            .map((x) => ({ at: sx(x), text: short(x) }));

  return { label, xTicks };
}
function scatterData({ props, hidden }: PlotProps, { m, plotWidth }: VerticalLayout, { scatter }: MarkFlags) {
  // Scatter points by series, in x order for the arrow keys, at most one per two-pixel cell.
  const dots = scatter ? m.points.filter((p) => !hidden.has(p.s)).sort((a, b) => a.x - b.x || a.y - b.y) : [];
  const largest = scatter && props.size ? dots.reduce((n, p) => Math.max(n, p.size ?? 0), 0) || 1 : 0;
  const radius = (p: { size?: number | undefined }) =>
    props.size ? 2 + Math.sqrt(Math.max(0, p.size ?? 0) / largest) * 14 : dots.length > plotWidth ? 1.5 : 3;

  return { dots, radius };
}
type ScatterData = ReturnType<typeof scatterData>;
function usePlotBrush(
  brushed: PlotProps["range"],
  { m, xs, pad, plotWidth }: VerticalLayout,
  { band }: MarkFlags,
  { sx, bw, x0, x1 }: HorizontalScale,
) {
  const brush = useBrush(brushed?.value, brushed?.path, (a, b) => {
    const invert = (px: number) =>
      band
        ? xs[Math.min(xs.length - 1, Math.max(0, Math.floor((px - pad.left) / bw)))]!
        : x0 + ((Math.min(pad.left + plotWidth, Math.max(pad.left, px)) - pad.left) / (plotWidth || 1)) * (x1 - x0);
    const [from, to] = [invert(a), invert(b)];
    if (band) return { from: m.raw(from), to: m.raw(to) };
    return m.kind === "time"
      ? { from: new Date(from).toISOString(), to: new Date(to).toISOString() }
      : { from: +from.toPrecision(6), to: +to.toPrecision(6) };
  });
  const range = rangeOf(brushed?.value);
  const place = (v: Value, end: boolean) => {
    const x =
      m.kind === "time" ? when(v as string) : m.kind === "number" ? (v as number) : xs.find((x) => m.raw(x) === v);
    if (x === undefined || Number.isNaN(x)) return null;
    return band ? sx(x) + (end ? bw / 2 : -bw / 2) : sx(x);
  };
  const ranged = range && ([place(range.from, false), place(range.to, true)] as const);

  return { brush, ranged };
}
function plotReadings(
  { looks: look }: PlotProps,
  { m, f }: VerticalLayout,
  { mark, shown }: MarkFlags,
  agentOf: ReturnType<typeof useAgents>,
) {
  const rows = (x: number, only?: number | null): Reading[] =>
    shown
      .filter((s) => only == null || s === only)
      .map((s) => ({
        name: m.names[s]!,
        value: formatted(m.value(x, s), f),
        look: look[s],
        mark: agentOf(m.names[s]!)?.mark,
      }));
  return { rows, boxes: mark === "box" ? boxSummaries(m, shown) : null };
}

// Group once instead of scanning the entire input for each box.
function boxSummaries(m: Model, shown: number[]) {
  const samples = new Map<number, Map<number, number[]>>();
  for (const { x, s, y } of m.points) {
    const group = samples.get(x) ?? samples.set(x, new Map()).get(x)!;
    const values = group.get(s) ?? group.set(s, []).get(s)!;
    values.push(y);
  }
  return new Map(m.xs.map((x) => [x, shown.map((s) => quartiles(samples.get(x)?.get(s) ?? []))]));
}
type PlotReadings = ReturnType<typeof plotReadings>;
type Cursor = { i: number; s: number | null };
function pickStack(m: Model, shown: number[], x: number, py: number, sy: (v: number) => number) {
  let base = 0;
  for (const s of shown) {
    const v = m.value(x, s) ?? 0;
    if (!v || (v < 0 ? py <= sy(0) : py > sy(0))) continue;
    if (v > 0 ? py >= sy(base + v) : py <= sy(base + v)) return s;
    base += v;
  }
  return null;
}
// Numeric and time coordinates are ordered. A cursor should not scan a whole history.
function nearestX(xs: number[], sx: (x: number) => number, px: number) {
  let low = 0;
  let high = xs.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sx(xs[mid]!) < px) low = mid + 1;
    else high = mid;
  }
  return low > 0 && px - sx(xs[low - 1]!) <= sx(xs[low]!) - px ? low - 1 : low;
}

// Two or three categories should still read as bars rather than blocks of solid colour.
const barWidth = (band: number) => Math.min(112, band * 0.72);
function plotPicker(
  { m, xs, pad }: VerticalLayout,
  { mark, heat, scatter, shown, band }: MarkFlags,
  { sx, sy, bw }: HorizontalScale,
  { dots }: ScatterData,
) {
  // The datum under the pointer or the keys: x, and a series when one is told apart.
  const pick = (px: number, py: number): { i: number; s: number | null } | null => {
    if (!xs.length) return null;
    if (scatter) {
      let best = -1;
      let distance = Infinity;
      dots.forEach((p, i) => {
        const d = Math.hypot(sx(p.x) - px, sy(p.y) - py);
        if (d < distance) [best, distance] = [i, d];
      });
      return best < 0 ? null : { i: best, s: dots[best]!.s };
    }
    const i = band ? Math.min(xs.length - 1, Math.max(0, Math.floor((px - pad.left) / bw))) : nearestX(xs, sx, px);
    const x = xs[i]!;
    return { i, s: pickSeries(x, px, py) };
  };
  const pickSeries = (x: number, px: number, py: number): number | null => {
    if (heat) return Math.min(m.names.length - 1, Math.max(0, Math.floor((py - pad.top) / CELL)));
    if (shown.length < 2) return shown[0] ?? null;
    if (mark === "bar" || mark === "box") {
      const inner = mark === "box" ? bw * 0.6 : barWidth(bw);
      const beside = shown.filter((s) => (mark === "box" ? true : m.value(x, s) !== undefined));
      const k = Math.floor(((px - (sx(x) - inner / 2)) / inner) * beside.length);
      return beside[Math.min(beside.length - 1, Math.max(0, k))] ?? null;
    }
    if (stackedMarks.has(mark)) {
      return pickStack(m, shown, x, py, sy);
    }
    const near = shown
      .filter((s) => m.value(x, s) !== undefined)
      .sort((a, b) => Math.abs(sy(m.value(x, a)!) - py) - Math.abs(sy(m.value(x, b)!) - py));
    return near[0] ?? null;
  };
  return pick;
}
function scatterDatum(props: ChartProps, m: Model, p: Model["points"][number] | undefined) {
  if (!p) return null;
  return { ...datum(props, m, p.x, p.s, p.y), ...(props.size ? { [keyOf(props.size)]: p.size ?? null } : {}) };
}
function plotDatum(
  { props }: PlotProps,
  { m, xs }: VerticalLayout,
  { scatter, mark, shown }: MarkFlags,
  { dots }: ScatterData,
  { boxes }: PlotReadings,
) {
  const datumAt = (r: { i: number; s: number | null }) => {
    if (scatter) return scatterDatum(props, m, dots[r.i]);
    const x = xs[r.i];
    if (x === undefined) return null;
    if (mark === "box") {
      const box = boxes?.get(x)?.[shown.indexOf(r.s ?? -1)];
      return box?.n ? datum(props, m, x, r.s, box.median) : null;
    }
    return datum(
      props,
      m,
      x,
      r.s,
      r.s === null ? shown.reduce((sum, s) => sum + (m.value(x, s) ?? 0), 0) : m.value(x, r.s),
    );
  };

  return datumAt;
}
function cursorMove(key: string, reading: Cursor | null, shown: number[], count: number) {
  const r = reading ?? { i: key === "ArrowLeft" || key === "End" ? count - 1 : 0, s: shown[0] ?? null };
  const move: Record<string, () => { i: number; s: number | null }> = {
    ArrowLeft: () => ({ ...r, i: reading ? Math.max(0, r.i - 1) : r.i }),
    ArrowRight: () => ({ ...r, i: reading ? Math.min(count - 1, r.i + 1) : r.i }),
    Home: () => ({ ...r, i: 0 }),
    End: () => ({ ...r, i: count - 1 }),
    ArrowUp: () => ({ ...r, s: shown[Math.max(0, shown.indexOf(r.s ?? shown[0] ?? -1) - 1)] ?? null }),
    ArrowDown: () => ({
      ...r,
      s: shown[Math.min(shown.length - 1, shown.indexOf(r.s ?? shown[0] ?? -1) + 1)] ?? null,
    }),
  };
  return move[key];
}
function plotKeys(
  brush: ReturnType<typeof useBrush>,
  reading: Cursor | null,
  setReading: (reading: Cursor | null) => void,
  { scatter, shown }: MarkFlags,
  count: number,
  datumAt: ReturnType<typeof plotDatum>,
  press: PlotProps["press"],
) {
  const keys = (e: KeyboardEvent) => {
    brush.keys(e);
    if (dismissReading(e, !!reading, () => setReading(null))) return;
    if (!count) return;
    const action = cursorMove(e.key, reading, shown, count);
    if (action && !(scatter && ["ArrowUp", "ArrowDown"].includes(e.key))) {
      e.preventDefault();
      setReading(action());
    } else if ((e.key === "Enter" || e.key === " ") && reading) {
      e.preventDefault();
      const d = datumAt(reading);
      if (d) press(d);
    }
  };

  return keys;
}
function readoutRows(
  x: number,
  reading: Cursor,
  { m, f }: Pick<VerticalLayout, "m" | "f">,
  { heat, mark, histogram, shown }: Pick<MarkFlags, "heat" | "mark" | "histogram" | "shown">,
  { rows, boxes }: PlotReadings,
  look: Look[],
) {
  let lines: Reading[];
  if (heat) lines = rows(x, reading.s);
  else if (mark === "box")
    lines = shown.flatMap((s, k) => {
      if (reading.s !== null && s !== reading.s) return [];
      const q = boxes!.get(x)![k]!;
      if (!q.n) return [{ name: m.names[s]!, value: "No samples", look: look[s] }];
      const name = shown.length > 1 ? `${m.names[s]} ` : "";
      return [
        { name: `${name}median`, value: formatted(q.median, f), look: look[s] },
        { name: `${name}middle half`, value: `${short(q.q1, f)} – ${short(q.q3, f)}` },
        { name: `${name}rows`, value: formatted(q.n, "number") },
      ];
    });
  else {
    lines = rows(x).map((r, k) => ({
      ...r,
      active: shown.length > 1 && shown[k] === reading.s,
    }));
    if ((mark === "stacked" || mark === "area" || histogram) && shown.length > 1)
      lines.push({
        name: "total",
        total: true,
        value: formatted(
          shown.reduce((sum, s) => sum + (m.value(x, s) ?? 0), 0),
          f,
        ),
      });
  }
  return lines;
}
function plotReadout(
  reading: Cursor | null,
  { props, looks: look }: PlotProps,
  { m, xs, f }: VerticalLayout,
  { scatter, heat, mark, histogram, shown }: MarkFlags,
  { sx }: HorizontalScale,
  { dots }: ScatterData,
  { rows, boxes }: PlotReadings,
  label: (x: number) => string,
  width: number,
  agentOf: ReturnType<typeof useAgents>,
) {
  let readout: ReactNode = null;
  let cross: number | null = null;
  if (reading && (scatter ? reading.i < dots.length : reading.i < xs.length)) {
    if (scatter) {
      const p = dots[reading.i]!;
      cross = sx(p.x);
      const extra = props.size ? [{ name: keyOf(props.size), value: formatted(p.size, "number") }] : [];
      readout = (
        <Readout
          x={cross}
          width={width}
          head={label(p.x)}
          rows={[
            { name: m.names[p.s]!, value: formatted(p.y, f), look: look[p.s], mark: agentOf(m.names[p.s]!)?.mark },
            ...extra,
          ]}
        />
      );
    } else {
      const x = xs[reading.i]!;
      cross = sx(x);
      const lines = readoutRows(x, reading, { m, f }, { heat, mark, histogram, shown }, { rows, boxes }, look);
      readout = (
        <Readout
          x={cross}
          width={width}
          head={heat ? `${m.names[reading.s ?? 0]} · ${label(x)}` : label(x)}
          rows={lines}
        />
      );
    }
  }

  return { readout, cross };
}
type MarkContext = {
  view: PlotProps;
  layout: VerticalLayout;
  flags: MarkFlags;
  scale: HorizontalScale;
  scatter: ScatterData;
  readings: PlotReadings;
  patternId: string;
  agentOf: ReturnType<typeof useAgents>;
};
function seriesLook({ view: { looks: look, focus } }: MarkContext, s: number) {
  return { ...look[s], className: "series", "data-active": focus === s || undefined };
}
// The cursor moves independently of the paths, quartiles and sampled point clouds.
function readingMarks(ctx: MarkContext, reading: Cursor | null) {
  if (!reading) return null;
  const {
    layout: { m, xs, pad },
    flags: { mark, shown },
    scale: { sx, sy, bw },
    scatter,
  } = ctx;
  const dot = (s: number, x: number, y: number, r = 3.5) => (
    <g key={s} {...seriesLook(ctx, s)}>
      <circle className="reading-dot" cx={sx(x)} cy={sy(y)} r={r} />
    </g>
  );
  if (mark === "scatter") {
    const p = scatter.dots[reading.i];
    return p && dot(p.s, p.x, p.y, scatter.radius(p) + 1.5);
  }
  const x = xs[reading.i];
  if (x === undefined) return null;
  if (mark === "heat" && reading.s !== null)
    return (
      <rect
        className="reading-cell"
        x={pad.left + reading.i * bw + 0.5}
        y={pad.top + reading.s * CELL + 0.5}
        width={Math.max(1, bw - 1)}
        height={CELL - 1}
      />
    );
  if (mark !== "area" && mark !== "line") return null;
  let up = 0;
  let down = 0;
  return shown.map((s) => {
    const value = m.value(x, s);
    if (mark === "line") return value === undefined ? null : dot(s, x, value);
    const v = value ?? 0;
    return dot(s, x, v < 0 ? (down += v) : (up += v));
  });
}
function lineMarks(ctx: MarkContext) {
  const {
    view: { pressed, props },
    layout: { m, xs },
    flags: { shown },
    scale: { sx, sy },
  } = ctx;
  const marks: ReactNode[] = [];
  const series = (s: number) => seriesLook(ctx, s);
  for (const s of shown) {
    const own = xs.map((x) => (m.value(x, s) === undefined ? null : ([sx(x), sy(m.value(x, s)!)] as [number, number])));
    const isolated: ReactNode[] = [];
    own.forEach((p, i) => {
      if (p && !own[i - 1] && !own[i + 1]) isolated.push(<circle key={i} cx={p[0]} cy={p[1]} r="3" />);
    });
    const chosen = pressed && xs.find((x) => isPressed(pressed, props, m, x, s) && m.value(x, s) !== undefined);
    marks.push(
      <g key={s} {...series(s)}>
        <path d={trace(own)} />
        {isolated}
        {chosen != null && <circle className="picked" cx={sx(chosen)} cy={sy(m.value(chosen, s)!)} r="5" />}
      </g>,
    );
  }
  return marks;
}
function scatterPath(
  dots: Model["points"],
  s: number,
  sx: (v: number) => number,
  sy: (v: number) => number,
  radius: ScatterData["radius"],
) {
  const seen = new Set<string>();
  let d = "";
  for (const p of dots) {
    if (p.s !== s) continue;
    const [cx, cy, r] = [sx(p.x), sy(p.y), radius(p)];
    const cell = `${Math.round(cx / 2)},${Math.round(cy / 2)},${Math.round(r)}`;
    if (seen.has(cell)) continue;
    seen.add(cell);
    d += `M${(cx - r).toFixed(1)},${cy.toFixed(1)}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
  }
  return d;
}
function scatterMarks(ctx: MarkContext) {
  const {
    view: { pressed, props },
    layout: { m },
    flags: { shown },
    scale: { sx, sy },
    scatter: { dots, radius },
  } = ctx;
  const marks: ReactNode[] = [];
  const series = (s: number) => seriesLook(ctx, s);

  for (const s of shown) {
    const d = scatterPath(dots, s, sx, sy, radius);
    const chosen =
      pressed &&
      dots.find((p) => p.s === s && isPressed(pressed, props, m, p.x, s) && pressed[keyOf(props.y ?? "count")] === p.y);
    marks.push(
      <g key={s} {...series(s)} data-bubbles={props.size ? "" : undefined}>
        <path className="points" d={d} />
        {chosen && <circle className="picked" cx={sx(chosen.x)} cy={sy(chosen.y)} r={radius(chosen) + 2} />}
      </g>,
    );
  }
  return marks;
}
function areaMarks(ctx: MarkContext) {
  const {
    layout: { m, xs },
    flags: { shown },
    scale: { sx, sy },
  } = ctx;
  const marks: ReactNode[] = [];
  const series = (s: number) => seriesLook(ctx, s);

  const up = xs.map(() => 0);
  const down = xs.map(() => 0);
  for (const s of shown) {
    const lower = xs.map((x, i) => ((m.value(x, s) ?? 0) < 0 ? down : up)[i]!);
    const upper = xs.map((x, i) => {
      const v = m.value(x, s) ?? 0;
      return ((v < 0 ? down : up)[i] = lower[i]! + v);
    });
    const top = xs.map((x, i) => [sx(x), sy(upper[i]!)] as [number, number]);
    const bottom = xs.map((x, i) => [sx(x), sy(lower[i]!)] as [number, number]).reverse();
    const outline = trace(top);
    marks.push(
      <g key={s} {...series(s)}>
        {xs.length > 1 ? (
          <path className="fill" d={`${outline}L${trace(bottom).slice(1)}Z`} />
        ) : (
          <circle cx={sx(xs[0]!)} cy={sy(upper[0]!)} r="3" />
        )}
        {xs.length > 1 && <path d={outline} />}
      </g>,
    );
  }
  return marks;
}
function barsMarks(ctx: MarkContext) {
  const {
    view: { pressed, props, looks: look },
    layout: { m, xs },
    flags: { shown, mark, histogram },
    scale: { sx, sy, bw },
    patternId,
  } = ctx;
  const marks: ReactNode[] = [];
  const series = (s: number) => seriesLook(ctx, s);

  const inner = histogram ? bw : barWidth(bw);
  const up = xs.map(() => 0);
  const down = xs.map(() => 0);
  shown.forEach((s) => {
    const bars = xs.flatMap((x, i) => {
      const v = m.value(x, s);
      if (v === undefined || (histogram && v === 0)) return [];
      const beside = mark === "bar" ? shown.filter((o) => m.value(x, o) !== undefined) : [s];
      const each = inner / beside.length;
      const left = sx(x) - inner / 2 + beside.indexOf(s) * each;
      const stack = mark !== "bar" ? (v >= 0 ? up : down) : null;
      const from = stack ? stack[i]! : 0;
      if (stack) stack[i] = from + v;
      const [a, b] = [sy(from), sy(from + v)];
      return [
        <rect
          key={x}
          x={left}
          y={Math.min(a, b)}
          width={Math.max(1, each)}
          height={Math.max(1, Math.abs(b - a))}
          data-picked={isPressed(pressed, props, m, x, s) || undefined}
        />,
      ];
    });
    marks.push(
      <g key={s} {...series(s)} fill={look[s]?.["data-k"] === 3 ? `url(#${CSS.escape(patternId)})` : undefined}>
        {bars}
      </g>,
    );
  });
  return marks;
}
function boxMarks(ctx: MarkContext) {
  const {
    view: { pressed, props },
    layout: { m, xs },
    flags: { shown },
    scale: { sx, sy, bw },
    readings: { boxes },
  } = ctx;
  const marks: ReactNode[] = [];
  const series = (s: number) => seriesLook(ctx, s);
  if (!boxes) return marks;

  const inner = bw * 0.6;
  shown.forEach((s, k) => {
    const each = inner / shown.length;
    marks.push(
      <g key={s} {...series(s)} className="series box">
        {xs.map((x) => {
          const q = boxes.get(x)![k]!;
          if (!q.n) return null;
          const left = sx(x) - inner / 2 + k * each;
          const mid = left + each / 2;
          return (
            <g key={x} data-picked={isPressed(pressed, props, m, x, s) || undefined}>
              <line className="whisker" x1={mid} x2={mid} y1={sy(q.high)} y2={sy(q.q3)} />
              <line className="whisker" x1={mid} x2={mid} y1={sy(q.q1)} y2={sy(q.low)} />
              <rect x={left + 1} y={sy(q.q3)} width={Math.max(1, each - 2)} height={Math.max(1, sy(q.q1) - sy(q.q3))} />
              <line className="median" x1={left + 1} x2={left + each - 1} y1={sy(q.median)} y2={sy(q.median)} />
              {q.out.map((v, j) => (
                <circle key={j} className="outlier" cx={mid} cy={sy(v)} r="2" />
              ))}
            </g>
          );
        })}
      </g>,
    );
  });
  return marks;
}
function heatValue(
  v: number | undefined,
  text: string,
  share: number,
  pad: { left: number; top: number },
  i: number,
  s: number,
  bw: number,
) {
  return (
    v !== undefined &&
    bw >= text.length * CH + 8 && (
      <text
        className="cell-value"
        data-strong={share > 0.55 || undefined}
        x={pad.left + (i + 0.5) * bw}
        y={pad.top + s * CELL + CELL / 2}
        dy="0.32em"
        textAnchor="middle"
      >
        {text}
      </text>
    )
  );
}
function heatMarks(ctx: MarkContext) {
  const {
    view: { pressed, props },
    layout: { m, xs, pad, f },
    scale: { bw },
    agentOf,
  } = ctx;
  const marks: ReactNode[] = [];

  const most = ctx.layout.heatMax;
  m.names.forEach((name, s) =>
    marks.push(
      <g key={s} className="heat-row" {...(agentOf(name) ? { style: agentOf(name)!.style, "data-agent": "" } : {})}>
        <text
          className="axis heat-name"
          x={pad.left - 8}
          y={pad.top + s * CELL + CELL / 2}
          dy="0.32em"
          textAnchor="end"
        >
          {fitLabel(name, pad.left - 12)}
        </text>
        {xs.map((x, i) => {
          const v = m.value(x, s);
          const share = v === undefined ? 0 : Math.abs(v) / (most || 1);
          const text = short(v ?? 0, f);
          return (
            <g key={x}>
              <rect
                className="cell"
                data-empty={v === undefined || undefined}
                data-picked={isPressed(pressed, props, m, x, s) || undefined}
                x={pad.left + i * bw + 0.5}
                y={pad.top + s * CELL + 0.5}
                width={Math.max(1, bw - 1)}
                height={CELL - 1}
                style={{ "--share": `${Math.round(8 + share * 92)}%` } as CSSProperties}
              />
              {heatValue(v, text, share, pad, i, s, bw)}
            </g>
          );
        })}
      </g>,
    ),
  );
  return marks;
}
function plotMarks(ctx: MarkContext) {
  switch (ctx.flags.mark) {
    case "line":
      return lineMarks(ctx);
    case "scatter":
      return scatterMarks(ctx);
    case "area":
      return areaMarks(ctx);
    case "bar":
    case "stacked":
    case "histogram":
      return barsMarks(ctx);
    case "box":
      return boxMarks(ctx);
    case "heat":
      return heatMarks(ctx);
    default:
      return [];
  }
}
type PlotGraphicProps = {
  ctx: MarkContext;
  marks: ReactNode;
  reading: Cursor | null;
  ref: ReturnType<typeof useWidth<HTMLDivElement>>[0];
  width: number;
  brush: ReturnType<typeof useBrush>;
  ranged: ReturnType<typeof usePlotBrush>["ranged"];
  keys: ReturnType<typeof plotKeys>;
  pick: ReturnType<typeof plotPicker>;
  datumAt: ReturnType<typeof plotDatum>;
  setReading: (r: Cursor | null) => void;
  xTicks: ReturnType<typeof horizontalTicks>["xTicks"];
  readout: ReactNode;
  cross: number | null;
};
function plotAriaLabel(props: ChartProps, title: string | undefined, brushed: PlotProps["range"]) {
  return `${props.title ?? `${props.mark} chart`}${title ? ` · ${title}` : ""}; arrow keys read each point, Enter picks it${brushed?.path ? "; drag to set a range, Escape clears it" : ""}`;
}
function BrushOverlay({
  ranged,
  brush,
  pad,
  plotHeight,
}: Pick<PlotGraphicProps, "ranged" | "brush"> & Pick<VerticalLayout, "pad" | "plotHeight">) {
  return (
    <>
      {" "}
      {ranged && ranged[0] !== null && ranged[1] !== null && (
        <Shade from={ranged[0]} to={ranged[1]} top={pad.top} height={plotHeight} />
      )}
      {brush.drag && <Shade from={brush.drag[0]} to={brush.drag[1]} top={pad.top} height={plotHeight} />}
    </>
  );
}
function readingBand(
  { flags: { band, heat }, layout: { pad, plotHeight }, scale: { bw } }: MarkContext,
  cross: number | null,
) {
  return (
    <>
      {" "}
      {band && cross !== null && !heat && (
        <rect className="band" x={cross - bw / 2} y={pad.top} width={bw} height={plotHeight} />
      )}
    </>
  );
}
function PlotSvg({
  ctx,
  marks,
  reading,
  width,
  brush,
  ranged,
  keys,
  pick,
  datumAt,
  setReading,
  xTicks,
  cross,
}: Omit<PlotGraphicProps, "ref" | "readout">) {
  const {
    view: { props, title, press, range: brushed },
    layout: { f, pad, plotWidth, plotHeight, height, ticks },
    flags: { band },
    scale: { sx, sy, now, live },
    patternId,
  } = ctx;
  return (
    <svg
      width={width}
      height={height}
      role="img"
      tabIndex={0}
      aria-label={plotAriaLabel(props, title, brushed)}
      onKeyDown={keys}
      onBlur={() => setReading(null)}
      onPointerDown={brush.down}
      onLostPointerCapture={brush.cancel}
      onPointerMove={(e) => (brush.move(e), setReading(pick(at(e), atY(e))))}
      onPointerUp={(e) => {
        if (brush.up(e)) return;
        const r = pick(at(e), atY(e));
        const d = r && datumAt(r);
        if (d) press(d);
      }}
      onPointerLeave={() => setReading(null)}
    >
      <defs>
        <pattern id={patternId} width="4" height="4" patternUnits="userSpaceOnUse">
          <rect className="dots-ground" width="4" height="4" />
          <circle className="dots" cx="2" cy="2" r="1" />
        </pattern>
      </defs>
      {ticks.map((t) => (
        <g key={t} className="grid" data-zero={t === 0 || undefined}>
          <line x1={pad.left} x2={pad.left + plotWidth} y1={Math.round(sy(t)) + 0.5} y2={Math.round(sy(t)) + 0.5} />
          <text x={pad.left - 8} y={sy(t)} dy="0.32em" textAnchor="end">
            {short(t, f)}
          </text>
        </g>
      ))}
      <AxisLabels
        ticks={xTicks.map((t) => ({ x: t.at, text: t.text }))}
        low={0}
        high={width}
        y={ctx.layout.axisY + 16}
      />
      {readingBand(ctx, cross)}
      {marks}
      {readingMarks(ctx, reading)}
      {!band && cross !== null && (
        <line className="crosshair" x1={cross} x2={cross} y1={pad.top} y2={pad.top + plotHeight} />
      )}
      {live && (
        <g className="now">
          <line x1={sx(now)} x2={sx(now)} y1={pad.top} y2={pad.top + plotHeight} />
          <text x={sx(now) - 4} y={pad.top + 10} textAnchor="end">
            now
          </text>
        </g>
      )}
      <BrushOverlay {...{ ranged, brush, pad, plotHeight }} />
    </svg>
  );
}
function emptyPlotText(m: Model, props: ChartProps, shown: number[]) {
  if (m.points.length && !shown.length) return "All series hidden.";
  if (!m.given) return "No rows yet.";
  return props.y ? `No row has a number in “${props.y}”.` : `No row has “${props.x}”.`;
}
function plotEmpty({ flags, scatter, layout }: PlotGraphicProps["ctx"]) {
  return !(flags.scatter ? scatter.dots.length : layout.xs.length) || !flags.shown.length;
}

function PlotGraphic({
  ctx,
  marks,
  reading,
  ref,
  width,
  brush,
  ranged,
  keys,
  pick,
  datumAt,
  setReading,
  xTicks,
  readout,
  cross,
}: PlotGraphicProps) {
  const {
    view: { props, title, focus, range: brushed },
    layout: { m, f },
    flags: { heat },
  } = ctx;
  const empty = plotEmpty(ctx);
  return (
    <div className="chart-cell">
      {title !== undefined && <p className="facet-title">{title}</p>}
      <div ref={ref} className="chart-plot" data-focus={focus ?? undefined} data-brush={brushed?.path ? "" : undefined}>
        {empty ? (
          <p className="chart-empty">{emptyPlotText(m, props, ctx.flags.shown)}</p>
        ) : (
          width > 0 && (
            <PlotSvg
              {...{ ctx, marks, reading, width, brush, ranged, keys, pick, datumAt, setReading, xTicks, cross }}
            />
          )
        )}
        {readout}
      </div>
      {heat && !empty && (
        <p className="heat-scale">
          <span>{short(0, f)}</span>
          <i aria-hidden="true" />
          <span>
            {ctx.layout.heatLow < 0 ? "±" : ""}
            {short(ctx.layout.heatMax, f)}
          </span>
        </p>
      )}
    </div>
  );
}

export function Plot(view: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const agentOf = useAgents();
  const patternId = useId();
  const flags = markFlags(view);
  const layout = verticalLayout(view, width, agentOf, flags);
  const scale = horizontalScale(layout, flags);
  const { label, xTicks } = horizontalTicks(layout, flags, scale);
  const scatter = scatterData(view, layout, flags);
  const readings = plotReadings(view, layout, flags, agentOf);
  const ctx = { view, layout, flags, scale, scatter, readings, patternId, agentOf };
  return (
    <PlotInteraction
      {...{ ctx, ref, width, xTicks, label }}
      marks={width > 0 && !plotEmpty(ctx) ? plotMarks(ctx) : null}
    />
  );
}

// Local cursor and brush updates reuse the exact same marks until data or geometry changes.
function PlotInteraction({
  ctx,
  ref,
  width,
  xTicks,
  label,
  marks,
}: Pick<PlotGraphicProps, "ctx" | "ref" | "width" | "xTicks" | "marks"> & { label: (x: number) => string }) {
  const { view, layout, flags, scale, scatter, readings, agentOf } = ctx;
  const [reading, setReading] = useState<Cursor | null>(null);
  const { brush, ranged } = usePlotBrush(view.range, layout, flags, scale);
  const pick = plotPicker(layout, flags, scale, scatter);
  const datumAt = plotDatum(view, layout, flags, scatter, readings);
  const keys = plotKeys(
    brush,
    reading,
    setReading,
    flags,
    flags.scatter ? scatter.dots.length : layout.xs.length,
    datumAt,
    view.press,
  );
  const { readout, cross } = plotReadout(reading, view, layout, flags, scale, scatter, readings, label, width, agentOf);
  return (
    <PlotGraphic
      {...{ ctx, marks, reading, ref, width, brush, ranged, keys, pick, datumAt, setReading, xTicks, readout, cross }}
    />
  );
}

// Bars along x, a row per category with its name before it: for long names and rankings. More rows than the window
// shows fold into one.
export function Rows({ m: given, props, looks: look, hidden, focus, domain, title, pressed, press }: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const agentOf = useAgents();
  const [reading, setReading] = useState<{ i: number; s: number | null } | null>(null);
  const f = (props.format ?? "number") as Format;
  const shown = given.names.map((_, i) => i).filter((i) => !hidden.has(i));
  const m = fewer(given, Math.max(2, Math.floor(innerHeight / CELL)));
  const stacked = props.mark === "stacked";
  const [low, high] = extent(m, props.mark, shown);
  const [lo, hi] = domain ? [Math.min(domain[0], low), Math.max(domain[1], high)] : [low, high];
  const ticks = niceTicks(lo, hi, Math.max(2, width / 120));
  const names = m.xs.map((x) => String(m.raw(x)));
  const nameWidth = Math.min(width * 0.4, Math.max(...names.map((n) => n.length)) * CH + 8);
  const left = nameWidth + 8;
  const pw = Math.max(0, width - left - 12);
  const sx = (v: number) => left + ((v - ticks[0]!) / (ticks.at(-1)! - ticks[0]! || 1)) * pw;
  const row = (i: number) => 4 + i * CELL;
  const height = row(m.xs.length) + AXIS;
  const value = (i: number, s: number) => m.value(m.xs[i]!, s);
  const pickStack = (i: number, px: number) => {
    let base = 0;
    for (const s of shown) {
      const v = value(i, s) ?? 0;
      if (!v || (v < 0 ? px >= sx(0) : px < sx(0))) continue;
      if (v > 0 ? px <= sx(base + v) : px >= sx(base + v)) return { i, s };
      base += v;
    }
    return { i, s: shown.length === 1 ? shown[0]! : null };
  };

  const pick = (py: number, px: number) => {
    const i = Math.min(m.xs.length - 1, Math.max(0, Math.floor((py - 4) / CELL)));
    if (stacked) return pickStack(i, px);
    const beside = shown.filter((s) => value(i, s) !== undefined);
    const k = Math.floor(((py - row(i) - 4) / (CELL - 8)) * beside.length);
    return { i, s: beside[Math.min(beside.length - 1, Math.max(0, k))] ?? null };
  };
  const datumAt = (r: { i: number; s: number | null }) =>
    datum(
      props,
      m,
      m.xs[r.i]!,
      r.s,
      r.s === null ? shown.reduce((sum, s) => sum + (value(r.i, s) ?? 0), 0) : value(r.i, r.s),
    );
  const keys = (e: KeyboardEvent) => {
    if (dismissReading(e, !!reading, () => setReading(null))) return;
    const r = reading ?? { i: 0, s: shown[0] ?? null };
    const step: Record<string, () => typeof r> = {
      Home: () => ({ ...r, i: 0 }),
      End: () => ({ ...r, i: m.xs.length - 1 }),
      ArrowUp: () => ({ ...r, i: Math.max(0, r.i - (reading ? 1 : 0)) }),
      ArrowDown: () => ({ ...r, i: Math.min(m.xs.length - 1, r.i + (reading ? 1 : 0)) }),
      ArrowLeft: () => ({ ...r, s: shown[Math.max(0, shown.indexOf(r.s ?? shown[0]!) - 1)] ?? null }),
      ArrowRight: () => ({ ...r, s: shown[Math.min(shown.length - 1, shown.indexOf(r.s ?? shown[0]!) + 1)] ?? null }),
    };
    const move = step[e.key];
    if (move) {
      e.preventDefault();
      setReading(move());
    } else if ((e.key === "Enter" || e.key === " ") && reading) {
      e.preventDefault();
      press(datumAt(reading));
    }
  };
  const renderReadout = () => {
    const lines =
      reading && reading.i < m.xs.length
        ? shown.map((s) => ({
            name: m.names[s]!,
            value: formatted(value(reading.i, s), f),
            look: look[s],
            active: shown.length > 1 && s === reading.s,
            mark: agentOf(m.names[s]!)?.mark,
          }))
        : null;
    return (
      lines &&
      reading && (
        <Readout
          x={sx(Math.max(...shown.map((s) => value(reading.i, s) ?? 0)))}
          width={width}
          head={names[reading.i]!}
          rows={lines}
        />
      )
    );
  };
  const renderBars = () =>
    width > 0 && (
      <svg
        width={width}
        height={height}
        role="img"
        tabIndex={0}
        aria-label={`${props.title ?? "bar chart"}${title ? ` · ${title}` : ""}; arrow keys read each bar, Enter picks it`}
        onKeyDown={keys}
        onBlur={() => setReading(null)}
        onPointerMove={(e) => setReading(pick(atY(e), at(e)))}
        onPointerUp={(e) => {
          if (e.isPrimary && e.button === 0) press(datumAt(pick(atY(e), at(e))));
        }}
        onPointerLeave={() => setReading(null)}
      >
        {ticks.map((t) => (
          <g key={t} className="grid" data-zero={t === 0 || undefined}>
            <line x1={Math.round(sx(t)) + 0.5} x2={Math.round(sx(t)) + 0.5} y1={0} y2={row(m.xs.length)} />
          </g>
        ))}
        <AxisLabels
          ticks={ticks.map((t) => ({ x: sx(t), text: short(t, f) }))}
          low={left}
          high={width}
          y={row(m.xs.length) + 16}
        />
        {reading && <rect className="band" x={0} y={row(reading.i)} width={width} height={CELL} />}
        {m.xs.map((x, i) => (
          <text
            key={x}
            className="row-name"
            x={nameWidth}
            y={row(i) + CELL / 2}
            dy="0.32em"
            textAnchor="end"
            style={agentOf(names[i]!)?.style}
            data-agent={agentOf(names[i]!) ? "" : undefined}
          >
            {names[i]!.length * CH > nameWidth
              ? `${names[i]!.slice(0, Math.max(1, Math.floor(nameWidth / CH) - 1))}…`
              : names[i]!}
          </text>
        ))}
        {shown.map((s) => (
          <g key={s} {...look[s]} className="series" data-active={focus === s || undefined}>
            {m.xs.map((x, i) => {
              const v = value(i, s);
              if (v === undefined) return null;
              const beside = stacked ? [s] : shown.filter((o) => value(i, o) !== undefined);
              const each = (CELL - 8) / beside.length;
              const base = stacked
                ? shown
                    .slice(0, shown.indexOf(s))
                    .reduce(
                      (sum, o) => sum + (v < 0 ? Math.min(0, value(i, o) ?? 0) : Math.max(0, value(i, o) ?? 0)),
                      0,
                    )
                : 0;
              return (
                <rect
                  key={x}
                  x={Math.min(sx(base), sx(base + v))}
                  y={row(i) + 4 + beside.indexOf(s) * each}
                  width={Math.max(1, Math.abs(sx(base + v) - sx(base)))}
                  height={Math.max(1, each - (beside.length > 1 ? 1 : 0))}
                  data-picked={isPressed(pressed, props, m, x, s) || undefined}
                />
              );
            })}
          </g>
        ))}
      </svg>
    );
  return (
    <div className="chart-cell">
      {title !== undefined && <p className="facet-title">{title}</p>}
      <div ref={ref} className="chart-plot" data-focus={focus ?? undefined}>
        {!m.xs.length || !shown.length ? (
          <p className="chart-empty">
            {m.xs.length ? "All series hidden." : m.given ? `No row has a number in “${props.y}”.` : "No rows yet."}
          </p>
        ) : (
          renderBars()
        )}
        {renderReadout()}
      </div>
    </div>
  );
}
