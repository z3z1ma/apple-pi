// Chart and Timeline: hand-drawn SVG over one measured width, with a reading under the pointer and a range brush.
import { useId, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useBoundProp } from "@json-render/react";
import type { display as schemas } from "../../instruments/components/display.ts";
import { clock, duration, field, formatted, isTime, niceTicks, timeTicks, Title, tone, useWidth, when, type Format } from "./common.tsx";
import { useAgents, useView } from "./host.tsx";
import type { Renderers } from "./registry.tsx";

// The width of one mono-s figure, to fit labels before they are drawn.
const CH = 6.6;
const PLOT = 192;
const CELL = 24;
const LANE = 28;
const AXIS = 24;
const MIN_SPAN = 4;

type Value = string | number | boolean | null;
type Agents = ReturnType<typeof useAgents>;
type Range = { from: Value; to: Value } | null;

// Round time ticks whose labels fit the width they share.
function timeAxis(low: number, high: number, width: number) {
  const first = timeTicks(low, high, width / 96);
  const room = width / (Math.max(...first.ticks.map((t) => clock(t, first.step).length)) * CH + 16);
  return first.ticks.length - 1 > room ? timeTicks(low, high, room) : first;
}

// Axis labels centred on their ticks, kept inside [low, high], and dropped where they would touch the one before.
function AxisLabels({ ticks, low, high, y }: { ticks: { x: number; text: string }[]; low: number; high: number; y: number }) {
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

// A range the human drags across a plot, written to the bound state path as {from, to}; a click clears it.
function useBrush(value: unknown, path: string | undefined, pick: (a: number, b: number) => Range) {
  const [, set] = useBoundProp<unknown>(value, path);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  if (!path) return { drag: null, down() {}, move() {}, up() {}, keys() {} };
  return {
    drag,
    down: (e: PointerEvent<Element>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag([at(e), at(e)]);
    },
    move: (e: PointerEvent<Element>) => drag && setDrag([drag[0], at(e)]),
    up: () => {
      if (!drag) return;
      const [a, b] = [Math.min(...drag), Math.max(...drag)];
      setDrag(null);
      set(b - a < 3 ? null : pick(a, b));
    },
    keys: (e: KeyboardEvent) => e.key === "Escape" && set(null),
  };
}

const rangeOf = (value: unknown): Range => (value && typeof value === "object" && "from" in value && "to" in value ? (value as Range) : null);

function Shade({ from, to, top, height }: { from: number; to: number; top: number; height: number }) {
  return <rect className="brush" x={Math.min(from, to)} y={top} width={Math.abs(to - from)} height={height} />;
}

// Series are told apart by an agent's hue, or by grey and line style when no agent names them.
function seriesLook(name: string, index: number, agentOf: Agents) {
  const agent = agentOf(name);
  return agent ? { style: agent.style, "data-agent": "" } : { "data-k": index % 4 };
}

// One reading at a time over a set of positions: the pointer or the arrow keys pick it.
function useReading(count: number) {
  const [now, setNow] = useState<number | null>(null);
  const keys = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setNow((n) => Math.min(count - 1, Math.max(0, n === null ? (e.key === "ArrowLeft" ? count - 1 : 0) : n + (e.key === "ArrowLeft" ? -1 : 1))));
  };
  return { at: now !== null && now < count ? now : null, set: setNow, keys };
}

function Readout({ x, width, head, rows }: { x: number; width: number; head: string; rows: { name: string; value: string; look?: object; mark?: ReactNode }[] }) {
  const side: CSSProperties = x > width / 2 ? { right: width - x + 12 } : { left: x + 12 };
  return (
    <div className="readout" style={side} aria-live="polite">
      <p className="readout-head">{head}</p>
      {rows.map((r) => (
        <p key={r.name} className="readout-row" {...r.look}>
          <i aria-hidden="true" />
          <span className="readout-name">
            {r.mark}
            {r.name}
          </span>
          <b>{r.value}</b>
        </p>
      ))}
    </div>
  );
}

