// Chart and Timeline: hand-drawn SVG over one measured width, with a reading under the pointer, a press on a datum and
// a range brush. More points than pixels are thinned on the way in: a line keeps each pixel column's first, lowest,
// highest and last value; bars over time merge into round steps; other bars fold their smallest into one.
import { useId, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useBoundProp } from "@json-render/react";
import type { charts as schemas } from "../../instruments/components/charts.ts";
import {
  clock,
  duration,
  field,
  formatted,
  isTime,
  niceTicks,
  timeTicks,
  Title,
  tone,
  useSelection,
  useWidth,
  when,
  type Format,
} from "./common.tsx";
import { tints } from "../marks.tsx";
import { useAgents, useView } from "./host.tsx";
import { partComponents, parts } from "./parts.tsx";
import {
  CELL,
  CH,
  datum,
  isPressed,
  keyOf,
  Legend,
  looks,
  PLOT,
  Readout,
  short,
  type ChartProps,
  type Extent,
  type Look,
  type Model,
  type PlotProps,
  type Reading,
  type Value,
} from "./plot.tsx";
import type { Renderers, ViewProps } from "./registry.tsx";

const LANE = 28;
const AXIS = 24;
const MIN_SPAN = 4;
const OTHER = "other";

type Range = { from: Value; to: Value } | null;

// Round time ticks whose labels fit the width they share.
function timeAxis(low: number, high: number, width: number) {
  const first = timeTicks(low, high, width / 96);
  const room = width / (Math.max(...first.ticks.map((t) => clock(t, first.step).length)) * CH + 16);
  return first.ticks.length - 1 > room ? timeTicks(low, high, room) : first;
}

// Axis labels centred on their ticks, kept inside [low, high], and dropped where they would touch the one before.
function AxisLabels({
  ticks,
  low,
  high,
  y,
}: {
  ticks: { x: number; text: string }[];
  low: number;
  high: number;
  y: number;
}) {
  let end = -Infinity;
  return ticks.flatMap((t) => {
    const width = t.text.length * CH;
    const left = Math.min(high - width, Math.max(low, t.x - width / 2));
    if (left < end + 12) return [];
    end = left + width;
    return [
      <text key={t.x} className="axis" x={left} y={y}>
        {t.text}
      </text>,
    ];
  });
}

const at = (e: PointerEvent<Element>) => e.clientX - e.currentTarget.getBoundingClientRect().left;
const atY = (e: PointerEvent<Element>) => e.clientY - e.currentTarget.getBoundingClientRect().top;

// A range the human drags across a plot, written to the bound state path as {from, to}; a click clears it.
function useBrush(value: unknown, path: string | undefined, pick: (a: number, b: number) => Range) {
  const [, set] = useBoundProp<unknown>(value, path);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  if (!path) return { drag: null, down() {}, move() {}, up: () => false, keys() {} };
  return {
    drag,
    down: (e: PointerEvent<Element>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag([at(e), at(e)]);
    },
    move: (e: PointerEvent<Element>) => drag && setDrag([drag[0], at(e)]),
    // Whether the human dragged a range, rather than clicked.
    up: () => {
      if (!drag) return false;
      const [a, b] = [Math.min(...drag), Math.max(...drag)];
      setDrag(null);
      set(b - a < 3 ? null : pick(a, b));
      return b - a >= 3;
    },
    keys: (e: KeyboardEvent) => e.key === "Escape" && set(null),
  };
}

const rangeOf = (value: unknown): Range =>
  value && typeof value === "object" && "from" in value && "to" in value ? (value as Range) : null;

function Shade({ from, to, top, height }: { from: number; to: number; top: number; height: number }) {
  return <rect className="brush" x={Math.min(from, to)} y={top} width={Math.abs(to - from)} height={height} />;
}

// Rows as positions: x as a number (a category by its first appearance), a value per x and series summed (each row
// counts 1 without y), and every usable row as a point.
function model(
  rows: Record<string, unknown>[],
  props: { x: string; y?: string; series?: string; size?: string },
  names: string[],
): Model {
  const index = new Map(names.map((n, i) => [n, i]));
  const usable: { x: Value; y: number; s: number; size?: number }[] = [];
  for (const row of rows) {
    const x = field(row, props.x) ?? null;
    const y = props.y ? field(row, props.y) : 1;
    if (x === null || x === "" || typeof y !== "number" || !Number.isFinite(y)) continue;
    const s = index.get(props.series ? String(field(row, props.series) ?? "—") : (props.y ?? "count"));
    if (s === undefined) continue;
    const size = props.size ? field(row, props.size) : undefined;
    usable.push({ x, y, s, size: typeof size === "number" ? size : undefined });
  }
  const kind = usable.every((r) => typeof r.x === "number")
    ? "number"
    : usable.every((r) => isTime(r.x))
      ? "time"
      : "category";
  const categories = new Map<string, number>();
  const xOf = (v: Value) => {
    if (kind === "number") return v as number;
    if (kind === "time") return Date.parse(v as string);
    const key = String(v);
    if (!categories.has(key)) categories.set(key, categories.size);
    return categories.get(key)!;
  };
  const points = usable.map((r) => ({ x: xOf(r.x), y: r.y, s: r.s, size: r.size }));
  const sums = new Map<number, (number | undefined)[]>();
  for (const p of points) {
    const at = sums.get(p.x) ?? sums.set(p.x, []).get(p.x)!;
    at[p.s] = (at[p.s] ?? 0) + p.y;
  }
  const labels = [...categories.keys()];
  return {
    kind,
    names,
    xs: [...sums.keys()].sort((a, b) => a - b),
    value: (x, s) => sums.get(x)?.[s],
    raw: (x) => (kind === "number" ? x : kind === "time" ? new Date(x).toISOString() : (labels[x] ?? OTHER)),
    points,
    given: rows.length,
  };
}

