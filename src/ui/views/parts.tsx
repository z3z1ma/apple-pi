// Chart kinds that are not drawn on an x and a y axis: pie and donut, radar, funnel, treemap and calendar; and the
// Sparkline, Gauge and Flow components.
import { useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import type { charts as schemas } from "../../instruments/components/charts.ts";
import { field, formatted, niceTicks, useSelection, useWidth, type Format } from "./common.tsx";
import { fitLabel } from "./chart-axis.tsx";
import { useAgents } from "./host.tsx";
import {
  CELL,
  CH,
  dismissReading,
  isPressed,
  keyOf,
  looks,
  PLOT,
  Readout,
  short,
  Spark,
  type Look,
  type Model,
  type PlotProps,
  type Reading,
  type Value,
} from "./plot.tsx";
import type { Renderers } from "./registry.tsx";

type Item = { head: string; rows: Reading[]; x: number; datum: Record<string, Value> };

function partKeys(e: KeyboardEvent, count: number, at: number | null, show: (n: number | null) => void) {
  if (dismissReading(e, at !== null, () => show(null))) return true;
  if (!count) return false;
  const prev = Math.max(0, (at ?? count) - 1);
  const next = Math.min(count - 1, (at ?? -1) + 1);
  const index = { ArrowRight: next, ArrowDown: next, ArrowLeft: prev, ArrowUp: prev, Home: 0, End: count - 1 }[e.key];
  if (typeof index !== "number") return false;
  e.preventDefault();
  show(index);
  return true;
}

// One reading at a time over a set of items: the pointer, or the arrow keys, picks it; a click or Enter presses it.
function Frame({
  title,
  label,
  empty,
  width,
  height,
  items,
  hit,
  press,
  children,
  foot,
  sized,
}: {
  title?: string | undefined;
  label: string;
  empty: string | null;
  width: number;
  height: number;
  items: Item[];
  hit: (x: number, y: number) => number | null;
  press: (datum: Record<string, Value>) => void;
  children: (at: number | null) => ReactNode;
  foot?: ReactNode;
  sized: Ref<HTMLDivElement>;
}) {
  const [at, setAt] = useState<number | null>(null);
  const local = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return hit(e.clientX - box.left, e.clientY - box.top);
  };
  const keys = (e: KeyboardEvent) => {
    if (partKeys(e, items.length, at, setAt)) return;
    if ((e.key === "Enter" || e.key === " ") && at !== null && items[at]) {
      e.preventDefault();
      press(items[at].datum);
    }
  };
  const shown = at !== null ? items[at] : undefined;
  return (
    <div className="chart-cell">
      {title !== undefined && <p className="facet-title">{title}</p>}
      <div ref={sized} className="chart-plot">
        {empty !== null ? (
          <p className="chart-empty">{empty}</p>
        ) : (
          width > 0 && (
            <svg
              width={width}
              height={height}
              role="img"
              tabIndex={0}
              aria-label={`${label}; arrow keys read each part, Enter picks it`}
              onKeyDown={keys}
              onBlur={() => setAt(null)}
              onPointerMove={(e) => setAt(local(e))}
              onPointerLeave={() => setAt(null)}
              onPointerUp={(e) => {
                if (e.button !== 0 || !e.isPrimary) return;
                const i = local(e);
                const item = i === null ? undefined : items[i];
                if (item) press(item.datum);
              }}
            >
              {children(at)}
            </svg>
          )
        )}
        {shown && <Readout x={shown.x} width={width} head={shown.head} rows={shown.rows} />}
      </div>
      {foot}
    </div>
  );
}

const emptyText = (m: Model, props: PlotProps["props"]) =>
  m.given ? (props.y ? `No row has a number in “${props.y}”.` : `No row has “${props.x}”.`) : "No rows yet.";
const other: Look = { "data-k": 1 };
const total = (m: Model, x: number, shown: number[]) => shown.reduce((sum, s) => sum + (m.value(x, s) ?? 0), 0);
const arc = (cx: number, cy: number, r: number, a: number): [number, number] => [
  cx + r * Math.cos(a),
  cy + r * Math.sin(a),
];