function shape(all: Record<string, unknown>[], xField: string, yField: string, seriesField?: string) {
  const rows = all.map((r) => ({ x: field(r, xField) ?? null, y: field(r, yField) ?? null, series: seriesField ? field(r, seriesField) : null }));
  const usable = rows.filter((r) => typeof r.y === "number" && r.x != null && r.x !== "");
  const raw = usable.map((r) => r.x);
  const kind = raw.every((v) => typeof v === "number") ? "number" : raw.every(isTime) ? "time" : "category";
  const categories = [...new Set(raw.map(String))];
  const xOf = (v: Value) => (kind === "number" ? (v as number) : kind === "time" ? Date.parse(v as string) : categories.indexOf(String(v)));
  const nameOf = (r: (typeof rows)[number]) => (seriesField ? String(r.series ?? "—") : yField);
  const names = [...new Set(usable.map(nameOf))];
  const points = usable.map((r) => ({ x: xOf(r.x), y: r.y as number, s: names.indexOf(nameOf(r)) }));
  const xs = [...new Set(points.map((p) => p.x))].sort((a, b) => a - b);
  const sums = new Map<string, number>();
  for (const p of points) sums.set(`${p.x}|${p.s}`, (sums.get(`${p.x}|${p.s}`) ?? 0) + p.y);
  const valueAt = (x: number, s: number) => sums.get(`${x}|${s}`);
  const rawOf = (x: number): Value => (kind === "number" ? x : kind === "time" ? new Date(x).toISOString() : categories[x]);
  return { kind, categories, names, points, xs, valueAt, rawOf, empty: rows.length > 0 && usable.length === 0 };
}

type Charts = Pick<typeof schemas, "Chart" | "Timeline">;