// The series of the rows in order of first appearance: the series field's values, else the y field (or count).
function seriesOf(rows: Record<string, unknown>[], props: { series?: string; y?: string }) {
  if (!props.series) return [props.y ?? "count"];
  const names = new Set<string>();
  for (const row of rows) names.add(String(field(row, props.series) ?? "—"));
  return [...names];
}

// A model with fewer x than the plot has room for: time merges into round steps, anything else keeps its largest
// and folds the rest into one "other".
function fewer(m: Model, room: number): Model {
  if (m.xs.length <= room) return m;
  const sums = new Map<number, (number | undefined)[]>();
  const add = (into: number, x: number) => {
    const to = sums.get(into) ?? sums.set(into, []).get(into)!;
    m.names.forEach((_, s) => m.value(x, s) !== undefined && (to[s] = (to[s] ?? 0) + m.value(x, s)!));
  };
  if (m.kind === "time") {
    const { step, ticks } = timeTicks(m.xs[0], m.xs.at(-1)!, room);
    for (const x of m.xs) add(ticks[0] + Math.floor((x - ticks[0]) / step) * step, x);
  } else {
    const total = (x: number) => m.names.reduce((sum, _, s) => sum + Math.abs(m.value(x, s) ?? 0), 0);
    const kept = new Set([...m.xs].sort((a, b) => total(b) - total(a)).slice(0, room - 1));
    for (const x of m.xs) add(kept.has(x) ? x : Infinity, x);
  }
  return {
    ...m,
    kind: m.kind === "time" ? "time" : "category",
    xs: [...sums.keys()].sort((a, b) => a - b),
    value: (x, s) => sums.get(x)?.[s],
    raw: (x) => (x === Infinity ? OTHER : m.raw(x)),
  };
}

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
        : [column[0], ...[low, high].sort((a, b) => column.indexOf(a) - column.indexOf(b)), column.at(-1)!];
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
      if (column.length && Math.round(column[0][0]) !== Math.round(p[0])) flush();
      column.push(p);
    }
  }
  end();
  return d;
}

const quartiles = (values: number[]) => {
  const v = [...values].sort((a, b) => a - b);
  const q = (p: number) => {
    const i = (v.length - 1) * p;
    return v[Math.floor(i)] + (v[Math.ceil(i)] - v[Math.floor(i)]) * (i - Math.floor(i));
  };
  const [q1, median, q3] = [q(0.25), q(0.5), q(0.75)];
  const [low, high] = [q1 - 1.5 * (q3 - q1), q3 + 1.5 * (q3 - q1)];
  const inside = v.filter((x) => x >= low && x <= high);
  return {
    q1,
    median,
    q3,
    low: inside[0] ?? q1,
    high: inside.at(-1) ?? q3,
    out: v.filter((x) => x < low || x > high),
    n: v.length,
  };
};

// Bins of round width over a numeric x: about the square root of the row count, no narrower than a few pixels.
function bins(m: Model, width: number): Model {
  let [low, high] = [Infinity, -Infinity];
  for (const p of m.points) [low, high] = [Math.min(low, p.x), Math.max(high, p.x)];
  const edges = niceTicks(low, high, Math.max(1, Math.min(Math.ceil(Math.sqrt(m.points.length)), width / 8)));
  const step = edges[1] - edges[0];
  const sums = new Map<number, (number | undefined)[]>(edges.slice(0, -1).map((e) => [e, []]));
  for (const p of m.points) {
    const left = edges[0] + Math.min(edges.length - 2, Math.floor((p.x - edges[0]) / step)) * step;
    const at = sums.get(+left.toPrecision(12))!;
    at[p.s] = (at[p.s] ?? 0) + p.y;
  }
  return {
    ...m,
    kind: "number",
    xs: [...sums.keys()],
    value: (x, s) => sums.get(x)?.[s] ?? (sums.has(x) ? 0 : undefined),
    raw: (x) => x,
  };
}

const stackedMarks = new Set(["area", "stacked", "histogram"]);