function Pie({ m, props, looks: look, keys, hidden, focus, title, pressed, press }: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const f = (props.format ?? "number") as Format;
  const all = m.names.map((_, s) => s);
  const slices = m.xs
    .map((x) => ({ x, name: String(m.raw(x)), v: Math.max(0, total(m, x, all)), k: keys.indexOf(String(m.raw(x))) }))
    .filter((s) => s.v > 0 && !hidden.has(s.k));
  const sum = slices.reduce((a, s) => a + s.v, 0);
  const size = Math.min(width, PLOT);
  const [cx, cy, r] = [width / 2, size / 2, size / 2 - 2];
  const hole = props.mark === "donut" ? r * 0.64 : 0;
  let angle = -Math.PI / 2;
  const drawn = slices.map((s) => {
    const [a, b] = [angle, (angle += (s.v / sum) * Math.PI * 2)];
    return { ...s, a, b };
  });
  const items: Item[] = drawn.map((s) => {
    const [mx] = arc(cx, cy, (r + hole) / 2, (s.a + s.b) / 2);
    return {
      x: mx,
      head: s.name,
      rows: [
        { name: "value", value: formatted(s.v, f), look: look[s.k] ?? other },
        { name: "share", value: `${((s.v / sum) * 100).toFixed(1)}%` },
      ],
      datum: { [keyOf(props.x)]: m.raw(s.x), [keyOf(props.y ?? "count")]: s.v },
    };
  });
  const hit = (x: number, y: number) => {
    const d = Math.hypot(x - cx, y - cy);
    if (d > r || d < hole) return null;
    let a = Math.atan2(y - cy, x - cx);
    if (a < -Math.PI / 2) a += Math.PI * 2;
    const i = drawn.findIndex((s) => a >= s.a && a < s.b);
    return i < 0 ? null : i;
  };
  const path = (a: number, b: number, outer: number, inner: number) => {
    const large = b - a > Math.PI ? 1 : 0;
    const [p, q] = [arc(cx, cy, outer, a), arc(cx, cy, outer, b)];
    if (!inner) return `M${cx},${cy}L${p}A${outer},${outer} 0 ${large} 1 ${q}Z`;
    const [u, v] = [arc(cx, cy, inner, b), arc(cx, cy, inner, a)];
    return `M${p}A${outer},${outer} 0 ${large} 1 ${q}L${u}A${inner},${inner} 0 ${large} 0 ${v}Z`;
  };
  const slicePath = (a: number, b: number) =>
    b - a >= Math.PI * 2 - 1e-9 ? path(a, a + Math.PI, r, hole) + path(a + Math.PI, b, r, hole) : path(a, b, r, hole);
  return (
    <Frame
      title={title}
      label={props.title ?? `${props.mark} chart`}
      empty={slices.length ? null : hidden.size && m.xs.length ? "No visible slices." : emptyText(m, props)}
      width={width}
      height={size}
      items={items}
      hit={hit}
      press={press}
      sized={ref}
    >
      {(at) => (
        <>
          {drawn.map((s, i) => {
            const d = slicePath(s.a, s.b);
            const [lx, ly] = arc(cx, cy, hole ? (r + hole) / 2 : r * 0.64, (s.a + s.b) / 2);
            const share = `${Math.round((s.v / sum) * 100)}%`;
            const room = (s.b - s.a) * (hole ? (r + hole) / 2 : r * 0.64);
            return (
              <g
                key={s.x}
                {...(look[s.k] ?? other)}
                className="series slice"
                data-active={at === i || focus === s.k || undefined}
                data-picked={isPressed(pressed, props, m, s.x, null) || undefined}
              >
                <path d={d} />
                {room > share.length * CH + 8 && (hole ? r - hole : r) > 32 && (
                  <text className="slice-share" x={lx} y={ly} dy="0.32em" textAnchor="middle">
                    {share}
                  </text>
                )}
              </g>
            );
          })}
          {hole > 0 && (
            <text className="donut-total" x={cx} y={cy} dy="0.32em" textAnchor="middle">
              {short((at === null ? undefined : drawn[at]?.v) ?? sum, f)}
            </text>
          )}
        </>
      )}
    </Frame>
  );
}

function radarGeometry(m: Model, shown: number[], width: number, domain: PlotProps["domain"]) {
  const spokes = m.xs;
  let most = domain?.[1] ?? 0;
  if (!domain) for (const x of spokes) for (const s of shown) most = Math.max(most, m.value(x, s) ?? 0);
  const rings = niceTicks(0, most || 1, 4);
  const labelWidth = Math.min(width * 0.21, Math.max(0, ...spokes.map((x) => String(m.raw(x)).length)) * CH);
  const r = Math.max(24, Math.min(PLOT * 0.5, (width - 2 * labelWidth - 24) / 2));
  const height = 2 * r + 40;
  const [cx, cy] = [width / 2, height / 2];
  const angle = (i: number) => -Math.PI / 2 + (i / spokes.length) * Math.PI * 2;
  const point = (i: number, v: number) => arc(cx, cy, (Math.max(0, v) / rings.at(-1)!) * r, angle(i));
  return { rings, r, height, cx, cy, angle, point };
}

