import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import type { UsageGroup, UsageHistory, UsageMeasure } from "../core/usage-history.ts";
import type { HostState } from "./api.ts";
import { dollars } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import "./usage-visuals.css";

export type UsageMetric = "cost" | "responses" | "tokens";
type Reading = { value: number; missing: number };
type DayPoint = Reading & { start: string; end: string; events: number; omitted: boolean; partial: boolean };

const number = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
  minimumFractionDigits: 2,
});
const metrics: Record<UsageMetric, string> = { cost: "Known USD", responses: "Responses", tokens: "Recorded tokens" };
const groups: Record<UsageGroup, string> = { agent: "agent", task: "task", model: "model", day: "UTC day" };
export const totalTokens = (row: UsageMeasure) => row.input + row.output + row.cacheRead + row.cacheWrite;
export function full(metric: UsageMetric, value: number) {
  if (metric !== "cost") return number.format(value);
  return value > 0 && value < 1e-6 ? `$${value.toExponential(3)}` : usd.format(value);
}
export const cost = (n: number) => (n > 0 && n < 0.0001 ? full("cost", n) : dollars(n));
const short = (metric: UsageMetric, value: number) => {
  if (value >= 1000) return `${metric === "cost" ? "$" : ""}${compact.format(value)}`;
  if (metric !== "cost") return compact.format(value);
  return cost(value);
};

function reading(metric: UsageMetric, row: UsageMeasure): Reading {
  switch (metric) {
    case "cost":
      return { value: row.cost, missing: row.unknownCost };
    case "responses":
      return { value: row.responses, missing: 0 };
    case "tokens":
      return { value: totalTokens(row), missing: row.unknownTokens };
  }
}

function missingLabel(metric: UsageMetric, count: number) {
  return `${number.format(count)} ${count === 1 ? "response" : "responses"} with ${metric === "cost" ? "unknown cost" : "incomplete token counts"}`;
}

function Kpis({ total }: { total: UsageMeasure }) {
  const inputTokens = total.input + total.cacheRead + total.cacheWrite;
  const share = inputTokens > 0 && total.unknownTokens === 0 ? total.cacheRead / inputTokens : null;
  return (
    <dl className="usage-kpis">
      <div>
        <dt>Known USD</dt>
        <dd>
          <span className="usage-kpi-value" title={full("cost", total.cost)}>
            {short("cost", total.cost)}
          </span>
          <small>{total.unknownCost ? missingLabel("cost", total.unknownCost) : "Recorded response costs"}</small>
        </dd>
      </div>
      <div>
        <dt>Responses</dt>
        <dd>
          <span className="usage-kpi-value">{number.format(total.responses)}</span>
          <small>
            {number.format(total.dispatches)} dispatches · {number.format(total.errors)} errors
          </small>
        </dd>
      </div>
      <div>
        <dt>Recorded tokens</dt>
        <dd>
          <span className="usage-kpi-value" title={full("tokens", totalTokens(total))}>
            {compact.format(totalTokens(total))}
          </span>
          <small>{total.unknownTokens ? missingLabel("tokens", total.unknownTokens) : "Input, cache and output"}</small>
        </dd>
      </div>
      <div>
        <dt>Cache read share</dt>
        <dd>
          <span className="usage-kpi-value">{share === null ? "—" : `${(share * 100).toFixed(1)}%`}</span>
          <span className="usage-cache-meter" data-incomplete={share === null} aria-hidden="true">
            <span style={{ width: `${(share ?? 0) * 100}%` }} />
          </span>
          <small>{total.unknownTokens ? "Incomplete token records" : "Share of recorded input"}</small>
        </dd>
      </div>
    </dl>
  );
}

const DAY = 86_400_000;
const dayIndex = (key: string) => Math.floor(Date.parse(key) / DAY);
const dayKey = (index: number) => new Date(index * DAY).toISOString().slice(0, 10);