// The values a plot must show for its mark, for its own scale or one shared by facets.
function extent(m: Model, mark: ChartProps["mark"], shown: number[]): Extent {
  let [low, high] = [Infinity, -Infinity];
  const take = (v: number) => ([low, high] = [Math.min(low, v), Math.max(high, v)]);
  if (mark === "box") for (const p of m.points) shown.includes(p.s) && take(p.y);
  else if (mark === "histogram") return [0, 0];
  else if (stackedMarks.has(mark))
    for (const x of m.xs) {
      let [up, down] = [0, 0];
      for (const s of shown) (m.value(x, s) ?? 0) >= 0 ? (up += m.value(x, s) ?? 0) : (down += m.value(x, s)!);
      take(up);
      take(down);
    }
  else if (mark === "scatter") for (const p of m.points) shown.includes(p.s) && take(p.y);
  else for (const x of m.xs) for (const s of shown) m.value(x, s) !== undefined && take(m.value(x, s)!);
  if (low === Infinity) return [0, 1];
  return mark === "scatter" || mark === "box" ? [low, high] : [Math.min(0, low), Math.max(0, high)];
}

function Plot({
  m: given,
  props,
  looks: look,
  hidden,
  focus,
  domain,
  title,
  pressed,
  press,
  range: brushed,
}: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const agentOf = useAgents();
  const patternId = useId();
  const [reading, setReading] = useState<{ i: number; s: number | null } | null>(null);
  const f = (props.format ?? "number") as Format;
  const mark = props.mark;
  const heat = mark === "heat";
  const scatter = mark === "scatter";
  const histogram = mark === "histogram";
  const shown = given.names.map((_, i) => i).filter((i) => !hidden.has(i));
  const band = ["bar", "stacked", "heat", "box", "histogram"].includes(mark) || given.kind === "category";

  const nameWidth = Math.max(...given.names.map((n) => n.length)) * CH + (given.names.some((n) => agentOf(n)) ? 16 : 0);
  const [lo, hi] = domain ?? extent(given, mark, shown);
  const yTicks = heat || histogram ? [] : niceTicks(lo, hi, 4);
  const pad = {
    left: 12 + (heat ? nameWidth : Math.max(...yTicks.map((t) => short(t, f).length), 1) * CH),
    right: 12,
    top: 8,
  };
  const pw = Math.max(0, width - pad.left - pad.right);
  const m = histogram
    ? bins(given, pw)
    : band && mark !== "box"
      ? fewer(given, Math.max(2, Math.floor(pw / 4)))
      : given;
  const { xs } = m;
  const histTicks = histogram ? niceTicks(0, extent(m, "stacked", shown)[1], 4) : [];
  const ticks = histogram ? histTicks : yTicks;
  if (histogram) pad.left = 12 + Math.max(...ticks.map((t) => short(t, f).length)) * CH;
  const plotWidth = Math.max(0, width - pad.left - pad.right);
  const plotHeight = heat ? m.names.length * CELL : title !== undefined ? PLOT * 0.625 : PLOT;
  const height = pad.top + plotHeight + AXIS;

  const now = Date.now();
  const gaps = xs.slice(1).map((x, i) => x - xs[i]);
  const step = gaps.length ? Math.min(...gaps) : 1;
  const live =
    m.kind === "time" && !band && xs.length > 0 && now >= xs.at(-1)! && now - xs.at(-1)! <= Math.max(0, ...gaps);
  const [x0, x1] = [xs[0] ?? 0, live ? now : (xs.at(-1) ?? 1)];
  const bw = plotWidth / Math.max(1, xs.length);
  const indexOf = new Map(xs.map((x, i) => [x, i]));
  const sx = (x: number) =>
    band
      ? pad.left + ((indexOf.get(x) ?? 0) + 0.5) * bw
      : pad.left + (x1 === x0 ? plotWidth / 2 : ((x - x0) / (x1 - x0)) * plotWidth);
  const [y0, y1] = [ticks[0] ?? 0, ticks.at(-1) ?? 1];
  const sy = (y: number) => pad.top + plotHeight - ((y - y0) / (y1 - y0 || 1)) * plotHeight;
  const binWidth = histogram && xs.length > 1 ? xs[1] - xs[0] : 0;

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
            (xs.length * (Math.max(...xs.map((x) => label(x).length)) * CH + 16)) / Math.max(1, plotWidth),
          );
          return xs.filter((_, i) => i % every === 0).map((x) => ({ at: sx(x), text: label(x) }));
        })()
      : m.kind === "time"
        ? (() => {
            const t = timeAxis(x0, x1, plotWidth);
            return t.ticks.filter((x) => x >= x0 && x <= x1).map((x) => ({ at: sx(x), text: clock(x, t.step) }));
          })()
        : niceTicks(x0, x1, plotWidth / 80)
            .filter((x) => x >= x0 && x <= x1)
            .map((x) => ({ at: sx(x), text: short(x) }));

  // Scatter points by series, in x order for the arrow keys, at most one per two-pixel cell.
  const dots = scatter ? m.points.filter((p) => !hidden.has(p.s)).sort((a, b) => a.x - b.x || a.y - b.y) : [];
  const largest = scatter && props.size ? Math.max(...dots.map((p) => p.size ?? 0), 0) || 1 : 0;
  const radius = (p: { size?: number }) =>
    props.size ? 2 + Math.sqrt(Math.max(0, p.size ?? 0) / largest) * 14 : dots.length > plotWidth ? 1.5 : 3;

  const brush = useBrush(brushed?.value, brushed?.path, (a, b) => {
    const invert = (px: number) =>
      band
        ? xs[Math.min(xs.length - 1, Math.max(0, Math.floor((px - pad.left) / bw)))]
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
  const ranged = range && [place(range.from, false), place(range.to, true)];

  const rows = (x: number, only?: number | null): Reading[] =>
    shown
      .filter((s) => only == null || s === only)
      .map((s) => ({
        name: m.names[s],
        value: formatted(m.value(x, s), f),
        look: look[s],
        mark: agentOf(m.names[s])?.mark,
      }));
  const boxes =
    mark === "box"
      ? new Map(
          xs.map((x) => [
            x,
            shown.map((s) => quartiles(m.points.filter((p) => p.x === x && p.s === s).map((p) => p.y))),
          ]),
        )
      : null;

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
      return best < 0 ? null : { i: best, s: dots[best].s };
    }
    const i = band
      ? Math.min(xs.length - 1, Math.max(0, Math.floor((px - pad.left) / bw)))
      : xs.reduce((best, x, i) => (Math.abs(sx(x) - px) < Math.abs(sx(xs[best]) - px) ? i : best), 0);
    const x = xs[i];
    if (heat) return { i, s: Math.min(m.names.length - 1, Math.max(0, Math.floor((py - pad.top) / CELL))) };
    if (shown.length < 2) return { i, s: shown[0] ?? null };
    if (mark === "bar" || mark === "box") {
      const inner = bw * 0.72;
      const beside = shown.filter((s) => (mark === "box" ? true : m.value(x, s) !== undefined));
      const k = Math.floor(((px - (sx(x) - inner / 2)) / inner) * beside.length);
      return { i, s: beside[Math.min(beside.length - 1, Math.max(0, k))] };
    }
    if (stackedMarks.has(mark)) {
      let base = 0;
      for (const s of shown) {
        const v = Math.max(0, m.value(x, s) ?? 0);
        if (py >= sy(base + v) && py <= sy(base)) return { i, s };
        base += v;
      }
      return { i, s: null };
    }
    const near = shown
      .filter((s) => m.value(x, s) !== undefined)
      .sort((a, b) => Math.abs(sy(m.value(x, a)!) - py) - Math.abs(sy(m.value(x, b)!) - py));
    return { i, s: near[0] ?? null };
  };
  const datumAt = (r: { i: number; s: number | null }) => {
    if (scatter) {
      const p = dots[r.i];
      return { ...datum(props, m, p.x, p.s, p.y), ...(props.size ? { [keyOf(props.size)]: p.size ?? null } : {}) };
    }
    const x = xs[r.i];
    if (mark === "box")
      return datum(props, m, x, r.s, r.s === null ? undefined : boxes!.get(x)![shown.indexOf(r.s)].median);
    return datum(
      props,
      m,
      x,
      r.s,
      r.s === null ? shown.reduce((sum, s) => sum + (m.value(x, s) ?? 0), 0) : m.value(x, r.s),
    );
  };

  const keys = (e: KeyboardEvent) => {
    brush.keys(e);
    const count = scatter ? dots.length : xs.length;
    if (!count) return;
    const r = reading ?? { i: e.key === "ArrowLeft" || e.key === "End" ? count - 1 : 0, s: shown[0] ?? null };
    const move: Record<string, () => { i: number; s: number | null }> = {
      ArrowLeft: () => ({ ...r, i: reading ? Math.max(0, r.i - 1) : r.i }),
      ArrowRight: () => ({ ...r, i: reading ? Math.min(count - 1, r.i + 1) : r.i }),
      Home: () => ({ ...r, i: 0 }),
      End: () => ({ ...r, i: count - 1 }),
      ArrowUp: () => ({ ...r, s: shown[Math.max(0, shown.indexOf(r.s ?? shown[0]) - 1)] }),
      ArrowDown: () => ({ ...r, s: shown[Math.min(shown.length - 1, shown.indexOf(r.s ?? shown[0]) + 1)] }),
    };
    if (move[e.key] && !(scatter && (e.key === "ArrowUp" || e.key === "ArrowDown"))) {
      e.preventDefault();
      setReading(move[e.key]());
    } else if ((e.key === "Enter" || e.key === " ") && reading) {
      e.preventDefault();
      press(datumAt(reading));
    }
  };

  let readout: ReactNode = null;
  let cross: number | null = null;
  if (reading && (scatter ? reading.i < dots.length : reading.i < xs.length)) {
    if (scatter) {
      const p = dots[reading.i];
      cross = sx(p.x);
      const extra = props.size ? [{ name: keyOf(props.size), value: formatted(p.size, "number") }] : [];
      readout = (
        <Readout
          x={cross}
          width={width}
          head={label(p.x)}
          rows={[
            { name: m.names[p.s], value: formatted(p.y, f), look: look[p.s], mark: agentOf(m.names[p.s])?.mark },
            ...extra,
          ]}
        />
      );
    } else {
      const x = xs[reading.i];
      cross = sx(x);
      let lines: Reading[];
      if (heat) lines = rows(x, reading.s);
      else if (mark === "box")
        lines = shown.flatMap((s, k) => {
          const q = boxes!.get(x)![k];
          if (!q.n) return [];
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
          look: { ...r.look, ...(shown[k] === reading.s && shown.length > 1 ? { "data-active": "" } : {}) } as Look,
        }));
        if ((mark === "stacked" || mark === "area" || histogram) && shown.length > 1)
          lines.push({
            name: "total",
            value: formatted(
              shown.reduce((sum, s) => sum + (m.value(x, s) ?? 0), 0),
              f,
            ),
          });
      }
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

  const series = (s: number) => ({ ...look[s], className: "series", "data-active": focus === s || undefined });
  const marks: ReactNode[] = [];
  const atX = reading && !scatter && reading.i < xs.length ? xs[reading.i] : null;

  if (mark === "line")
    for (const s of shown) {
      const own = xs.map((x) =>
        m.value(x, s) === undefined ? null : ([sx(x), sy(m.value(x, s)!)] as [number, number]),
      );
      const present = own.filter(Boolean) as [number, number][];
      const chosen = pressed && xs.find((x) => isPressed(pressed, props, m, x, s) && m.value(x, s) !== undefined);
      marks.push(
        <g key={s} {...series(s)}>
          <path d={trace(present.length > 1 ? own : [])} />
          {present.length === 1 && <circle cx={present[0][0]} cy={present[0][1]} r="3" />}
          {chosen != null && <circle className="picked" cx={sx(chosen)} cy={sy(m.value(chosen, s)!)} r="5" />}
          {atX !== null && m.value(atX, s) !== undefined && (
            <circle className="reading-dot" cx={sx(atX)} cy={sy(m.value(atX, s)!)} r="3.5" />
          )}
        </g>,
      );
    }
  if (scatter) {
    const reached = reading && reading.i < dots.length ? dots[reading.i] : null;
    for (const s of shown) {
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
      const chosen =
        pressed &&
        dots.find(
          (p) => p.s === s && isPressed(pressed, props, m, p.x, s) && pressed[keyOf(props.y ?? "count")] === p.y,
        );
      marks.push(
        <g key={s} {...series(s)} data-bubbles={props.size ? "" : undefined}>
          <path className="points" d={d} />
          {chosen && <circle className="picked" cx={sx(chosen.x)} cy={sy(chosen.y)} r={radius(chosen) + 2} />}
          {reached?.s === s && (
            <circle className="reading-dot" cx={sx(reached.x)} cy={sy(reached.y)} r={radius(reached) + 1.5} />
          )}
        </g>,
      );
    }
  }
  if (mark === "area") {
    const base = xs.map(() => 0);
    for (const s of shown) {
      const lower = [...base];
      const upper = xs.map((x, i) => (base[i] = lower[i] + Math.max(0, m.value(x, s) ?? 0)));
      const top = xs.map((x, i) => [sx(x), sy(upper[i])] as [number, number]);
      const bottom = xs.map((x, i) => [sx(x), sy(lower[i])] as [number, number]).reverse();
      const outline = trace(top);
      marks.push(
        <g key={s} {...series(s)}>
          {xs.length > 1 ? (
            <path className="fill" d={`${outline}L${trace(bottom).slice(1)}Z`} />
          ) : (
            <circle cx={sx(xs[0])} cy={sy(upper[0])} r="3" />
          )}
          {xs.length > 1 && <path d={outline} />}
          {atX !== null && <circle className="reading-dot" cx={sx(atX)} cy={sy(upper[indexOf.get(atX)!])} r="3.5" />}
        </g>,
      );
    }
  }
  if (mark === "bar" || mark === "stacked" || histogram) {
    const inner = histogram ? bw : bw * 0.72;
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
        const from = stack ? stack[i] : 0;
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
        <g key={s} {...series(s)} fill={look[s]["data-k"] === 3 ? `url(#${CSS.escape(patternId)})` : undefined}>
          {bars}
        </g>,
      );
    });
  }
  if (mark === "box" && boxes) {
    const inner = bw * 0.6;
    shown.forEach((s, k) => {
      const each = inner / shown.length;
      marks.push(
        <g key={s} {...series(s)} className="series box">
          {xs.map((x) => {
            const q = boxes.get(x)![k];
            if (!q.n) return null;
            const left = sx(x) - inner / 2 + k * each;
            const mid = left + each / 2;
            return (
              <g key={x} data-picked={isPressed(pressed, props, m, x, s) || undefined}>
                <line className="whisker" x1={mid} x2={mid} y1={sy(q.high)} y2={sy(q.q3)} />
                <line className="whisker" x1={mid} x2={mid} y1={sy(q.q1)} y2={sy(q.low)} />
                <rect
                  x={left + 1}
                  y={sy(q.q3)}
                  width={Math.max(1, each - 2)}
                  height={Math.max(1, sy(q.q1) - sy(q.q3))}
                />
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
  }
  if (heat) {
    let most = 0;
    for (const x of xs) for (let s = 0; s < m.names.length; s++) most = Math.max(most, Math.abs(m.value(x, s) ?? 0));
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
            {name}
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
                  data-active={(reading?.i === i && reading.s === s) || undefined}
                  data-picked={isPressed(pressed, props, m, x, s) || undefined}
                  x={pad.left + i * bw + 0.5}
                  y={pad.top + s * CELL + 0.5}
                  width={Math.max(1, bw - 1)}
                  height={CELL - 1}
                  style={{ "--share": `${Math.round(8 + share * 92)}%` } as CSSProperties}
                />
                {v !== undefined && bw >= text.length * CH + 8 && (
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
                )}
              </g>
            );
          })}
        </g>,
      ),
    );
  }

  const empty = !(scatter ? dots.length : xs.length);
  return (
    <div className="chart-cell">
      {title !== undefined && <p className="facet-title">{title}</p>}
      <div ref={ref} className="chart-plot" data-focus={focus ?? undefined} data-brush={brushed?.path ? "" : undefined}>
        {empty ? (
          <p className="chart-empty" style={{ height: plotHeight }}>
            {m.given ? (props.y ? `No row has a number in “${props.y}”.` : `No row has “${props.x}”.`) : "No rows yet."}
          </p>
        ) : (
          width > 0 && (
            <svg
              width={width}
              height={height}
              role="img"
              tabIndex={0}
              aria-label={`${props.title ?? `${mark} chart`}${title ? ` · ${title}` : ""}; arrow keys read each point, Enter picks it${brushed?.path ? "; drag to set a range, Escape clears it" : ""}`}
              onKeyDown={keys}
              onBlur={() => setReading(null)}
              onPointerDown={brush.down}
              onPointerMove={(e) => (brush.move(e), setReading(pick(at(e), atY(e))))}
              onPointerUp={(e) => {
                if (brush.up()) return;
                const r = pick(at(e), atY(e));
                if (r) press(datumAt(r));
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
                  <line
                    x1={pad.left}
                    x2={pad.left + plotWidth}
                    y1={Math.round(sy(t)) + 0.5}
                    y2={Math.round(sy(t)) + 0.5}
                  />
                  <text x={pad.left - 8} y={sy(t)} dy="0.32em" textAnchor="end">
                    {short(t, f)}
                  </text>
                </g>
              ))}
              <AxisLabels
                ticks={xTicks.map((t) => ({ x: t.at, text: t.text }))}
                low={0}
                high={width}
                y={pad.top + plotHeight + 16}
              />
              {band && cross !== null && !heat && (
                <rect className="band" x={cross - bw / 2} y={pad.top} width={bw} height={plotHeight} />
              )}
              {marks}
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
              {ranged && ranged[0] !== null && ranged[1] !== null && (
                <Shade from={ranged[0]} to={ranged[1]} top={pad.top} height={plotHeight} />
              )}
              {brush.drag && <Shade from={brush.drag[0]} to={brush.drag[1]} top={pad.top} height={plotHeight} />}
            </svg>
          )
        )}
        {readout}
      </div>
      {heat && !empty && (
        <p className="heat-scale">
          <span>{short(0, f)}</span>
          <i aria-hidden="true" />
          <span>{short(Math.max(...m.points.map((p) => p.y)), f)}</span>
        </p>
      )}
    </div>
  );
}