function Radar({ m, props, looks: look, hidden, focus, domain, title, pressed, press }: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const f = (props.format ?? "number") as Format;
  const shown = m.names.map((_, i) => i).filter((i) => !hidden.has(i));
  const spokes = m.xs;
  const { rings, r, height, cx, cy, angle, point } = radarGeometry(m, shown, width, domain);
  const items: Item[] = spokes.map((x, i) => ({
    x: arc(cx, cy, r, angle(i))[0],
    head: String(m.raw(x)),
    rows: shown.map((s) => ({ name: m.names[s]!, value: formatted(m.value(x, s), f), look: look[s]! })),
    datum: { [keyOf(props.x)]: m.raw(x), [keyOf(props.y ?? "count")]: total(m, x, shown) },
  }));
  const hit = (x: number, y: number) => {
    if (Math.hypot(x - cx, y - cy) > r + 24) return null;
    const a = Math.atan2(y - cy, x - cx);
    let best = 0;
    spokes.forEach(
      (_, i) =>
        Math.abs(Math.atan2(Math.sin(a - angle(i)), Math.cos(a - angle(i)))) <
          Math.abs(Math.atan2(Math.sin(a - angle(best)), Math.cos(a - angle(best)))) && (best = i),
    );
    return best;
  };
  return (
    <Frame
      title={title}
      label={props.title ?? "radar chart"}
      empty={spokes.length > 2 ? null : spokes.length ? "A radar needs three spokes or more." : emptyText(m, props)}
      width={width}
      height={height}
      items={items}
      hit={hit}
      press={press}
      sized={ref}
    >
      {(at) => (
        <>
          {rings.slice(1).map((t) => (
            <g key={t} className="grid">
              <polygon points={spokes.map((_, i) => point(i, t).join(",")).join(" ")} />
            </g>
          ))}
          {spokes.map((x, i) => {
            const [ex, ey] = arc(cx, cy, r, angle(i));
            const [lx, ly] = arc(cx, cy, r + 12, angle(i));
            const anchor = Math.abs(lx - cx) < 4 ? "middle" : lx > cx ? "start" : "end";
            return (
              <g key={x} className="grid" data-active={at === i || undefined}>
                <line x1={cx} y1={cy} x2={ex} y2={ey} />
                <text className="spoke-name" x={lx} y={ly} dy="0.32em" textAnchor={anchor}>
                  {fitLabel(String(m.raw(x)), anchor === "middle" ? width : Math.min(lx, width - lx))}
                </text>
              </g>
            );
          })}
          <text className="ring-value" x={cx + 6} y={point(0, rings.at(-1)!)[1] + 12}>
            {short(rings.at(-1)!, f)}
          </text>
          {shown.map((s) => (
            <g key={s} {...look[s]} className="series radar" data-active={focus === s || undefined}>
              <polygon
                className="fill"
                points={spokes.map((x, i) => point(i, m.value(x, s) ?? 0).join(",")).join(" ")}
              />
              <polygon points={spokes.map((x, i) => point(i, m.value(x, s) ?? 0).join(",")).join(" ")} />
              {spokes.map((x, i) =>
                at === i || isPressed(pressed, props, m, x, null) ? (
                  <circle
                    key={x}
                    className={at === i ? "reading-dot" : "picked"}
                    cx={point(i, m.value(x, s) ?? 0)[0]}
                    cy={point(i, m.value(x, s) ?? 0)[1]}
                    r="3.5"
                  />
                ) : null,
              )}
            </g>
          ))}
        </>
      )}
    </Frame>
  );
}

function Funnel({ m, props, looks: look, hidden, focus, title, pressed, press }: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const f = (props.format ?? "number") as Format;
  const shown = m.names.map((_, i) => i).filter((i) => !hidden.has(i));
  const stages = [...m.xs].sort((a, b) => a - b);
  const values = stages.map((x) => total(m, x, shown));
  const first = values[0] || 1;
  const most = Math.max(...values, 0) || 1;
  const names = stages.map((x) => String(m.raw(x)));
  const nameWidth = Math.min(width * 0.32, Math.max(...names.map((n) => n.length)) * CH + 12);
  const figures = stages.map((_, i) => `${short(values[i]!, f)}  ${Math.round((values[i]! / first) * 100)}%`);
  const figureWidth = Math.max(...figures.map((t) => t.length)) * CH + 12;
  const [left, plotWidth] = [nameWidth, Math.max(0, width - nameWidth - figureWidth)];
  const ROW = CELL + 4;
  const items: Item[] = stages.map((x, i) => ({
    x: left + plotWidth / 2,
    head: names[i]!,
    rows: [
      ...shown.map((s) => ({ name: m.names[s]!, value: formatted(m.value(x, s), f), look: look[s]! })),
      ...(i
        ? [{ name: "from the step before", value: `${((values[i]! / (values[i - 1] || 1)) * 100).toFixed(1)}%` }]
        : []),
      { name: `from ${names[0]}`, value: `${((values[i]! / first) * 100).toFixed(1)}%` },
    ],
    datum: { [keyOf(props.x)]: m.raw(x), [keyOf(props.y ?? "count")]: values[i]! },
  }));
  const hit = (_: number, y: number) => (y >= 0 && y < stages.length * ROW ? Math.floor(y / ROW) : null);
  return (
    <Frame
      title={title}
      label={props.title ?? "funnel"}
      empty={stages.length ? null : emptyText(m, props)}
      width={width}
      height={stages.length * ROW}
      items={items}
      hit={hit}
      press={press}
      sized={ref}
    >
      {(at) =>
        stages.map((x, i) => {
          const w = (Math.max(0, values[i]!) / most) * plotWidth;
          let from = left + (plotWidth - w) / 2;
          return (
            <g
              key={x}
              className="stage"
              data-active={at === i || undefined}
              data-picked={isPressed(pressed, props, m, x, null) || undefined}
            >
              {at === i && <rect className="band" x={0} y={i * ROW} width={width} height={ROW} />}
              <text className="row-name" x={nameWidth - 12} y={i * ROW + ROW / 2} dy="0.32em" textAnchor="end">
                {names[i]!.length * CH > nameWidth - 12
                  ? `${names[i]!.slice(0, Math.max(1, Math.floor((nameWidth - 12) / CH) - 1))}…`
                  : names[i]!}
              </text>
              {shown.map((s) => {
                const part = values[i]! ? (Math.max(0, m.value(x, s) ?? 0) / values[i]!) * w : 0;
                const rect = (
                  <rect
                    key={s}
                    {...look[s]}
                    className="series"
                    data-active={focus === s || undefined}
                    x={from}
                    y={i * ROW + 4}
                    width={Math.max(part ? 1 : 0, part)}
                    height={ROW - 8}
                  />
                );
                from += part;
                return rect;
              })}
              <text className="stage-value" x={width} y={i * ROW + ROW / 2} dy="0.32em" textAnchor="end">
                {figures[i]}
              </text>
            </g>
          );
        })
      }
    </Frame>
  );
}