// Bound the number of displayed columns, but preserve the calendar axis including empty intervals.
// All values and missing-record counts still aggregate from the very same recorded events as the table.
function series(data: UsageHistory, metric: UsageMetric) {
  const first = data.daily[0];
  if (!first) return { points: [], step: 1 };
  const start = dayIndex(data.since ?? first.key);
  const end = dayIndex(data.asOf);
  const step = Math.ceil((end - start + 1) / 31);
  const cutoff = data.responseLimited ? data.daily.find((day) => day.responses > 0)?.key : undefined;
  const points: DayPoint[] = Array.from({ length: Math.ceil((end - start + 1) / step) }, (_, i) => ({
    start: dayKey(start + i * step),
    end: dayKey(Math.min(end, start + (i + 1) * step - 1)),
    value: 0,
    missing: 0,
    events: 0,
    omitted: Boolean(cutoff && dayKey(start + (i + 1) * step - 1) < cutoff),
    partial: Boolean(cutoff && dayKey(start + i * step) <= cutoff),
  }));
  for (const row of data.daily) {
    const point = points[Math.floor((dayIndex(row.key) - start) / step)];
    if (!point) continue;
    const item = reading(metric, row);
    point.value += item.value;
    point.missing += item.missing;
    point.events += row.responses + row.dispatches;
  }
  return { points, step };
}

const interval = (point: DayPoint) => (point.start === point.end ? point.start : `${point.start} – ${point.end}`);
function describePoint(point: DayPoint, metric: UsageMetric) {
  if (point.omitted) return "Outside response sample";
  if (!point.events) return "No recorded events";
  const unit =
    metric === "cost"
      ? "known USD"
      : metric === "responses" && point.value === 1
        ? "response"
        : metrics[metric].toLowerCase();
  return `${metric === "cost" ? cost(point.value) : full(metric, point.value)} ${unit}${point.partial ? " · partial sample" : ""}${point.missing ? ` · ${missingLabel(metric, point.missing)}` : ""}`;
}

function ceiling(value: number) {
  if (value <= 0) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 5, 10].find((factor) => factor * magnitude >= value) ?? 10) * magnitude;
}

function dayNavigation(event: KeyboardEvent, index: number, count: number) {
  switch (event.key) {
    case "ArrowLeft":
      return Math.max(0, index - 1);
    case "ArrowRight":
      return Math.min(count - 1, index + 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return index;
  }
}

// A brush compares UTC intervals within the trend, never a filter on the other
// panels: the host returns daily and group totals, not a day-by-group cube.
function spanReading(points: DayPoint[], first: number, last: number): DayPoint | undefined {
  const start = points[first];
  const end = points[last];
  if (!start || !end || first === last) return start;
  const span = { ...start, end: end.end };
  for (const point of points.slice(first + 1, last + 1)) {
    span.value += point.value;
    span.omitted &&= point.omitted;
    span.events += point.events;
    span.missing += point.missing;
  }
  return span;
}

function useDayBrush(count: number) {
  const [focused, setFocused] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const dragging = useRef<{ id: number; start: number } | null>(null);
  const index = Math.min(focused ?? count - 1, count - 1);
  const cursor = anchor === null ? (hovered ?? index) : index;
  const first = Math.min(anchor ?? cursor, cursor);
  const last = Math.max(anchor ?? cursor, cursor);
  function move(event: KeyboardEvent<HTMLButtonElement>, from: number) {
    const next = dayNavigation(event, from, count);
    if (next === from) return;
    event.preventDefault();
    const start = anchor ?? from;
    setAnchor(event.shiftKey && start !== next ? start : null);
    buttons.current[next]?.focus();
  }
  function start(event: PointerEvent<HTMLButtonElement>, i: number) {
    if (event.button !== 0 || !event.isPrimary) return;
    dragging.current = { id: event.pointerId, start: i };
    event.currentTarget.setPointerCapture(event.pointerId);
    setAnchor(null);
    setHovered(null);
    setFocused(i);
  }
  function drag(event: PointerEvent<HTMLButtonElement>) {
    const grip = dragging.current;
    if (grip?.id !== event.pointerId) return;
    const box = event.currentTarget.parentElement!.getBoundingClientRect();
    const hit = Math.floor((count * (event.clientX - box.left)) / box.width);
    const next = Math.min(count - 1, Math.max(0, hit));
    setAnchor(next === grip.start ? null : grip.start);
    setFocused(next);
  }
  function clear() {
    setAnchor(null);
    buttons.current[index]?.focus({ preventScroll: true });
  }
  function bindings(i: number) {
    return {
      ref: (el: HTMLButtonElement | null) => {
        buttons.current[i] = el;
      },
      tabIndex: index === i ? 0 : -1,
      onFocus: () => {
        setFocused(i);
        setHovered(null);
      },
      onMouseEnter: () => {
        if (!dragging.current) setHovered(i);
      },
      onMouseLeave: () => setHovered(null),
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => start(event, i),
      onPointerMove: drag,
      onPointerCancel: () => {
        setAnchor(null);
      },
      onLostPointerCapture: () => {
        dragging.current = null;
      },
      onPointerUp: () => buttons.current[index]?.focus({ preventScroll: true }),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => move(event, i),
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        if (!event.detail) clear();
      },
    };
  }
  return { first, last, bindings, clear };
}