// Bars along x, a row per category with its name before it: for long names and rankings. More rows than the window
// shows fold into one.
function Rows({ m: given, props, looks: look, hidden, focus, domain, title, pressed, press }: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const agentOf = useAgents();
  const [reading, setReading] = useState<{ i: number; s: number | null } | null>(null);
  const f = (props.format ?? "number") as Format;
  const shown = given.names.map((_, i) => i).filter((i) => !hidden.has(i));
  const m = fewer(given, Math.max(2, Math.floor(innerHeight / CELL)));
  const stacked = props.mark === "stacked";
  const [lo, hi] = domain ?? extent(m, props.mark, shown);
  const ticks = niceTicks(lo, hi, Math.max(2, width / 120));
  const names = m.xs.map((x) => String(m.raw(x)));
  const nameWidth = Math.min(width * 0.4, Math.max(...names.map((n) => n.length)) * CH + 8);
  const left = nameWidth + 8;
  const pw = Math.max(0, width - left - 12);
  const sx = (v: number) => left + ((v - ticks[0]) / (ticks.at(-1)! - ticks[0] || 1)) * pw;
  const row = (i: number) => 4 + i * CELL;
  const height = row(m.xs.length) + AXIS;
  const value = (i: number, s: number) => m.value(m.xs[i], s);
  const pick = (py: number, px: number) => {
    const i = Math.min(m.xs.length - 1, Math.max(0, Math.floor((py - 4) / CELL)));
    if (stacked) {
      let base = 0;
      for (const s of shown) {
        const v = Math.max(0, value(i, s) ?? 0);
        if (px >= sx(base) && px <= sx(base + v)) return { i, s };
        base += v;
      }
      return { i, s: shown.length === 1 ? shown[0] : null };
    }
    const beside = shown.filter((s) => value(i, s) !== undefined);
    const k = Math.floor(((py - row(i) - 4) / (CELL - 8)) * beside.length);
    return { i, s: beside[Math.min(beside.length - 1, Math.max(0, k))] ?? null };
  };
  const datumAt = (r: { i: number; s: number | null }) =>
    datum(
      props,
      m,
      m.xs[r.i],
      r.s,
      r.s === null ? shown.reduce((sum, s) => sum + (value(r.i, s) ?? 0), 0) : value(r.i, r.s),
    );
  const keys = (e: KeyboardEvent) => {
    const r = reading ?? { i: 0, s: shown[0] ?? null };
    const step: Record<string, () => typeof r> = {
      ArrowUp: () => ({ ...r, i: Math.max(0, r.i - (reading ? 1 : 0)) }),
      ArrowDown: () => ({ ...r, i: Math.min(m.xs.length - 1, r.i + (reading ? 1 : 0)) }),
      ArrowLeft: () => ({ ...r, s: shown[Math.max(0, shown.indexOf(r.s ?? shown[0]) - 1)] }),
      ArrowRight: () => ({ ...r, s: shown[Math.min(shown.length - 1, shown.indexOf(r.s ?? shown[0]) + 1)] }),
    };
    if (step[e.key]) {
      e.preventDefault();
      setReading(step[e.key]());
    } else if ((e.key === "Enter" || e.key === " ") && reading) {
      e.preventDefault();
      press(datumAt(reading));
    }
  };
  const lines =
    reading && reading.i < m.xs.length
      ? shown.map((s) => ({
          name: m.names[s],
          value: formatted(value(reading.i, s), f),
          look: { ...look[s], ...(s === reading.s && shown.length > 1 ? { "data-active": "" } : {}) } as Look,
          mark: agentOf(m.names[s])?.mark,
        }))
      : null;
  return (
    <div className="chart-cell">
      {title !== undefined && <p className="facet-title">{title}</p>}
      <div ref={ref} className="chart-plot" data-focus={focus ?? undefined}>
        {!m.xs.length ? (
          <p className="chart-empty" style={{ height: PLOT }}>
            {m.given ? `No row has a number in “${props.y}”.` : "No rows yet."}
          </p>
        ) : (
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
              onPointerUp={(e) => press(datumAt(pick(atY(e), at(e))))}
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
                  style={agentOf(names[i])?.style}
                  data-agent={agentOf(names[i]) ? "" : undefined}
                >
                  {names[i].length * CH > nameWidth
                    ? `${names[i].slice(0, Math.max(1, Math.floor(nameWidth / CH) - 1))}…`
                    : names[i]}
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
                      ? shown.slice(0, shown.indexOf(s)).reduce((sum, o) => sum + Math.max(0, value(i, o) ?? 0), 0)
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
          )
        )}
        {lines && reading && (
          <Readout
            x={sx(Math.max(...shown.map((s) => value(reading.i, s) ?? 0)))}
            width={width}
            head={names[reading.i]}
            rows={lines}
          />
        )}
      </div>
    </div>
  );
}