type Box = { left: number; top: number; w: number; h: number };
// Squarified: lay areas into rows along the shorter side, starting a new row when the worst aspect ratio would grow.
function squarify<T extends { v: number }>(items: T[], box: Box): (T & Box)[] {
  const sum = items.reduce((a, i) => a + i.v, 0);
  if (!sum) return [];
  const scale = (box.w * box.h) / sum;
  const out: (T & Box)[] = [];
  let rest = { ...box };
  let row: T[] = [];
  const worst = (row: T[], side: number) => {
    const areas = row.map((i) => i.v * scale);
    const s = areas.reduce((a, b) => a + b, 0);
    return Math.max(...areas.map((a) => Math.max((side * side * a) / (s * s), (s * s) / (side * side * a))));
  };
  const lay = () => {
    const area = row.reduce((a, i) => a + i.v * scale, 0);
    const across = rest.w >= rest.h;
    const thick = area / (across ? rest.h : rest.w);
    let at = across ? rest.top : rest.left;
    for (const item of row) {
      const len = (item.v * scale) / thick;
      out.push(
        across
          ? { ...item, left: rest.left, top: at, w: thick, h: len }
          : { ...item, left: at, top: rest.top, w: len, h: thick },
      );
      at += len;
    }
    rest = across
      ? { left: rest.left + thick, top: rest.top, w: rest.w - thick, h: rest.h }
      : { left: rest.left, top: rest.top + thick, w: rest.w, h: rest.h - thick };
    row = [];
  };
  for (const item of [...items].sort((a, b) => b.v - a.v)) {
    const side = Math.min(rest.w, rest.h);
    if (row.length && worst([...row, item], side) > worst(row, side)) lay();
    row.push(item);
  }
  if (row.length) lay();
  return out;
}

