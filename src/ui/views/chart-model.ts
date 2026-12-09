// Chart data normalization, aggregation and shared facet domains. Independent of React/layout.
import { field, isTime, niceTicks, timeTicks } from "./common.tsx";
import { tints } from "../marks.tsx";
import type { ChartProps, Extent, Model, Value } from "./plot.tsx";
export const OTHER = "other";

// Rows as positions: x as a number (a category by its first appearance), a value per x and series summed (each row
// counts 1 without y), and every usable row as a point.
function seriesName(row: Record<string, unknown>, props: { series?: string | undefined; y?: string | undefined }) {
  return props.series ? String(field(row, props.series) ?? "—") : (props.y ?? "count");
}
const finiteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function usableRow(
  row: Record<string, unknown>,
  props: { x: string; y?: string | undefined; series?: string | undefined; size?: string | undefined },
  index: Map<string, number>,
) {
  const x = field(row, props.x) ?? null;
  const y = props.y ? field(row, props.y) : 1;
  if (x === null || x === "" || !finiteNumber(y)) return null;
  const s = index.get(seriesName(row, props));
  if (s === undefined) return null;
  const size = props.size && field(row, props.size);
  return { x, y, s, size: typeof size === "number" ? size : undefined };
}

export function model(
  rows: Record<string, unknown>[],
  props: { x: string; y?: string | undefined; series?: string | undefined; size?: string | undefined },
  names: string[],
): Model {
  const index = new Map(names.map((n, i) => [n, i]));
  const usable: NonNullable<ReturnType<typeof usableRow>>[] = [];
  for (const row of rows) {
    const r = usableRow(row, props, index);
    if (r) usable.push(r);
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
export function seriesOf(
  rows: Record<string, unknown>[],
  props: { series?: string | undefined; y?: string | undefined },
) {
  if (!props.series) return [props.y ?? "count"];
  const names = new Set<string>();
  for (const row of rows) names.add(seriesName(row, props));
  return [...names];
}

// A model with fewer x than the plot has room for: time merges into round steps, anything else keeps its largest
// and folds the rest into one "other".
export function fewer(m: Model, room: number): Model {
  if (m.xs.length <= room) return m;
  const sums = new Map<number, (number | undefined)[]>();
  const add = (into: number, x: number) => {
    const to = sums.get(into) ?? sums.set(into, []).get(into)!;
    m.names.forEach((_, s) => m.value(x, s) !== undefined && (to[s] = (to[s] ?? 0) + m.value(x, s)!));
  };
  if (m.kind === "time") {
    const { step, ticks } = timeTicks(m.xs[0]!, m.xs.at(-1)!, room);
    for (const x of m.xs) add(ticks[0]! + Math.floor((x - ticks[0]!) / step) * step, x);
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

export const quartiles = (values: number[]) => {
  const v = [...values].sort((a, b) => a - b);
  const q = (p: number) => {
    const i = (v.length - 1) * p;
    return v[Math.floor(i)]! + (v[Math.ceil(i)]! - v[Math.floor(i)]!) * (i - Math.floor(i));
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
export function bins(m: Model, width: number): Model {
  let [low, high] = [Infinity, -Infinity];
  for (const p of m.points) [low, high] = [Math.min(low, p.x), Math.max(high, p.x)];
  const edges = niceTicks(low, high, Math.max(1, Math.min(Math.ceil(Math.sqrt(m.points.length)), width / 8)));
  const step = edges[1]! - edges[0]!;
  const sums = new Map<number, (number | undefined)[]>(edges.slice(0, -1).map((e) => [e, []]));
  for (const p of m.points) {
    const left = edges[0]! + Math.min(edges.length - 2, Math.floor((p.x - edges[0]!) / step)) * step;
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

export const stackedMarks = new Set(["area", "stacked", "histogram"]);

// The values a plot must show for its mark, for its own scale or one shared by facets.
function stackedExtent(m: Model, shown: number[], take: (v: number) => void) {
  for (const x of m.xs) {
    let up = 0;
    let down = 0;
    for (const s of shown) {
      const v = m.value(x, s) ?? 0;
      if (v >= 0) up += v;
      else down += v;
    }
    take(up);
    take(down);
  }
}

function summedExtent(m: Model, shown: number[], take: (v: number) => void) {
  for (const x of m.xs)
    for (const s of shown) {
      const v = m.value(x, s);
      if (v !== undefined) take(v);
    }
}
export function extent(m: Model, mark: ChartProps["mark"], shown: number[]): Extent {
  let [low, high] = [Infinity, -Infinity];
  const take = (v: number) => ([low, high] = [Math.min(low, v), Math.max(high, v)]);
  const raw = mark === "box" || mark === "scatter";
  if (mark === "histogram") return [0, 0];
  if (raw) {
    for (const p of m.points) if (shown.includes(p.s)) take(p.y);
  } else if (stackedMarks.has(mark)) stackedExtent(m, shown, take);
  else summedExtent(m, shown, take);
  if (low === Infinity) return [0, 1];
  return raw ? [low, high] : [Math.min(0, low), Math.max(0, high)];
}

// Legend entries: a pie's slices are its x values; every other kind's are its series.
const slicing = (mark: string) => mark === "pie" || mark === "donut";

export function chartModels(props: ChartProps) {
  const names = seriesOf(props.rows, props);
  const groups = new Map<string, Record<string, unknown>[]>();
  if (props.facet)
    for (const row of props.rows) {
      const key = String(field(row, props.facet) ?? "—");
      const group = groups.get(key) ?? groups.set(key, []).get(key)!;
      group.push(row);
    }
  else groups.set("", props.rows);
  const slices = (m: Model) => (slicing(props.mark) ? fewer(m, tints) : m);
  const models = [...groups].map(([name, rows]) => [name, slices(model(rows, props, names))] as const);
  const whole = props.facet ? slices(model(props.rows, props, names)) : models[0]![1];
  const keysOf = slicing(props.mark) ? whole.xs.map((x) => String(whole.raw(x))) : names;
  return { models, whole, keysOf };
}

export function sharedExtent(
  props: ChartProps,
  models: ReturnType<typeof chartModels>["models"],
  shown: number[],
): Extent | undefined {
  return props.facet
    ? models.reduce<Extent>(
        (all, [, m]) => {
          const [a, b] = extent(m, props.mark, shown);
          return [Math.min(all[0], a), Math.max(all[1], b)];
        },
        [Infinity, -Infinity],
      )
    : undefined;
}