const partMarks = new Set(["pie", "donut", "radar", "funnel", "treemap", "calendar"]);
// Legend entries: a pie's slices are its x values; every other kind's are its series.
const slicing = (mark: string) => mark === "pie" || mark === "donut";

function ChartView(view: ViewProps<ChartProps>) {
  const { props, bindings } = view;
  const agentOf = useAgents();
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [focus, setFocus] = useState<number | null>(null);
  const selection = useSelection(view, []);
  const pressed =
    props.selected && typeof props.selected === "object" ? (props.selected as Record<string, Value>) : null;
  const press = (d: Record<string, Value>) => selection.select(d);
  const names = seriesOf(props.rows, props);
  const groups = new Map<string, Record<string, unknown>[]>();
  if (props.facet)
    for (const row of props.rows)
      (
        groups.get(String(field(row, props.facet) ?? "—")) ??
        groups.set(String(field(row, props.facet) ?? "—"), []).get(String(field(row, props.facet) ?? "—"))!
      ).push(row);
  else groups.set("", props.rows);
  const slices = (m: Model) => (slicing(props.mark) ? fewer(m, tints) : m);
  const models = [...groups].map(([name, rows]) => [name, slices(model(rows, props, names))] as const);
  const whole = props.facet ? slices(model(props.rows, props, names)) : models[0][1];
  const keysOf = slicing(props.mark) ? whole.xs.map((x) => String(whole.raw(x))) : names;
  const look = looks(keysOf, agentOf);
  const shown = keysOf.map((_, i) => i).filter((i) => !hidden.has(i));
  const shared: Extent | undefined = props.facet
    ? models.reduce<Extent>(
        (all, [, m]) => {
          const [a, b] = extent(m, props.mark, shown);
          return [Math.min(all[0], a), Math.max(all[1], b)];
        },
        [Infinity, -Infinity],
      )
    : undefined;
  const range =
    props.range !== undefined || bindings?.range ? { value: props.range, path: bindings?.range } : undefined;
  const Part = partMarks.has(props.mark)
    ? parts[props.mark as keyof typeof parts]
    : props.horizontal && (props.mark === "bar" || props.mark === "stacked")
      ? Rows
      : Plot;
  const plot = (name: string, m: Model) => (
    <Part
      key={name}
      m={m}
      props={props}
      looks={look}
      keys={keysOf}
      hidden={hidden}
      focus={focus}
      domain={shared}
      title={props.facet ? name : undefined}
      pressed={pressed}
      press={press}
      range={range}
    />
  );
  const legend =
    (keysOf.length > 1 || !!props.series) &&
    props.mark !== "heat" &&
    props.mark !== "calendar" &&
    whole.points.length > 0;
  const toggle = (s: number) =>
    setHidden((now) => (now.has(s) ? new Set([...now].filter((n) => n !== s)) : new Set(now).add(s)));
  return (
    <figure className="chart" data-mark={props.mark}>
      <Title text={props.title}>
        {props.unit && <span className="chart-unit">{props.unit}</span>}
        {rangeOf(props.range) && <span className="chart-range">{rangeText(rangeOf(props.range)!, whole.kind)}</span>}
      </Title>
      {props.facet ? <div className="facets">{models.map(([name, m]) => plot(name, m))}</div> : plot("", whole)}
      {legend && (
        <Legend
          names={keysOf}
          looks={look}
          hidden={hidden}
          mark={props.mark}
          agentOf={agentOf}
          onToggle={toggle}
          onFocus={setFocus}
        />
      )}
    </figure>
  );
}