function Treemap({ m, props, looks: groupLooks, hidden, focus, title, pressed, press }: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const agentOf = useAgents();
  const tileLooks = looks(
    m.xs.map((x) => String(m.raw(x))),
    agentOf,
  );
  // Without groups, each tile takes its own hue, as a pie's slices do.
  const lookOf = (t: { x: number; s: number }) => (props.series ? groupLooks[t.s]! : tileLooks[m.xs.indexOf(t.x)]!);
  const f = (props.format ?? "number") as Format;
  const shown = m.names.map((_, i) => i).filter((i) => !hidden.has(i));
  const height = m.points.length > 20 ? Math.round(PLOT * 1.5) : PLOT;
  const groups = shown
    .map((s) => ({ s, v: m.xs.reduce((a, x) => a + Math.max(0, m.value(x, s) ?? 0), 0) }))
    .filter((g) => g.v > 0);
  const tiles = squarify(groups, { left: 0, top: 0, w: width, h: height }).flatMap((g) =>
    squarify(
      m.xs.map((x) => ({ x, s: g.s, v: Math.max(0, m.value(x, g.s) ?? 0) })).filter((t) => t.v > 0),
      { left: g.left + 1, top: g.top + 1, w: Math.max(0, g.w - 2), h: Math.max(0, g.h - 2) },
    ),
  );
  const sum = groups.reduce((a, g) => a + g.v, 0);
  const items: Item[] = tiles.map((t) => ({
    x: t.left + t.w / 2,
    head: props.series ? `${m.names[t.s]} · ${m.raw(t.x)}` : String(m.raw(t.x)),
    rows: [
      { name: "value", value: formatted(t.v, f), look: lookOf(t) },
      { name: "share", value: `${((t.v / sum) * 100).toFixed(1)}%` },
    ],
    datum: {
      [keyOf(props.x)]: m.raw(t.x),
      ...(props.series ? { [keyOf(props.series)]: m.names[t.s]! } : {}),
      [keyOf(props.y ?? "count")]: t.v,
    },
  }));
  const hit = (x: number, y: number) => {
    const i = tiles.findIndex((t) => x >= t.left && x < t.left + t.w && y >= t.top && y < t.top + t.h);
    return i < 0 ? null : i;
  };
  return (
    <Frame
      title={title}
      label={props.title ?? "treemap"}
      empty={tiles.length ? null : emptyText(m, props)}
      width={width}
      height={height}
      items={items}
      hit={hit}
      press={press}
      sized={ref}
    >
      {(at) =>
        tiles.map((t, i) => {
          const name = String(m.raw(t.x));
          const value = short(t.v, f);
          const fits = t.w > Math.max(name.length, value.length) * CH + 12 && t.h > 36;
          const share = props.series
            ? Math.round(18 + (t.v / Math.max(...tiles.filter((o) => o.s === t.s).map((o) => o.v))) * 28)
            : 36;
          return (
            <g
              key={`${t.s}:${t.x}`}
              {...lookOf(t)}
              className="series tile"
              data-active={at === i || focus === t.s || undefined}
              data-picked={isPressed(pressed, props, m, t.x, t.s) || undefined}
              style={{ ...lookOf(t).style, "--share": `${share}%` } as CSSProperties}
            >
              <rect x={t.left + 0.5} y={t.top + 0.5} width={Math.max(0, t.w - 1)} height={Math.max(0, t.h - 1)} />
              {fits && (
                <>
                  <text className="tile-name" x={t.left + 8} y={t.top + 16}>
                    {name}
                  </text>
                  <text className="tile-value" x={t.left + 8} y={t.top + 30}>
                    {value}
                  </text>
                </>
              )}
            </g>
          );
        })
      }
    </Frame>
  );
}

const DAY = 86_400_000;
const dayOf = (t: number) => new Date(new Date(t).toDateString()).getTime();
const isoDay = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function calendarDays(m: Model, props: PlotProps["props"], shown: number[]) {
  if (m.kind !== "time" && m.xs.length)
    throw new Error(`x must be ISO dates or times for a calendar; “${props.x}” is not`);
  const days = new Map<number, number>();
  for (const x of m.xs) days.set(dayOf(x), (days.get(dayOf(x)) ?? 0) + total(m, x, shown));
  return days;
}

function calendarGeometry(days: Map<number, number>, width: number) {
  const keys = [...days.keys()].sort((a, b) => a - b);
  const start = keys.length ? dayOf(keys[0]! - ((new Date(keys[0]!).getDay() + 6) % 7) * DAY) : 0;
  const weeks = keys.length ? Math.floor(Math.round((keys.at(-1)! - start) / DAY) / 7) + 1 : 0;
  const gutter = 3 * CH + 8;
  const fit = Math.floor((width - gutter) / Math.max(1, weeks));
  const cell = Math.min(CELL - 6, Math.max(12, fit));
  const perBand = Math.max(1, Math.floor((width - gutter) / cell));
  const bands = Math.ceil(weeks / perBand);
  const bandHeight = 16 + 7 * cell + 8;
  let most = 0;
  for (const v of days.values()) most = Math.max(most, Math.abs(v));
  const place = (t: number) => {
    const week = Math.floor(Math.round((dayOf(t) - start) / DAY) / 7);
    const weekday = (new Date(t).getDay() + 6) % 7;
    return { x: gutter + (week % perBand) * cell, y: Math.floor(week / perBand) * bandHeight + 16 + weekday * cell };
  };
  const months: { x: number; y: number; text: string }[] = [];
  for (let w = 0; w < weeks; w++) {
    const first = start + w * 7 * DAY;
    const monthStart = Array.from({ length: 7 }, (_, d) => dayOf(first + d * DAY + DAY / 2)).find(
      (t) => new Date(t).getDate() === 1,
    );
    const soon = Array.from({ length: 21 }, (_, d) => new Date(dayOf(first + d * DAY + DAY / 2)).getDate() === 1).some(
      Boolean,
    );
    if (monthStart !== undefined || (w % perBand === 0 && !soon)) {
      const t = monthStart ?? first;
      months.push({
        x: gutter + (w % perBand) * cell,
        y: Math.floor(w / perBand) * bandHeight + 10,
        text: new Date(t).toLocaleDateString(undefined, { month: "short" }),
      });
    }
  }
  return { keys, weeks, start, cell, bands, bandHeight, most, place, months };
}