function TimeChart({ data, metric }: { data: UsageHistory; metric: UsageMetric }) {
  const { points, step } = series(data, metric);
  return (
    <section className="usage-chart" aria-label="Usage over time">
      <header className="usage-chart-header">
        <h3>{metrics[metric]} over time</h3>
        <span className="usage-chart-note">
          {step === 1 ? "By UTC day" : `${step}-day UTC bins (last may be shorter)`}
        </span>
      </header>
      {points.length === 0 ? (
        <p className="usage-chart-note">No events recorded.</p>
      ) : (
        <TimeColumns key={`${points[0]!.start}:${points.at(-1)!.end}`} points={points} metric={metric} />
      )}
    </section>
  );
}

function TimeColumns({ points, metric }: { points: DayPoint[]; metric: UsageMetric }) {
  const { first, last, bindings, clear } = useDayBrush(points.length);
  const active = spanReading(points, first, last);
  const top = ceiling(Math.max(0, ...points.map((point) => point.value)));
  return (
    <>
      <div className="usage-time-chart">
        <div className="usage-time-axis" aria-hidden="true">
          <span>{short(metric, top)}</span>
          <span>{short(metric, top / 2)}</span>
          <span>{short(metric, 0)}</span>
        </div>
        <div className="usage-time-columns" role="group" aria-label={`${metrics[metric]} over time`}>
          {points.map((point, i) => (
            <button
              key={point.start}
              {...bindings(i)}
              type="button"
              className="usage-time-column"
              aria-label={`${interval(point)} UTC: ${describePoint(point, metric)}`}
              title={`${interval(point)} · ${describePoint(point, metric)}`}
              data-active={i >= first && i <= last}
              data-omitted={point.omitted}
              data-incomplete={point.missing > 0}
            >
              <span className="usage-time-bar" style={{ height: `${top > 0 ? (point.value / top) * 100 : 0}%` }} />
            </button>
          ))}
        </div>
        <div className="usage-time-dates" aria-hidden="true">
          <span>{points[0]?.start}</span>
          <span>{points.length > 1 ? points.at(-1)?.end : ""}</span>
        </div>
      </div>
      {active && (
        <p className="usage-time-reading" aria-live={first !== last ? "polite" : "off"}>
          <strong>{interval(active)} UTC</strong>
          <span>{describePoint(active, metric)}</span>
          {first !== last && (
            <button className="link" type="button" onClick={clear}>
              Clear range
            </button>
          )}
        </p>
      )}
      {points.length > 1 && (
        <p className="usage-chart-note usage-brush-help">
          Drag or hold Shift + ←/→ to total a range in this chart only.
        </p>
      )}
      {points.some((point) => point.omitted) && (
        <p className="usage-chart-note">Striped days fall outside the response sample.</p>
      )}
      {points.some((point) => point.missing > 0) && (
        <p className="usage-incomplete-key">Hatched bases indicate incomplete records.</p>
      )}
    </>
  );
}

const TOP_GROUPS = 6;
function distribution(data: UsageHistory, metric: UsageMetric) {
  const total = reading(metric, data.total);
  const rows = data.rows.map((row) => ({ key: row.key, label: row.label, ...reading(metric, row) }));
  rows.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  const top = rows.slice(0, TOP_GROUPS);
  const remaining = rows.length + data.omittedGroups - top.length;
  const rest = {
    value: Math.max(0, total.value - top.reduce((sum, row) => sum + row.value, 0)),
    missing: Math.max(0, total.missing - top.reduce((sum, row) => sum + row.missing, 0)),
  };
  return { total, top, remaining, rest };
}

export function share(value: number, total: number) {
  if (!total) return "—";
  const percent = (100 * value) / total;
  return percent > 0 && percent < 0.1 ? "<0.1%" : `${percent.toFixed(1)}%`;
}