const rangeText = (range: NonNullable<Range>, kind: Model["kind"]) =>
  kind === "time"
    ? `${clock(when(range.from as string))} → ${clock(when(range.to as string))}`
    : `${String(range.from)} → ${String(range.to)}`;

export const charts: Renderers<typeof schemas> = {
  Chart: (view) => <ChartView {...view} />,
  ...partComponents,

  Timeline: ({ props, bindings }) => {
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
    const [t0, t1] = [ticks[0], ticks.at(-1)!];
    const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * width;
    const nowShown = now >= t0 && now <= t1;
    const nowLabelled =
      nowShown && !markers.some((m) => x(m.t) < x(now) && x(m.t) + (m.label.length + 2) * CH > x(now) - 4 * CH);
    const top = markers.length || nowShown ? 20 : 0;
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
    // A link leaves its span's end, steps right, and runs on the lanes' edges to the next span's start.
    const routes = (props.links ?? []).map((link) => {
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
        .flatMap((points) => points.slice(1).map((q, k) => [points[k], q]))
        .filter(([p, q]) => Math.min(p[1], q[1]) <= bottom && Math.max(p[1], q[1]) >= top)
        .map(([p, q]) => [Math.min(p[0], q[0]), Math.max(p[0], q[0])])
        .sort((m, n) => m[0] - n[0]);
      let at = b.left + b.width + 4;
      for (const [from, to] of lines) if (to >= at && from - 4 < at + need) at = to + 4;
      return at + need <= next ? { x: at, inside: false } : null;
    };
    if (!spans.length)
      return (
        <p className="chart-empty" style={{ height: LANE * 2 }}>
          No spans yet.
        </p>
      );
    return (
      <figure className="timeline">
        <Title>
          <span className="chart-reading" aria-live="polite">
            {reading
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
                : ""}
          </span>
        </Title>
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
            {width > 0 && (
              <svg
                width={width}
                height={height}
                role="group"
                aria-label={`${spans.length} spans${bindings?.range ? "; drag to set a range, Escape clears it" : ""}`}
                onPointerDown={brush.down}
                onPointerMove={brush.move}
                onPointerUp={brush.up}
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
                {spans.map((s, i) => {
                  const b = box(s);
                  const state = tone(s.status ?? "");
                  const running = s.end == null && state !== "pending" && state !== "waiting";
                  const agent = agentOf(s.lane);
                  const text = labelOf(s, i);
                  const name = [s.lane, s.label, s.status].filter(Boolean).join(" · ");
                  return (
                    <g
                      key={i}
                      className="tl-span"
                      data-lane={s.lane}
                      data-tone={running ? "running" : state}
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
                      onKeyDown={(e) =>
                        s.ref && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open(s.ref))
                      }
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
                        <text
                          className="span-label"
                          data-inside={text.inside || undefined}
                          x={text.x}
                          y={b.y + b.h / 2}
                          dy="0.32em"
                        >
                          {s.label}
                        </text>
                      )}
                    </g>
                  );
                })}
                {markers.map((m, i) => (
                  <line
                    key={i}
                    className="marker"
                    x1={x(m.t)}
                    x2={x(m.t)}
                    y1={top - 4}
                    y2={top + lanes.length * LANE}
                  />
                ))}
                {nowShown && (
                  <line className="now" x1={x(now)} x2={x(now)} y1={top - 4} y2={top + lanes.length * LANE} />
                )}
                <g className="marker">
                  <AxisLabels
                    ticks={markers.map((m) => ({ x: x(m.t) + (m.label.length * CH) / 2 + 4, text: m.label }))}
                    low={0}
                    high={width}
                    y={12}
                  />
                </g>
                {nowLabelled && (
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
              </svg>
            )}
          </div>
        </div>
      </figure>
    );
  },
};