// Days in week columns, Monday on top; more weeks than fit at a readable size wrap into bands, one under another.
function Calendar({ m, props, looks: look, hidden, title, pressed, press }: PlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const f = (props.format ?? "number") as Format;
  const shown = m.names.map((_, i) => i).filter((i) => !hidden.has(i));
  const days = calendarDays(m, props, shown);
  const { keys, weeks, start, cell, bands, bandHeight, most, place, months } = calendarGeometry(days, width);
  const items: Item[] = keys.map((t) => ({
    x: place(t).x + cell / 2,
    head: new Date(t).toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    }),
    rows: [{ name: shown.length === 1 ? m.names[shown[0]!]! : "total", value: formatted(days.get(t), f) }],
    datum: { [keyOf(props.x)]: isoDay(t), [keyOf(props.y ?? "count")]: days.get(t)! },
  }));
  const hit = (x: number, y: number) => {
    const i = keys.findIndex((t) => {
      const p = place(t);
      return x >= p.x && x < p.x + cell && y >= p.y && y < p.y + cell;
    });
    return i < 0 ? null : i;
  };
  const agent = shown.length === 1 && look[shown[0]!]!["data-agent"] !== undefined ? look[shown[0]!]! : null;
  return (
    <Frame
      title={title}
      label={props.title ?? "calendar"}
      empty={keys.length ? null : emptyText(m, props)}
      width={width}
      height={bands * bandHeight}
      items={items}
      hit={hit}
      press={press}
      sized={ref}
      foot={
        keys.length > 0 && (
          <p className="heat-scale">
            <span>{short(0, f)}</span>
            <i aria-hidden="true" />
            <span>{short(most, f)}</span>
          </p>
        )
      }
    >
      {(at) => (
        <g {...(agent ?? {})} className="calendar">
          {Array.from({ length: bands }, (_, b) =>
            ["M", "W", "F"].map((d, k) => (
              <text key={`${b}${d}`} className="axis" x={0} y={b * bandHeight + 16 + (k * 2 + 0.5) * cell} dy="0.32em">
                {d}
              </text>
            )),
          )}
          {months.map((t, i) => (
            <text key={i} className="axis" x={t.x} y={t.y}>
              {t.text}
            </text>
          ))}
          {Array.from({ length: weeks * 7 }, (_, n) => start + n * DAY + DAY / 2)
            .map(dayOf)
            .filter((t) => !days.has(t))
            .map((t) => (
              <rect
                key={t}
                className="cell"
                data-empty=""
                x={place(t).x + 1}
                y={place(t).y + 1}
                width={cell - 2}
                height={cell - 2}
              />
            ))}
          {keys.map((t, i) => (
            <rect
              key={t}
              className="cell"
              data-active={at === i || undefined}
              data-picked={(!!pressed && pressed[keyOf(props.x)] === isoDay(t)) || undefined}
              x={place(t).x + 1}
              y={place(t).y + 1}
              width={cell - 2}
              height={cell - 2}
              style={{ "--share": `${Math.round(8 + (Math.abs(days.get(t)!) / (most || 1)) * 92)}%` } as CSSProperties}
            />
          ))}
        </g>
      )}
    </Frame>
  );
}

export const parts = { pie: Pie, donut: Pie, radar: Radar, funnel: Funnel, treemap: Treemap, calendar: Calendar };

const scaleShare = (low: number, high: number) => (v: number) =>
  Math.min(1, Math.max(0, (v - low) / (high - low || 1)));

type Components = Pick<typeof schemas, "Sparkline" | "Gauge" | "Flow">;

function gaugeGeometry(share: (v: number) => number, targetValue: number | undefined) {
  const [from, sweep] = [(Math.PI * 5) / 6, (Math.PI * 4) / 3];
  const [cx, cy, r] = [84, 80, 72];
  const to = (s: number, radius = r) => arc(cx, cy, radius, from + s * sweep);
  const stroke = (s: number) => `M${to(0)}A${r},${r} 0 ${s * sweep > Math.PI ? 1 : 0} 1 ${to(s)}`;
  const target =
    targetValue !== undefined ? ([to(share(targetValue), r - 8), to(share(targetValue), r + 8)] as const) : null;
  return { cx, cy, stroke, target };
}

function gaugeReading(props: Parameters<Renderers<Components>["Gauge"]>[0]["props"]) {
  const f = props.format ?? "number";
  const [low, high] = [props.min ?? 0, props.max];
  const value = props.value;
  const reading = value === null ? "—" : short(value, f);
  const unitBelow = props.unit && reading.length * 14 + (props.unit.length + 1) * 7 > 116;
  return { f, low, high, reading, unitBelow };
}

type FlowProps = Parameters<Renderers<Components>["Flow"]>[0]["props"];

function flowSelection(selected: FlowProps["selected"]) {
  return selected && typeof selected === "object" ? (selected as Record<string, Value>) : null;
}

