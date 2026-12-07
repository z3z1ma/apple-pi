import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { useBoundProp } from "@json-render/react";
import { reference, type display as schemas } from "../../instruments/components/display.ts";
import { dollars } from "../facts.ts";
import { useAgents, useView } from "./host.tsx";
import type { Renderers, ViewProps } from "./registry.tsx";

export type Format = "number" | "money" | "duration" | "time" | "status" | "ref";

const grouped = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function duration(s: number) {
  if (s < 1) return `${Math.round(s * 1000)}ms`;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

const when = (t: string | number) => (typeof t === "number" ? t : Date.parse(t));

function clock(t: number, step = 1000) {
  const date = new Date(t);
  if (step >= DAY) return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: step < MINUTE ? "2-digit" : undefined, hourCycle: "h23" });
  return new Date().toDateString() === date.toDateString() ? time : `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

export function formatted(value: unknown, format?: Format): string {
  if (value === null || value === undefined || value === "") return "—";
  if (format === "time") return Number.isNaN(when(value as string)) ? String(value) : clock(when(value as string));
  if (typeof value !== "number") return String(value);
  if (format === "money") return dollars(value);
  if (format === "duration") return duration(value);
  return format === "number" ? grouped.format(value) : String(value);
}

export function tone(status: string) {
  const s = status.toLowerCase();
  if (s === "exit 0" || ["ok", "done", "passed", "success"].includes(s)) return "ok";
  if (/^exit -?\d+$/.test(s) || ["failed", "error", "timed_out", "interrupted"].includes(s)) return "failed";
  if (s === "running") return "running";
  if (["pending", "queued", "draft"].includes(s)) return "pending";
  return s === "waiting" ? "waiting" : "plain";
}

export const StatusMark = ({ status, label }: { status: string; label?: string }) => (
  <span className="state-word" data-tone={tone(status)}>
    <i aria-hidden="true" />
    {label ?? status.replace("_", " ")}
  </span>
);

export const isRef = (value: unknown): value is string => reference.safeParse(value).success;

function refLabel(ref: string) {
  const [kind, target] = [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];
  if (kind === "task") return `task ${target}`;
  if (kind === "file" || kind === "view") return target.replace(/@sha256:\w+/, "").split("/").pop();
  return target.replace(/\b([0-9a-f]{6})[0-9a-f]+/g, "$1");
}

export function RefButton({ value }: { value: string }) {
  const { open } = useView();
  return (
    <button
      type="button"
      className="ref"
      title={value}
      onClick={(e) => {
        e.stopPropagation();
        open(value);
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {refLabel(value)}
    </button>
  );
}

// Space selects and Enter presses; arrows move focus to the neighbouring row.
export const rowKeys = (select: (press?: boolean) => void) => (e: KeyboardEvent<HTMLElement>) => {
  if (e.target !== e.currentTarget) return;
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    select(e.key === "Enter");
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    ((e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling) as HTMLElement | null)?.focus();
  }
};

const same = (a: unknown, b: unknown) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if ("id" in a && "id" in b) return a.id === b.id;
  return JSON.stringify(a) === JSON.stringify(b);
};

// The item, written to the bound state path (or kept here when unbound). Bound, a click selects and a click on the
// selected item presses; unbound, a click presses. An item with an id stays selected as its values change, and the
// state follows its latest values.
export function useSelection(view: ViewProps<{ selected?: unknown }>, items: unknown[]) {
  const path = view.bindings?.selected;
  const [bound, setBound] = useBoundProp<unknown>(view.props.selected, path);
  const [local, setLocal] = useState<unknown>(null);
  const selected = path ? bound : local;
  const latest = items.find((item) => same(item, selected));
  useEffect(() => {
    if (path && latest !== undefined && JSON.stringify(latest) !== JSON.stringify(selected)) setBound(latest);
  }, [latest, selected]);
  const press = view.on("press");
  return {
    is: (item: unknown) => same(item, selected),
    select: (item: unknown, now = false) => {
      const again = same(item, selected);
      if (path) setBound(item);
      else setLocal(item);
      if (!path || again || now) press.emit();
    },
  };
}

function useWidth<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

// Round steps that cover [low, high] in about `count` intervals.
function niceTicks(low: number, high: number, count: number) {
  const span = high - low || Math.abs(high) || 1;
  const rough = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough)!;
  const first = Math.floor(low / step) * step;
  const last = Math.ceil((low + span) / step) * step;
  return Array.from({ length: Math.round((last - first) / step) + 1 }, (_, i) => first + i * step);
}

const TIME_STEPS = [1, 2, 5, 10, 15, 30].map((s) => s * 1000).concat([1, 2, 5, 10, 15, 30].map((m) => m * MINUTE), [1, 2, 3, 6, 12].map((h) => h * HOUR), [1, 2, 7].map((d) => d * DAY));

// Round time steps that cover [low, high] with at most `count` intervals; the ends are round, so a growing range
// moves only its present edge.
function timeTicks(low: number, high: number, count: number) {
  const step = TIME_STEPS.find((s) => (high - low) / s <= Math.max(1, count)) ?? TIME_STEPS.at(-1)!;
  const offset = new Date(low).getTimezoneOffset() * MINUTE;
  const first = Math.floor((low - offset) / step) * step + offset;
  const last = Math.max(first + step, Math.ceil((high - offset) / step) * step + offset);
  return { step, ticks: Array.from({ length: Math.round((last - first) / step) + 1 }, (_, i) => first + i * step) };
}

// One reading at a time over a set of points: the pointer or the arrow keys pick it.
function useReading(count: number) {
  const [at, setAt] = useState<number | null>(null);
  const keys = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setAt((now) => Math.min(count - 1, Math.max(0, now === null ? (e.key === "ArrowLeft" ? count - 1 : 0) : now + (e.key === "ArrowLeft" ? -1 : 1))));
  };
  return { at: at !== null && at < count ? at : null, setAt, focus: { tabIndex: 0, onKeyDown: keys, onBlur: () => setAt(null) } };
}

const Title = ({ text, children }: { text?: string; children?: ReactNode }) =>
  text || children ? (
    <figcaption className="chart-head">
      {text && <span className="chart-title">{text}</span>}
      {children}
    </figcaption>
  ) : null;

function Line({ values, width, height, low, high }: { values: number[]; width: number; height: number; low: number; high: number }) {
  const x = (i: number) => (values.length < 2 ? width / 2 : (i / (values.length - 1)) * width);
  const y = (v: number) => height - ((v - low) / (high - low || 1)) * height;
  return <polyline points={values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} />;
}

type Point = { x: number; y: number };
type Series = { name: string; points: Point[] };

function lineData(rows: { x: string | number; y: number; series?: string | null }[]) {
  const numeric = rows.every((r) => typeof r.x === "number");
  const timed = !numeric && rows.every((r) => !Number.isNaN(when(r.x)));
  const categories = [...new Set(rows.map((r) => String(r.x)))];
  const xOf = (x: string | number) => (numeric ? (x as number) : timed ? when(x) : categories.indexOf(String(x)));
  const series = new Map<string, Point[]>();
  for (const r of rows) series.set(r.series ?? "", [...(series.get(r.series ?? "") ?? []), { x: xOf(r.x), y: r.y }]);
  const xs = [...new Set(rows.map((r) => xOf(r.x)))].sort((a, b) => a - b);
  const label = (x: number, step?: number) => (timed ? clock(x, step) : numeric ? grouped.format(x) : categories[x]);
  return { series: [...series].map(([name, points]): Series => ({ name, points: points.sort((a, b) => a.x - b.x) })), xs, timed, label };
}

const PLOT = 192;
const BINS_HEIGHT = 96;

export const display: Renderers<typeof schemas> = {
  Status: ({ props }) => <StatusMark status={props.status} label={props.label} />,

  Stat: ({ props }) => {
    const value = typeof props.value === "number" ? props.value : null;
    const change = value !== null && props.compare ? value - props.compare.value : null;
    const f = props.format ?? "number";
    return (
      <div className="stat">
        <span className="label">{props.label}</span>
        <span className="stat-value">
          {formatted(props.value, f)}
          {props.unit && <small>{props.unit}</small>}
        </span>
        {props.compare && change !== null && (
          <span className="stat-compare">
            <b>
              {change > 0 ? "▲" : change < 0 ? "▼" : "="} {props.compare.value ? `${Math.abs((change / props.compare.value) * 100).toFixed(1)}%` : formatted(Math.abs(change), f)}
            </b>{" "}
            {change > 0 ? "more than" : change < 0 ? "less than" : "same as"} {props.compare.label} ({formatted(props.compare.value, f)})
          </span>
        )}
      </div>
    );
  },

  Meter: ({ props }) => {
    const share = (n: number) => `${Math.min(100, Math.max(0, (n / (props.total || 1)) * 100))}%`;
    const f = props.format ?? "number";
    return (
      <div className="meter" role="meter" aria-label={props.label} aria-valuenow={props.value} aria-valuemin={0} aria-valuemax={props.total}>
        <span className="label">{props.label}</span>
        <span className="meter-reading">
          <b>{formatted(props.value, f)}</b> / {formatted(props.total, f)}
          {props.pending ? <span className="meter-pending"> · {formatted(props.pending, f)} pending</span> : null}
        </span>
        <span className="meter-bar">
          <i className="meter-done" style={{ width: share(props.value) }} />
          {props.pending ? <i className="meter-wait" style={{ width: share(props.pending) }} /> : null}
        </span>
      </div>
    );
  },

  Sparkline: ({ props }) => {
    const values = props.items.map((i) => i.value);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    const last = values.at(-1);
    return (
      <div className="spark">
        <span className="label">{props.label}</span>
        <svg viewBox="-2 -2 100 28" width="100" height="28" aria-hidden="true">
          {values.length > 0 && <Line values={values} width={96} height={24} low={low} high={high} />}
          {last !== undefined && <circle cx={values.length < 2 ? 48 : 96} cy={24 - ((last - low) / (high - low || 1)) * 24} r="2" />}
        </svg>
        <span className="spark-value">{formatted(last, props.format ?? "number")}</span>
      </div>
    );
  },

  BarChart: ({ props }) => {
    const agentOf = useAgents();
    const top = Math.max(0, ...props.items.map((i) => i.value));
    return (
      <figure className="bars">
        <Title text={props.title} />
        {props.items.map((item, i) => (
          <div key={i} className="bar-row" style={agentOf(item.label)?.style} data-agent={agentOf(item.label) ? "" : undefined}>
            <span className="bar-label" title={item.label}>
              {agentOf(item.label)?.mark}
              {item.label}
            </span>
            <span className="bar-track">
              <i style={{ width: `${top ? (Math.max(0, item.value) / top) * 100 : 0}%` }} />
            </span>
            <span className="bar-value">{formatted(item.value, props.format ?? "number")}</span>
          </div>
        ))}
        {props.items.length === 0 && <p className="empty">Nothing to chart.</p>}
      </figure>
    );
  },

  LineChart: ({ props }) => {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [focus, setFocus] = useState<string | null>(null);
    const agentOf = useAgents();
    const { series, xs, timed, label } = lineData(props.rows);
    const reading = useReading(xs.length);
    const f = props.format ?? "number";
    const ys = props.rows.map((r) => r.y);
    const yTicks = niceTicks(Math.min(0, ...ys), Math.max(0, ...ys), 4);
    const named = series.length > 1;
    const pad = { left: 8 + Math.max(...yTicks.map((t) => formatted(t, f).length)) * 7, right: named ? 72 : 12, top: 8, bottom: 24 };
    const plotWidth = Math.max(0, width - pad.left - pad.right);
    const [x0, x1] = [xs[0] ?? 0, xs.at(-1) ?? 1];
    const time = timed ? timeTicks(x0, x1, plotWidth / 96) : null;
    const xTicks = time ? time.ticks.filter((t) => t >= x0 && t <= x1) : niceTicks(x0, x1, Math.max(1, plotWidth / 96)).filter((t) => t >= x0 && t <= x1 && (timed || label(t) !== undefined));
    const sx = (x: number) => pad.left + (x1 === x0 ? plotWidth / 2 : ((x - x0) / (x1 - x0)) * plotWidth);
    const sy = (y: number) => pad.top + PLOT - ((y - yTicks[0]) / (yTicks.at(-1)! - yTicks[0] || 1)) * PLOT;
    const at = reading.at === null ? null : xs[reading.at];
    const nearest = (px: number) => xs.reduce((best, x, i) => (Math.abs(sx(x) - px) < Math.abs(sx(xs[best]) - px) ? i : best), 0);
    return (
      <figure className="chart">
        <Title text={props.title}>
          <span className="chart-reading" aria-live="polite">
            {at === null
              ? named
                ? null
                : `latest ${formatted(series[0]?.points.at(-1)?.y, f)}`
              : [label(at), ...series.map((s) => `${s.name ? `${s.name} ` : ""}${formatted(s.points.find((p) => p.x === at)?.y, f)}`)].join(" · ")}
          </span>
        </Title>
        <div ref={ref} className="chart-plot" data-focus={focus ?? undefined}>
          {width > 0 && xs.length > 0 && (
            <svg
              width={width}
              height={pad.top + PLOT + pad.bottom}
              role="img"
              aria-label={`${props.title ?? "line chart"}; arrow keys read each point`}
              {...reading.focus}
              onPointerMove={(e) => reading.setAt(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
              onPointerLeave={() => reading.setAt(null)}
            >
              {yTicks.map((t) => (
                <g key={t} className="grid">
                  <line x1={pad.left} x2={pad.left + plotWidth} y1={sy(t)} y2={sy(t)} />
                  <text x={pad.left - 8} y={sy(t)} dy="0.32em" textAnchor="end">
                    {formatted(t, f)}
                  </text>
                </g>
              ))}
              {xTicks.map((t) => (
                <text key={t} className="axis" x={sx(t)} y={pad.top + PLOT + 16} textAnchor="middle">
                  {label(t, time?.step)}
                </text>
              ))}
              {at !== null && <line className="crosshair" x1={sx(at)} x2={sx(at)} y1={pad.top} y2={pad.top + PLOT} />}
              {series.map((s, i) => {
                const end = s.points.at(-1)!;
                const point = at === null ? undefined : s.points.find((p) => p.x === at);
                return (
                  <g key={s.name} className={`series${i === 0 ? " first" : ""}`} data-active={focus === s.name || undefined} style={agentOf(s.name)?.style} data-agent={agentOf(s.name) ? "" : undefined}>
                    <polyline points={s.points.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ")} />
                    {s.points.length === 1 && <circle cx={sx(end.x)} cy={sy(end.y)} r="2.5" />}
                    {point && <circle className="reading-dot" cx={sx(point.x)} cy={sy(point.y)} r="3.5" />}
                    {named && (
                      <text className="end-label" x={sx(end.x) + 8} y={sy(end.y)} dy="0.32em">
                        {s.name}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          )}
        </div>
        {named && (
          <ul className="legend">
            {series.map((s, i) => (
              <li key={s.name} className={i === 0 ? "first" : undefined} style={agentOf(s.name)?.style} data-agent={agentOf(s.name) ? "" : undefined} onPointerEnter={() => setFocus(s.name)} onPointerLeave={() => setFocus(null)}>
                <i aria-hidden="true" />
                {agentOf(s.name)?.mark}
                {s.name}
              </li>
            ))}
          </ul>
        )}
      </figure>
    );
  },

  Histogram: ({ props }) => {
    const values = props.items.map((i) => i.value);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    const count = Math.max(1, Math.ceil(Math.sqrt(values.length)));
    const size = (high - low) / count || 1;
    const bins = Array.from({ length: count }, (_, i) => ({ from: low + i * size, to: low + (i + 1) * size, n: 0 }));
    for (const v of values) bins[Math.min(count - 1, Math.floor((v - low) / size))].n++;
    const most = Math.max(1, ...bins.map((b) => b.n));
    const reading = useReading(bins.length);
    const f = props.format ?? "number";
    const shown = reading.at === null ? null : bins[reading.at];
    return (
      <figure className="hist">
        <Title text={props.title}>
          <span className="chart-reading" aria-live="polite">
            {shown ? `${formatted(shown.from, f)} – ${formatted(shown.to, f)} · ${shown.n}` : `${values.length} values`}
          </span>
        </Title>
        <div className="hist-bins" role="img" aria-label={`${props.title ?? "histogram"}; arrow keys read each bin`} {...reading.focus} onPointerLeave={() => reading.setAt(null)}>
          {values.length > 0 &&
            bins.map((b, i) => (
              <span key={i} data-active={reading.at === i || undefined} onPointerEnter={() => reading.setAt(i)}>
                <i style={{ height: `${(b.n / most) * BINS_HEIGHT}px` }} />
              </span>
            ))}
        </div>
        {values.length > 0 && (
          <p className="hist-axis">
            <span>{formatted(low, f)}</span>
            <span>{formatted(high, f)}</span>
          </p>
        )}
      </figure>
    );
  },

  List: (view) => {
    const agentOf = useAgents();
    const { items } = view.props;
    const selection = useSelection(view, items);
    return (
      <ul className="view-list" role="listbox" aria-label="items">
        {items.map((item, i) => (
          <li key={i} role="option" tabIndex={0} aria-selected={selection.is(item)} onClick={() => selection.select(item)} onKeyDown={rowKeys((now) => selection.select(item, now))}>
            <span className="item-main">
              <span className="item-title" style={agentOf(item.title)?.style}>
                {agentOf(item.title)?.mark}
                {item.title}
              </span>
              {item.text && <span className="item-text">{item.text}</span>}
              {item.facts && <span className="item-facts">{item.facts}</span>}
            </span>
            {item.status && <StatusMark status={item.status} />}
            {item.ref && <RefButton value={item.ref} />}
          </li>
        ))}
        {items.length === 0 && <li className="empty">{view.props.empty ?? "Nothing here."}</li>}
      </ul>
    );
  },

  Tree: (view) => {
    type Item = (typeof view.props.items)[number];
    type Node = { name: string; path: string; item?: Item; children: Map<string, Node> };
    const root: Node = { name: "", path: "", children: new Map() };
    for (const item of view.props.items) {
      let node = root;
      for (const part of item.path.split("/").filter(Boolean)) {
        const path = node.path ? `${node.path}/${part}` : part;
        if (!node.children.has(part)) node.children.set(part, { name: part, path, children: new Map() });
        node = node.children.get(part)!;
      }
      node.item = item;
    }
    const compact = (node: Node): Node => {
      const only = node.children.size === 1 ? [...node.children.values()][0] : undefined;
      if (node !== root && !node.item && only && only.children.size) return compact({ ...only, name: `${node.name}/${only.name}` });
      return { ...node, children: new Map([...node.children].map(([key, child]) => [key, compact(child)])) };
    };
    const tree = compact(root);
    const [open, setOpen] = useState(() => new Set([...tree.children.values()].map((n) => n.path)));
    const selection = useSelection(view, view.props.items);
    const toggle = (path: string, to = !open.has(path)) => setOpen((now) => (to ? new Set(now).add(path) : new Set([...now].filter((p) => p !== path))));
    const leaves = (node: Node): Item[] => (node.children.size ? [...node.children.values()].flatMap(leaves) : node.item ? [node.item] : []);
    const rows: { node: Node; depth: number }[] = [];
    const walk = (node: Node, depth: number) => {
      for (const child of node.children.values()) {
        rows.push({ node: child, depth });
        if (child.children.size && open.has(child.path)) walk(child, depth + 1);
      }
    };
    walk(tree, 0);
    const f = view.props.format ?? "number";
    return (
      <ul className="view-tree" role="tree" aria-label="tree">
        {rows.map(({ node, depth }) => {
          const folder = node.children.size > 0;
          const under = folder ? leaves(node) : [];
          const sum = under.some((l) => typeof l.value === "number") ? under.reduce((s, l) => s + (l.value ?? 0), 0) : null;
          const target = node.item ?? { path: node.path };
          const press = (now?: boolean) => {
            if (folder && !now) toggle(node.path);
            selection.select(target, now);
          };
          return (
            <li
              key={node.path}
              role="treeitem"
              tabIndex={0}
              aria-level={depth + 1}
              aria-expanded={folder ? open.has(node.path) : undefined}
              aria-selected={selection.is(target)}
              style={{ "--depth": depth } as CSSProperties}
              onClick={() => press()}
              onKeyDown={(e) => {
                if (folder && (e.key === "ArrowRight" || e.key === "ArrowLeft")) toggle(node.path, e.key === "ArrowRight");
                rowKeys(press)(e);
              }}
            >
              <span className="tree-name">{node.name}</span>
              {folder && <span className="tree-count">{under.length}</span>}
              {node.item?.status && <StatusMark status={node.item.status} />}
              <span className="tree-value">{folder ? (sum === null ? "" : formatted(sum, f)) : formatted(node.item?.value, f)}</span>
              {node.item?.ref && <RefButton value={node.item.ref} />}
            </li>
          );
        })}
      </ul>
    );
  },

  Board: (view) => {
    const { items } = view.props;
    const selection = useSelection(view, items);
    const columns = [...new Set([...(view.props.columns ?? []), ...items.map((i) => i.status)])];
    return (
      <div className="board">
        {columns.map((column) => {
          const cards = items.filter((i) => i.status === column);
          return (
            <section key={column} className="board-column" aria-label={column}>
              <h4>
                <StatusMark status={column} />
                <span className="board-count">{cards.length}</span>
              </h4>
              <div className="board-cards" role="listbox" aria-label={column}>
                {cards.map((card, i) => (
                  <div key={i} className="card" role="option" tabIndex={0} aria-selected={selection.is(card)} onClick={() => selection.select(card)} onKeyDown={rowKeys((now) => selection.select(card, now))}>
                    <span className="card-title">{card.title}</span>
                    {(card.facts || card.ref) && (
                      <span className="card-foot">
                        {card.facts && <span className="item-facts">{card.facts}</span>}
                        {card.ref && <RefButton value={card.ref} />}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    );
  },

  Timeline: ({ props }) => {
    const [ref, width] = useWidth<HTMLDivElement>();
    const [shown, setShown] = useState<number | null>(null);
    const [now] = useState(Date.now);
    const spans = props.items.map((item) => ({ ...item, from: when(item.start), to: item.end == null ? Math.max(now, when(item.start)) : when(item.end) }));
    const agentOf = useAgents();
    const lanes = [...new Set(spans.map((s) => s.lane))];
    const { step, ticks } = timeTicks(Math.min(...spans.map((s) => s.from)), Math.max(...spans.map((s) => s.to)), width / 112);
    const [t0, t1] = [ticks[0], ticks.at(-1)!];
    const x = (t: number) => `${((t - t0) / (t1 - t0)) * 100}%`;
    const reading = shown === null ? null : spans[shown];
    return (
      <figure className="timeline">
        <Title>
          <span className="chart-reading" aria-live="polite">
            {reading
              ? [reading.lane, reading.label, `${clock(reading.from)} → ${reading.end == null ? "now" : clock(reading.to)}`, duration((reading.to - reading.from) / 1000), reading.status].filter(Boolean).join(" · ")
              : `${spans.length} spans · ${lanes.length} lanes`}
          </span>
        </Title>
        <div className="timeline-grid">
          <span className="timeline-rules" aria-hidden="true">
            {width > 0 && ticks.slice(1, -1).map((t) => <i key={t} style={{ left: x(t) }} />)}
          </span>
          {lanes.map((lane) => (
            <div key={lane} className="lane" style={agentOf(lane)?.style} data-agent={agentOf(lane) ? "" : undefined}>
              <span className="lane-name" title={lane}>
                {agentOf(lane)?.mark}
                {lane}
              </span>
              <span className="lane-track">
                {spans.map((s, i) =>
                  s.lane !== lane ? null : (
                    <SpanMark key={i} span={s} left={x(s.from)} width={`calc(${x(s.to)} - ${x(s.from)})`} running={s.end == null} onShow={(on) => setShown(on ? i : null)} />
                  ),
                )}
              </span>
            </div>
          ))}
          <div className="lane axis-row">
            <span />
            <span ref={ref} className="lane-track">
              {width > 0 &&
                ticks.map((t) => (
                  <span key={t} className="tick" style={{ left: x(t) }}>
                    {clock(t, step)}
                  </span>
                ))}
            </span>
          </div>
        </div>
      </figure>
    );
  },

  Steps: ({ props }) => (
    <ol className="steps">
      {props.items.map((step, i) => (
        <li key={i} data-tone={tone(step.status)}>
          <span className="step-n">{String(i + 1).padStart(2, "0")}</span>
          <span className="item-main">
            <span className="item-title">{step.title}</span>
            {step.text && <span className="item-text">{step.text}</span>}
            {step.facts && <span className="item-facts">{step.facts}</span>}
          </span>
          <StatusMark status={step.status} />
          {step.ref && <RefButton value={step.ref} />}
        </li>
      ))}
    </ol>
  ),
};

function SpanMark({ span, left, width, running, onShow }: { span: { label?: string; status?: string | null; ref?: string | null }; left: string; width: string; running: boolean; onShow: (on: boolean) => void }) {
  const { open } = useView();
  const state = tone(span.status ?? "");
  const look = { className: "span", "data-tone": running && state !== "pending" && state !== "waiting" ? "running" : state, style: { left, width }, onPointerEnter: () => onShow(true), onPointerLeave: () => onShow(false) };
  if (!span.ref) return <i {...look} />;
  return <button type="button" {...look} aria-label={span.label ?? span.ref} onFocus={() => onShow(true)} onBlur={() => onShow(false)} onClick={() => open(span.ref!)} />;
}