function RankBar({
  label,
  item,
  total,
  metric,
  other = false,
  style,
}: {
  label: ReactNode;
  item: Reading;
  total: Reading;
  metric: UsageMetric;
  other?: boolean;
  style?: CSSProperties;
}) {
  const fraction = total.value > 0 ? Math.min(1, Math.max(0, item.value / total.value)) : 0;
  const percent = share(item.value, total.value);
  return (
    <li className="usage-rank-row" data-other={other} style={style}>
      <span className="usage-rank-label">{label}</span>
      <span className="usage-rank-track" aria-hidden="true">
        <i style={{ width: `${fraction * 100}%` }} />
      </span>
      <strong title={full(metric, item.value)}>
        {metric === "cost" ? cost(item.value) : full(metric, item.value)}
      </strong>
      <span className="usage-rank-share">{percent}</span>
      {item.missing > 0 && <small>{missingLabel(metric, item.missing)}</small>}
    </li>
  );
}

export type InspectGroup = (row?: { key: string; label: string }) => void;
function Ranking({
  data,
  metric,
  state,
  onInspect,
}: {
  data: UsageHistory;
  metric: UsageMetric;
  state: HostState | undefined;
  onInspect: InspectGroup;
}) {
  const { total, top, remaining, rest } = distribution(data, metric);
  return (
    <section className="usage-chart" aria-label={`Usage by ${groups[data.group]}`}>
      <header className="usage-chart-header">
        <h3>By {groups[data.group]}</h3>
        <span className="usage-chart-note">
          Share of {metric === "cost" ? "known USD" : metrics[metric].toLowerCase()}
        </span>
      </header>
      {top.length === 0 ? (
        <p className="usage-chart-note">No groups recorded.</p>
      ) : (
        <ul className="usage-ranking">
          {top.map((row) => (
            <RankBar
              key={row.key}
              label={
                <button
                  type="button"
                  className="usage-rank-link"
                  title={`View breakdown for ${row.label}`}
                  aria-label={`View breakdown for ${row.label}: ${full(metric, row.value)} ${metrics[metric]}`}
                  onClick={() => onInspect(row)}
                >
                  {data.group === "agent" && <Mark state={state} name={row.label} id={row.key} size="xs" />}
                  <span>{row.label}</span>
                </button>
              }
              item={row}
              total={total}
              metric={metric}
              style={data.group === "agent" ? agentStyle(state, row.label, row.key) : {}}
            />
          ))}
          {remaining > 0 && (
            <RankBar label={`Other (${number.format(remaining)})`} item={rest} total={total} metric={metric} other />
          )}
        </ul>
      )}
      {data.omittedGroups > 0 && (
        <p className="usage-chart-note usage-rank-note">
          Ranked among returned groups; Other includes {number.format(data.omittedGroups)} not returned individually.
        </p>
      )}
    </section>
  );
}

export function UsageVisuals({
  data,
  state,
  metric,
  setMetric,
  onInspect,
}: {
  data: UsageHistory;
  state: HostState | undefined;
  metric: UsageMetric;
  setMetric: (metric: UsageMetric) => void;
  onInspect: InspectGroup;
}) {
  return (
    <section className="usage-visuals" aria-label="Usage overview">
      <Kpis total={data.total} />
      <div className="usage-chart-controls">
        <h3>Recorded activity</h3>
        <button type="button" className="link usage-find" onClick={() => onInspect()}>
          Find {groups[data.group]} ↓
        </button>
        <div role="group" aria-label="Chart metric" className="usage-metric-switch">
          {(Object.keys(metrics) as UsageMetric[]).map((key) => (
            <button
              key={key}
              className="btn small"
              type="button"
              aria-pressed={metric === key}
              onClick={() => setMetric(key)}
            >
              {metrics[key]}
            </button>
          ))}
        </div>
      </div>
      <div className="usage-charts">
        {Array.isArray(data.daily) ? (
          <TimeChart data={data} metric={metric} />
        ) : (
          <section className="usage-chart" aria-label="Usage over time">
            <header className="usage-chart-header">
              <h3>{metrics[metric]} over time</h3>
            </header>
            <p className="usage-chart-note">Daily trends require the updated host. Restart the host to load them.</p>
          </section>
        )}
        <Ranking onInspect={onInspect} data={data} metric={metric} state={state} />
      </div>
    </section>
  );
}