export const charts: Renderers<Charts> = {
  Chart: ({ props, bindings }) => {
    const [ref, width] = useWidth<HTMLDivElement>();
    const agentOf = useAgents();
    const [hidden, setHidden] = useState<Set<number>>(new Set());
    const [focus, setFocus] = useState<number | null>(null);
    const f = (props.format ?? "number") as Format;
    const { kind, names, points, xs, valueAt, rawOf, empty } = shape(props.rows, props.x, props.y, props.series);
    const shown = names.map((_, i) => i).filter((i) => !hidden.has(i));
    const band = ["bar", "stacked", "heat"].includes(props.mark) || kind === "category";
    const heat = props.mark === "heat";
    const stacking = props.mark === "stacked" || props.mark === "area";

    const ys = stacking
      ? xs.flatMap((x) => [shown.reduce((sum, s) => sum + Math.max(0, valueAt(x, s) ?? 0), 0), shown.reduce((sum, s) => sum + Math.min(0, valueAt(x, s) ?? 0), 0)])
      : points.filter((p) => !hidden.has(p.s)).map((p) => p.y);
    const scatter = props.mark === "scatter";
    const yTicks = niceTicks(scatter ? Math.min(...ys) : Math.min(0, ...ys), scatter ? Math.max(...ys) : Math.max(0, ...ys), 4);
    const nameWidth = Math.max(...names.map((n) => n.length)) * CH + (names.some((n) => agentOf(n)) ? 16 : 0);
    const pad = { left: 12 + (heat ? nameWidth : Math.max(...yTicks.map((t) => formatted(t, f).length)) * CH), right: 12, top: 8 };
    const plotHeight = heat ? names.length * CELL : PLOT;
    const pw = Math.max(0, width - pad.left - pad.right);
    const height = pad.top + plotHeight + AXIS;

    const now = Date.now();
    const gaps = xs.slice(1).map((x, i) => x - xs[i]);
    const live = kind === "time" && !band && xs.length > 0 && now >= xs.at(-1)! && now - xs.at(-1)! <= Math.max(0, ...gaps);
    const [x0, x1] = [xs[0] ?? 0, live ? now : (xs.at(-1) ?? 1)];
    const bw = pw / Math.max(1, xs.length);
    const index = new Map(xs.map((x, i) => [x, i]));
    const sx = (x: number) => (band ? pad.left + ((index.get(x) ?? 0) + 0.5) * bw : pad.left + (x1 === x0 ? pw / 2 : ((x - x0) / (x1 - x0)) * pw));
    const [y0, y1] = [yTicks[0], yTicks.at(-1)!];
    const sy = (y: number) => pad.top + plotHeight - ((y - y0) / (y1 - y0 || 1)) * plotHeight;
    const step = Math.min(...gaps);

    const label = (x: number, unit?: number) => (kind === "time" ? clock(x, unit ?? step) : kind === "number" ? formatted(x, "number") : String(rawOf(x)));
    const xTicks = band
      ? (() => {
          const every = Math.ceil((xs.length * (Math.max(...xs.map((x) => label(x).length)) * CH + 16)) / Math.max(1, pw));
          return xs.filter((_, i) => i % every === 0).map((x) => ({ x, text: label(x) }));
        })()
      : kind === "time"
        ? (() => {
            const t = timeAxis(x0, x1, pw);
            return t.ticks.filter((x) => x >= x0 && x <= x1).map((x) => ({ x, text: clock(x, t.step) }));
          })()
        : niceTicks(x0, x1, pw / 80)
            .filter((x) => x >= x0 && x <= x1)
            .map((x) => ({ x, text: formatted(x, "number") }));

    const byX = scatter ? [...points].filter((p) => !hidden.has(p.s)).sort((a, b) => a.x - b.x || a.y - b.y) : [];
    const reading = useReading(scatter ? byX.length : xs.length);
    const [heatAt, setHeatAt] = useState<number | null>(null);
    const nearest = (px: number) => xs.reduce((best, x, i) => (Math.abs(sx(x) - px) < Math.abs(sx(xs[best]) - px) ? i : best), 0);
    const nearestPoint = (px: number, py: number) => byX.reduce((best, p, i) => (Math.hypot(sx(p.x) - px, sy(p.y) - py) < Math.hypot(sx(byX[best].x) - px, sy(byX[best].y) - py) ? i : best), 0);
    const invert = (px: number) => {
      if (band) return xs[Math.min(xs.length - 1, Math.max(0, Math.floor((px - pad.left) / bw)))];
      return x0 + ((Math.min(pad.left + pw, Math.max(pad.left, px)) - pad.left) / (pw || 1)) * (x1 - x0);
    };
    const brush = useBrush(props.range, bindings?.range, (a, b) => {
      const [from, to] = [invert(a), invert(b)];
      if (band) return { from: rawOf(from), to: rawOf(to) };
      return kind === "time" ? { from: new Date(from).toISOString(), to: new Date(to).toISOString() } : { from: +from.toPrecision(6), to: +to.toPrecision(6) };
    });
    const range = rangeOf(props.range);
    const place = (v: Value, end: boolean) => {
      const x = kind === "time" ? when(v as string) : kind === "number" ? (v as number) : xs.find((x) => rawOf(x) === v);
      if (x === undefined || Number.isNaN(x)) return null;
      return band ? sx(x) + (end ? bw / 2 : -bw / 2) : sx(x);
    };
    const ranged = range && [place(range.from, false), place(range.to, true)];

    const look = (s: number) => seriesLook(names[s], s, agentOf);
    const rowsAt = (x: number) =>
      shown.map((s) => ({ name: names[s], value: formatted(valueAt(x, s), f), look: look(s), mark: agentOf(names[s])?.mark }));
    let readout: ReactNode = null;
    let cross: number | null = null;
    if (heat && heatAt !== null) {
      const [x, s] = [xs[heatAt % xs.length], Math.floor(heatAt / xs.length)];
      readout = <Readout x={sx(x)} width={width} head={label(x)} rows={[{ name: names[s], value: formatted(valueAt(x, s), f), look: look(s), mark: agentOf(names[s])?.mark }]} />;
    } else if (scatter && reading.at !== null) {
      const p = byX[reading.at];
      cross = sx(p.x);
      readout = <Readout x={cross} width={width} head={label(p.x)} rows={[{ name: names[p.s], value: formatted(p.y, f), look: look(p.s), mark: agentOf(names[p.s])?.mark }]} />;
    } else if (!heat && !scatter && reading.at !== null) {
      const x = xs[reading.at];
      cross = sx(x);
      const rows: { name: string; value: string; look?: object; mark?: ReactNode }[] = rowsAt(x);
      if (props.mark === "stacked" && shown.length > 1) rows.push({ name: "total", value: formatted(shown.reduce((sum, s) => sum + (valueAt(x, s) ?? 0), 0), f) });
      readout = <Readout x={cross} width={width} head={label(x)} rows={rows} />;
    }

    const patternId = useId();
    const fills = (s: number) => ({ ...look(s), className: "series" });
    const marks: ReactNode[] = [];
    if (props.mark === "line" || props.mark === "scatter")
      for (const s of shown) {
        const own = points.filter((p) => p.s === s).sort((a, b) => a.x - b.x);
        marks.push(
          <g key={s} {...fills(s)} data-active={focus === s || undefined}>
            {props.mark === "line" && own.length > 1 && <polyline points={own.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ")} />}
            {(props.mark === "scatter" || own.length === 1) && own.map((p, i) => <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r="3" />)}
            {cross !== null && !scatter && reading.at !== null && valueAt(xs[reading.at], s) !== undefined && <circle className="reading-dot" cx={cross} cy={sy(valueAt(xs[reading.at], s)!)} r="3.5" />}
            {scatter && reading.at !== null && byX[reading.at].s === s && <circle className="reading-dot" cx={sx(byX[reading.at].x)} cy={sy(byX[reading.at].y)} r="5" />}
          </g>,
        );
      }
    if (props.mark === "area") {
      const base = new Map(xs.map((x) => [x, 0]));
      for (const s of shown) {
        const lower = xs.map((x) => base.get(x)!);
        const upper = xs.map((x, i) => lower[i] + Math.max(0, valueAt(x, s) ?? 0));
        xs.forEach((x, i) => base.set(x, upper[i]));
        const top = xs.map((x, i) => `${sx(x).toFixed(1)},${sy(upper[i]).toFixed(1)}`);
        const bottom = xs.map((x, i) => `${sx(x).toFixed(1)},${sy(lower[i]).toFixed(1)}`).reverse();
        marks.push(
          <g key={s} {...fills(s)} data-active={focus === s || undefined}>
            {xs.length > 1 ? <polygon className="fill" points={[...top, ...bottom].join(" ")} /> : <circle cx={sx(xs[0])} cy={sy(upper[0])} r="3" />}
            {xs.length > 1 && <polyline points={top.join(" ")} />}
            {reading.at !== null && <circle className="reading-dot" cx={sx(xs[reading.at])} cy={sy(upper[reading.at])} r="3.5" />}
          </g>,
        );
      }
    }
    if (props.mark === "bar" || props.mark === "stacked") {
      const inner = bw * 0.72;
      const up = new Map(xs.map((x) => [x, 0]));
      const down = new Map(xs.map((x) => [x, 0]));
      shown.forEach((s) => {
        const bars = xs.flatMap((x) => {
          const v = valueAt(x, s);
          if (v === undefined) return [];
          const beside = props.mark === "bar" ? shown.filter((o) => valueAt(x, o) !== undefined) : [s];
          const each = inner / beside.length;
          const left = sx(x) - inner / 2 + beside.indexOf(s) * each;
          const from = props.mark === "stacked" ? (v >= 0 ? up : down).get(x)! : 0;
          if (props.mark === "stacked") (v >= 0 ? up : down).set(x, from + v);
          const [a, b] = [sy(from), sy(from + v)];
          return [<rect key={x} x={left} y={Math.min(a, b)} width={Math.max(1, each)} height={Math.max(1, Math.abs(b - a))} />];
        });
        marks.push(
          <g key={s} {...fills(s)} data-active={focus === s || undefined} fill={s % 4 === 3 && !agentOf(names[s]) ? `url(#${CSS.escape(patternId)})` : undefined}>
            {bars}
          </g>,
        );
      });
    }
    if (heat) {
      const most = Math.max(...points.map((p) => Math.abs(p.y)), 0) || 1;
      names.forEach((name, s) =>
        marks.push(
          <g key={s} className="heat-row" {...(agentOf(name) ? { style: agentOf(name)!.style, "data-agent": "" } : {})}>
            <text className="axis heat-name" x={pad.left - 8} y={pad.top + s * CELL + CELL / 2} dy="0.32em" textAnchor="end">
              {name}
            </text>
            {xs.map((x, i) => {
              const v = valueAt(x, s);
              const share = v === undefined ? 0 : Math.abs(v) / most;
              const text = formatted(v, f);
              return (
                <g key={x} onPointerEnter={() => setHeatAt(s * xs.length + i)}>
                  <rect className="cell" data-empty={v === undefined || undefined} data-active={heatAt === s * xs.length + i || undefined} x={pad.left + i * bw + 0.5} y={pad.top + s * CELL + 0.5} width={Math.max(1, bw - 1)} height={CELL - 1} style={{ "--share": `${Math.round(8 + share * 92)}%` } as CSSProperties} />
                  {v !== undefined && bw >= text.length * CH + 8 && (
                    <text className="cell-value" data-strong={share > 0.55 || undefined} x={pad.left + (i + 0.5) * bw} y={pad.top + s * CELL + CELL / 2} dy="0.32em" textAnchor="middle">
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

    const named = names.length > 1 || !!props.series;
    const pointer = (e: PointerEvent<SVGSVGElement>) => {
      brush.move(e);
      if (heat) return;
      const px = at(e);
      if (scatter) reading.set(nearestPoint(px, e.clientY - e.currentTarget.getBoundingClientRect().top));
      else reading.set(nearest(px));
    };
    const total = props.rows.length;
    return (
      <figure className="chart" data-mark={props.mark}>
        <Title text={props.title}>
          {props.unit && <span className="chart-unit">{props.unit}</span>}
          {range && (
            <span className="chart-range">
              {kind === "time" ? `${clock(when(range.from as string))} → ${clock(when(range.to as string))}` : `${String(range.from)} → ${String(range.to)}`}
            </span>
          )}
        </Title>
        <div ref={ref} className="chart-plot" data-focus={focus ?? undefined} data-brush={bindings?.range ? "" : undefined}>
          {!points.length ? (
            <p className="chart-empty" style={{ height: PLOT }}>
              {empty ? `No row has a number in “${props.y}”.` : total ? "Nothing to chart." : "No rows yet."}
            </p>
          ) : (
            width > 0 && (
              <svg
                width={width}
                height={height}
                role="img"
                tabIndex={0}
                aria-label={`${props.title ?? `${props.mark} chart`}; arrow keys read each point${bindings?.range ? "; drag to set a range, Escape clears it" : ""}`}
                onKeyDown={(e) => {
                  reading.keys(e);
                  brush.keys(e);
                }}
                onBlur={() => reading.set(null)}
                onPointerDown={brush.down}
                onPointerMove={pointer}
                onPointerUp={brush.up}
                onPointerLeave={() => {
                  reading.set(null);
                  setHeatAt(null);
                }}
              >
                <defs>
                  <pattern id={patternId} width="4" height="4" patternUnits="userSpaceOnUse">
                    <rect className="dots-ground" width="4" height="4" />
                    <circle className="dots" cx="2" cy="2" r="1" />
                  </pattern>
                </defs>
                {!heat &&
                  yTicks.map((t) => (
                    <g key={t} className="grid" data-zero={t === 0 || undefined}>
                      <line x1={pad.left} x2={pad.left + pw} y1={sy(t)} y2={sy(t)} />
                      <text x={pad.left - 8} y={sy(t)} dy="0.32em" textAnchor="end">
                        {formatted(t, f)}
                      </text>
                    </g>
                  ))}
                <AxisLabels ticks={xTicks.map((t) => ({ x: sx(t.x), text: t.text }))} low={0} high={width} y={pad.top + plotHeight + 16} />
                {band && cross !== null && <rect className="band" x={cross - bw / 2} y={pad.top} width={bw} height={plotHeight} />}
                {marks}
                {!band && cross !== null && <line className="crosshair" x1={cross} x2={cross} y1={pad.top} y2={pad.top + plotHeight} />}
                {live && (
                  <g className="now">
                    <line x1={sx(now)} x2={sx(now)} y1={pad.top} y2={pad.top + plotHeight} />
                    <text x={sx(now) - 4} y={pad.top + 10} textAnchor="end">
                      now
                    </text>
                  </g>
                )}
                {ranged && ranged[0] !== null && ranged[1] !== null && <Shade from={ranged[0]} to={ranged[1]} top={pad.top} height={plotHeight} />}
                {brush.drag && <Shade from={brush.drag[0]} to={brush.drag[1]} top={pad.top} height={plotHeight} />}
              </svg>
            )
          )}
          {readout}
        </div>
        {heat && points.length > 0 && (
          <p className="heat-scale">
            <span>{formatted(Math.min(0, ...points.map((p) => p.y)), f)}</span>
            <i aria-hidden="true" />
            <span>{formatted(Math.max(...points.map((p) => p.y)), f)}</span>
          </p>
        )}
        {named && !heat && points.length > 0 && (
          <ul className="legend" data-mark={props.mark}>
            {names.map((name, s) => (
              <li key={name} {...look(s)}>
                <button
                  type="button"
                  aria-pressed={!hidden.has(s)}
                  title={hidden.has(s) ? `Show ${name}` : `Hide ${name}`}
                  onClick={() => setHidden((now) => (now.has(s) ? new Set([...now].filter((n) => n !== s)) : new Set(now).add(s)))}
                  onPointerEnter={() => setFocus(s)}
                  onPointerLeave={() => setFocus(null)}
                >
                  <i aria-hidden="true" style={s % 4 === 3 && !agentOf(name) ? { background: "var(--fg-3)" } : undefined} />
                  {agentOf(name)?.mark}
                  {name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </figure>
    );
  },

  Timeline: ({ props, bindings }) => {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [shown, setShown] = useState<number | null>(null);
    const { open } = useView();
    const agentOf = useAgents();
    const hatch = useId();
    const arrow = useId();
    const now = Date.now();
    const spans = props.items.map((item) => ({ ...item, from: when(item.start), to: item.end == null ? Math.max(now, when(item.start)) : when(item.end) }));
    const markers = (props.markers ?? []).map((m) => ({ ...m, t: when(m.at) }));
    const lanes = [...new Set(spans.map((s) => s.lane))];
    const times = [...spans.flatMap((s) => [s.from, s.to]), ...markers.map((m) => m.t)];
    const { step, ticks } = timeAxis(Math.min(...times), Math.max(...times), width);
    const [t0, t1] = [ticks[0], ticks.at(-1)!];
    const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * width;
    const nowShown = now >= t0 && now <= t1;
    const nowLabelled = nowShown && !markers.some((m) => x(m.t) < x(now) && x(m.t) + (m.label.length + 2) * CH > x(now) - 4 * CH);
    const top = markers.length || nowShown ? 20 : 0;
    const laneY = (lane: string) => top + lanes.indexOf(lane) * LANE;
    const height = top + lanes.length * LANE + AXIS;
    const box = (s: (typeof spans)[number]) => {
      const left = x(s.from);
      return { left, width: Math.max(MIN_SPAN, x(s.to) - left), y: laneY(s.lane) + 8, h: LANE - 16 };
    };
    const byId = new Map(spans.filter((s) => s.id != null).map((s) => [s.id, s]));
    const brush = useBrush(props.range, bindings?.range, (a, b) => ({ from: new Date(t0 + (a / width) * (t1 - t0)).toISOString(), to: new Date(t0 + (b / width) * (t1 - t0)).toISOString() }));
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
        ? [[out, ya], [out + 6, ya], [out + 6, yb], [q.left, yb]]
        : [[out, ya], [out + 6, ya], [out + 6, edge], [q.left - 6, edge], [q.left - 6, yb], [q.left, yb]];
    });
    // A label beside its span starts after the link lines on its row and ends before the next span.
    const labelOf = (s: (typeof spans)[number], i: number) => {
      if (!s.label) return null;
      const b = box(s);
      const need = s.label.length * CH + 8;
      if (b.width >= need) return { x: b.left + 4, inside: true };
      const [top, bottom] = [b.y, b.y + b.h];
      const next = Math.min(width, ...spans.filter((o, j) => j !== i && o.lane === s.lane && o.from >= s.to).map((o) => x(o.from)));
      const lines = routes
        .flatMap((points) => points.slice(1).map((q, k) => [points[k], q]))
        .filter(([p, q]) => Math.min(p[1], q[1]) <= bottom && Math.max(p[1], q[1]) >= top)
        .map(([p, q]) => [Math.min(p[0], q[0]), Math.max(p[0], q[0])])
        .sort((m, n) => m[0] - n[0]);
      let at = b.left + b.width + 4;
      for (const [from, to] of lines) if (to >= at && from - 4 < at + need) at = to + 4;
      return at + need <= next ? { x: at, inside: false } : null;
    };
    if (!spans.length) return <p className="chart-empty" style={{ height: LANE * 2 }}>No spans yet.</p>;
    return (
      <figure className="timeline">
        <Title>
          <span className="chart-reading" aria-live="polite">
            {reading
              ? [reading.lane, reading.label, `${clock(reading.from)} → ${reading.end == null ? "now" : clock(reading.to)}`, duration((reading.to - reading.from) / 1000), reading.status].filter(Boolean).join(" · ")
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
                  <line key={lane} className="lane-rule" x1={0} x2={width} y1={top + (i + 1) * LANE - 0.5} y2={top + (i + 1) * LANE - 0.5} />
                ))}
                {ticks.slice(1, -1).map((t) => (
                  <line key={t} className="rule" x1={x(t)} x2={x(t)} y1={top} y2={top + lanes.length * LANE} />
                ))}
                <AxisLabels ticks={ticks.map((t) => ({ x: x(t), text: clock(t, step) }))} low={0} high={width} y={top + lanes.length * LANE + 16} />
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
                      onKeyDown={(e) => s.ref && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open(s.ref))}
                    >
                      <title>{name}</title>
                      <rect x={b.left} y={b.y} width={b.width} height={b.h} fill={state === "pending" ? `url(#${CSS.escape(hatch)})` : undefined} />
                      {text && (
                        <text className="span-label" data-inside={text.inside || undefined} x={text.x} y={b.y + b.h / 2} dy="0.32em">
                          {s.label}
                        </text>
                      )}
                    </g>
                  );
                })}
                {markers.map((m, i) => (
                  <line key={i} className="marker" x1={x(m.t)} x2={x(m.t)} y1={top - 4} y2={top + lanes.length * LANE} />
                ))}
                {nowShown && <line className="now" x1={x(now)} x2={x(now)} y1={top - 4} y2={top + lanes.length * LANE} />}
                <g className="marker">
                  <AxisLabels ticks={markers.map((m) => ({ x: x(m.t) + (m.label.length * CH) / 2 + 4, text: m.label }))} low={0} high={width} y={12} />
                </g>
                {nowLabelled && (
                  <text className="now" x={x(now) - 4} y={12} textAnchor="end">
                    now
                  </text>
                )}
                {range && <Shade from={x(when(range.from as string))} to={x(when(range.to as string))} top={top} height={lanes.length * LANE} />}
                {brush.drag && <Shade from={brush.drag[0]} to={brush.drag[1]} top={top} height={lanes.length * LANE} />}
              </svg>
            )}
          </div>
        </div>
      </figure>
    );
  },
};