function flowGeometry(props: FlowProps, width: number, f: Format) {
  const links: { from: string; to: string; v: number }[] = [];
  for (const row of props.rows) {
    const [from, to, v] = [field(row, props.from), field(row, props.to), props.value ? field(row, props.value) : 1];
    if (from == null || to == null || typeof v !== "number" || v <= 0) continue;
    const same = links.find((l) => l.from === String(from) && l.to === String(to));
    if (same) same.v += v;
    else links.push({ from: String(from), to: String(to), v });
  }
  const names = [...new Set(links.flatMap((l) => [l.from, l.to]))];
  const column = new Map<string, number>();
  const depth = (n: string, seen: string[]): number => {
    if (seen.includes(n)) throw new Error(`a flow cannot loop: ${[...seen.slice(seen.indexOf(n)), n].join(" → ")}`);
    if (!column.has(n))
      column.set(n, Math.max(0, ...links.filter((l) => l.to === n).map((l) => depth(l.from, [...seen, n]) + 1)));
    return column.get(n)!;
  };
  names.forEach((n) => depth(n, []));
  const columns = Math.max(0, ...column.values()) + 1;
  const through = (n: string) =>
    Math.max(
      links.filter((l) => l.to === n).reduce((a, l) => a + l.v, 0),
      links.filter((l) => l.from === n).reduce((a, l) => a + l.v, 0),
    );
  const byColumn = Array.from({ length: columns }, (_, c) => names.filter((n) => column.get(n) === c));
  const GAP = 12;
  const tallest = Math.max(1, ...byColumn.map((c) => c.length));
  const height = Math.max(120, tallest * 36);
  const k = Math.min(
    ...byColumn.map((c) => (height - GAP * (c.length - 1)) / (c.reduce((a, n) => a + through(n), 0) || 1)),
  );
  const nodeX = (c: number) => (columns < 2 ? 0 : (c / (columns - 1)) * (width - 8));
  const place = new Map<string, { x: number; y: number; h: number; out: number; in: number }>();
  byColumn.forEach((c, ci) => {
    const order = ci === 0 ? c : [...c].sort((a, b) => centre(a) - centre(b));
    function centre(n: string) {
      const ins = links.filter((l) => l.to === n && place.has(l.from));
      return (
        ins.reduce((a, l) => a + (place.get(l.from)!.y + place.get(l.from)!.h / 2) * l.v, 0) /
        (ins.reduce((a, l) => a + l.v, 0) || 1)
      );
    }
    let y = (height - order.reduce((a, n) => a + through(n) * k, 0) - GAP * (order.length - 1)) / 2;
    for (const n of order) {
      place.set(n, { x: nodeX(ci), y, h: Math.max(1, through(n) * k), out: 0, in: 0 });
      y += through(n) * k + GAP;
    }
  });
  // Only labels at the same height compete for space across the final gap.
  const spacing = (width - 8) / Math.max(1, columns - 1);
  const labelY = (n: string) => {
    const p = place.get(n)!;
    return Math.max(7, Math.min(height - 7, p.y + p.h / 2));
  };
  const labelOf = (n: string) => {
    const col = column.get(n)!;
    const opposite = col === columns - 1 ? columns - 2 : columns - 1;
    const y = labelY(n);
    const shared = col >= columns - 2 && byColumn[opposite]!.some((o) => Math.abs(labelY(o) - y) < 14);
    const room = shared ? spacing / 2 - 14 : spacing - 20;
    const value = short(through(n), f);
    const labelSpace = room - (value.length + 1) * CH;
    return labelSpace >= Math.min(n.length, 5) * CH && !(n.length * CH > labelSpace && n.length * CH <= room)
      ? { y, name: fitLabel(n, labelSpace), value: ` ${value}` }
      : { y, name: fitLabel(n, room), value: "" };
  };
  const bands = links.map((l) => {
    const [a, b] = [place.get(l.from)!, place.get(l.to)!];
    const w = l.v * k;
    const [y0, y1] = [a.y + a.out + w / 2, b.y + b.in + w / 2];
    a.out += w;
    b.in += w;
    const [x0, x1] = [a.x + 8, b.x];
    const mid = (x0 + x1) / 2;
    return { ...l, w, d: `M${x0},${y0}C${mid},${y0} ${mid},${y1} ${x1},${y1}`, x: mid };
  });
  return { names, columns, column, height, labelOf, place, bands };
}

export const partComponents: Renderers<Components> = {
  Sparkline: ({ props }) => (
    <Spark
      values={props.values.map((v) => (typeof v === "object" && v !== null ? v.value : v))}
      {...(props.format === undefined ? {} : { format: props.format })}
      {...(props.label === undefined ? {} : { label: props.label })}
    />
  ),

  Gauge: ({ props }) => {
    const { f, low, high, reading, unitBelow } = gaugeReading(props);
    const share = scaleShare(low, high);
    const { cx, cy, stroke, target } = gaugeGeometry(share, props.target);
    const value = props.value;
    return (
      <figure
        className="view-gauge"
        role="meter"
        aria-label={props.label}
        aria-valuenow={value ?? undefined}
        aria-valuemin={low}
        aria-valuemax={high}
      >
        <svg width={156} height={130} viewBox="0 0 168 140" aria-hidden="true">
          <path className="gauge-track" d={stroke(1)} />
          {value !== null && share(value) > 0 && <path className="gauge-value" d={stroke(share(value))} />}
          {target && (
            <line className="gauge-target" x1={target[0][0]} y1={target[0][1]} x2={target[1][0]} y2={target[1][1]} />
          )}
          <text
            className="gauge-reading"
            data-long={reading.length > 8 || undefined}
            x={cx}
            y={cy + 8}
            textAnchor="middle"
          >
            {reading}
            {!unitBelow && props.unit && <tspan className="gauge-unit"> {props.unit}</tspan>}
          </text>
          <text className="gauge-end" x={4} y={136} textAnchor="start">
            {short(low, f)}
          </text>
          <text className="gauge-end" x={164} y={136} textAnchor="end">
            {short(high, f)}
          </text>
        </svg>
        <figcaption>
          <span className="label">
            {props.label}
            {unitBelow && ` · ${props.unit}`}
          </span>
          {target && <span className="gauge-note">target {short(props.target!, f)}</span>}
        </figcaption>
      </figure>
    );
  },

  Flow: (view) => {
    const { props } = view;
    const [ref, width] = useWidth<HTMLDivElement>();
    const agentOf = useAgents();
    const selection = useSelection(view, []);
    const f = props.format ?? "number";
    const { names, columns, column, height, labelOf, place, bands } = flowGeometry(props, width, f);
    const look = looks(names, agentOf);
    const [at, setAt] = useState<number | null>(null);
    const pressed = flowSelection(props.selected);
    const datumOf = (b: (typeof bands)[number]) => ({
      [keyOf(props.from)]: b.from,
      [keyOf(props.to)]: b.to,
      [keyOf(props.value ?? "count")]: b.v,
    });
    const keys = (e: KeyboardEvent) => {
      if (partKeys(e, bands.length, at, setAt)) return;
      if (e.key === "Enter" || e.key === " ") {
        const band = at === null ? undefined : bands[at];
        if (!band) return;
        e.preventDefault();
        selection.select(datumOf(band));
      }
    };
    const reading = at !== null ? bands[at] : null;
    return (
      <figure className="chart flow">
        {props.title && (
          <figcaption className="chart-head">
            <span className="chart-title">{props.title}</span>
          </figcaption>
        )}
        <div ref={ref} className="chart-plot">
          {!bands.length ? (
            <p className="chart-empty">
              {props.rows.length ? `No row has a positive number in “${props.value}”.` : "No rows yet."}
            </p>
          ) : (
            width > 0 && (
              <svg
                width={width}
                height={height}
                role="img"
                tabIndex={0}
                aria-label={`${props.title ?? "flow"}; arrow keys read each link, Enter picks it`}
                onKeyDown={keys}
                onBlur={() => setAt(null)}
                onPointerLeave={() => setAt(null)}
              >
                {bands.map((b, i) => (
                  <path
                    key={i}
                    className="flow-link"
                    {...look[names.indexOf(b.from)]}
                    d={b.d}
                    strokeWidth={Math.max(1, b.w)}
                    data-active={at === i || undefined}
                    data-picked={
                      (pressed && pressed[keyOf(props.from)] === b.from && pressed[keyOf(props.to)] === b.to) ||
                      undefined
                    }
                    onPointerEnter={() => setAt(i)}
                    onClick={() => selection.select(datumOf(b))}
                  />
                ))}
                {names.map((n, i) => {
                  const p = place.get(n)!;
                  const last = column.get(n) === columns - 1 && columns > 1;
                  const label = labelOf(n);
                  return (
                    <g
                      key={n}
                      className="flow-node"
                      {...look[i]}
                      data-active={(reading && (reading.from === n || reading.to === n)) || undefined}
                    >
                      <rect x={p.x} y={p.y} width={8} height={p.h} />
                      {label.name && (
                        <text x={last ? p.x - 6 : p.x + 14} y={label.y} dy="0.32em" textAnchor={last ? "end" : "start"}>
                          <tspan className="flow-name">{label.name}</tspan>
                          {label.value}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            )
          )}
          {reading && (
            <Readout
              x={reading.x}
              width={width}
              head={`${reading.from} → ${reading.to}`}
              rows={[
                {
                  name: keyOf(props.value ?? "count"),
                  value: formatted(reading.v, f),
                  look: look[names.indexOf(reading.from)]!,
                },
              ]}
            />
          )}
        </div>
      </figure>
    );
  },
};
