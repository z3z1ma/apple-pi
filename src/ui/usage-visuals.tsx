import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { UsageGroup, UsageHistory, UsageMeasure } from "../core/usage-history.ts";
import type { HostState } from "./api.ts";
import { dollars } from "./facts.ts";
import { agentStyle, Mark, tint } from "./marks.tsx";
import "./usage-visuals.css";

export type UsageMetric = "cost" | "responses" | "tokens";
type Reading = { value: number; missing: number };
type DayPoint = Reading & { start: string; end: string; events: number };

const number = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 12,
  minimumFractionDigits: 2,
});
const metrics: Record<UsageMetric, string> = { cost: "Known USD", responses: "Responses", tokens: "Recorded tokens" };
const groups: Record<UsageGroup, string> = { agent: "agent", task: "task", model: "model", day: "UTC day" };
const totalTokens = (row: UsageMeasure) => row.input + row.output + row.cacheRead + row.cacheWrite;
function full(metric: UsageMetric, value: number) {
  if (metric !== "cost") return number.format(value);
  return value > 0 && value < 1e-12 ? `$${value.toExponential(3)}` : usd.format(value);
}
const short = (metric: UsageMetric, value: number) => {
  if (value >= 1000) return `${metric === "cost" ? "$" : ""}${compact.format(value)}`;
  if (metric !== "cost") return compact.format(value);
  return value > 0 && value < 0.0001 ? full(metric, value) : dollars(value);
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
        <dt className="label">Known USD</dt>
        <dd>
          <span className="usage-kpi-value" title={full("cost", total.cost)}>
            {short("cost", total.cost)}
          </span>
          <small>{total.unknownCost ? missingLabel("cost", total.unknownCost) : "All recorded costs"}</small>
        </dd>
      </div>
      <div>
        <dt className="label">Responses</dt>
        <dd>
          <span className="usage-kpi-value">{number.format(total.responses)}</span>
          <small>
            {number.format(total.dispatches)} dispatches · {number.format(total.errors)} errors
          </small>
        </dd>
      </div>
      <div>
        <dt className="label">Recorded tokens</dt>
        <dd>
          <span className="usage-kpi-value" title={full("tokens", totalTokens(total))}>
            {compact.format(totalTokens(total))}
          </span>
          <small>{total.unknownTokens ? missingLabel("tokens", total.unknownTokens) : "Input, cache and output"}</small>
        </dd>
      </div>
      <div>
        <dt className="label">Cache read share</dt>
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
// All values and missing-record counts still aggregate from the very same sampled events as the table.
function series(data: UsageHistory, metric: UsageMetric) {
  const first = data.daily[0];
  if (!first) return { points: [], step: 1 };
  const start = dayIndex(data.since ?? first.key);
  const end = dayIndex(data.asOf);
  const step = Math.ceil((end - start + 1) / 31);
  const points: DayPoint[] = Array.from({ length: Math.ceil((end - start + 1) / step) }, (_, i) => ({
    start: dayKey(start + i * step),
    end: dayKey(Math.min(end, start + (i + 1) * step - 1)),
    value: 0,
    missing: 0,
    events: 0,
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
  if (!point.events) return "No events in sample";
  const unit =
    metric === "cost"
      ? "known USD"
      : metric === "responses" && point.value === 1
        ? "response"
        : metrics[metric].toLowerCase();
  return `${full(metric, point.value)} ${unit}${point.missing ? ` · ${missingLabel(metric, point.missing)}` : ""}`;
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

function TimeChart({ data, metric }: { data: UsageHistory; metric: UsageMetric }) {
  const { points, step } = series(data, metric);
  const [focused, setFocused] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const index = Math.min(focused ?? points.length - 1, points.length - 1);
  const active = points[hovered ?? index];
  const top = ceiling(Math.max(0, ...points.map((point) => point.value)));
  function move(event: KeyboardEvent<HTMLButtonElement>, from: number) {
    const next = dayNavigation(event, from, points.length);
    if (next === from) return;
    event.preventDefault();
    buttons.current[next]?.focus();
  }
  return (
    <section className="usage-chart" aria-label="Usage over time">
      <header className="usage-chart-header">
        <h3>Over time</h3>
        <span className="usage-chart-note">
          {step === 1 ? "By UTC day" : `${step}-day UTC bins (last may be shorter)`}
        </span>
      </header>
      {points.length === 0 ? (
        <p className="usage-chart-note">No events recorded.</p>
      ) : (
        <>
          <div className="usage-time-chart">
            <div className="usage-time-axis" aria-hidden="true">
              <span>{short(metric, top)}</span>
              <span>{short(metric, top / 2)}</span>
              <span>{short(metric, 0)}</span>
            </div>
            <div
              className="usage-time-columns"
              role="group"
              aria-label={`${metrics[metric]} over time`}
              onMouseLeave={() => setHovered(null)}
            >
              {points.map((point, i) => (
                <button
                  key={point.start}
                  ref={(el) => {
                    buttons.current[i] = el;
                  }}
                  type="button"
                  className="usage-time-column"
                  aria-label={`${interval(point)} UTC: ${describePoint(point, metric)}`}
                  title={`${interval(point)} · ${describePoint(point, metric)}`}
                  data-active={point === active}
                  data-incomplete={point.missing > 0}
                  tabIndex={index === i ? 0 : -1}
                  onFocus={() => {
                    setFocused(i);
                    setHovered(null);
                  }}
                  onMouseEnter={() => setHovered(i)}
                  onClick={() => setFocused(i)}
                  onKeyDown={(event) => move(event, i)}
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
            <p className="usage-time-reading">
              <strong>{interval(active)} UTC</strong>
              <span>{describePoint(active, metric)}</span>
            </p>
          )}
          {points.some((point) => point.missing > 0) && (
            <p className="usage-incomplete-key">Hatched bases indicate incomplete records.</p>
          )}
        </>
      )}
    </section>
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
  const share = total.value > 0 ? Math.min(1, Math.max(0, item.value / total.value)) : 0;
  const percent = total.value > 0 ? `${(share * 100).toFixed(1)}%` : "—";
  return (
    <li className="usage-rank-row" data-other={other} style={style}>
      <div className="usage-rank-label">
        <span>{label}</span>
        <strong>{full(metric, item.value)}</strong>
      </div>
      <div className="usage-rank-meter">
        <span className="usage-rank-track" aria-hidden="true">
          <i style={{ width: `${share * 100}%` }} />
        </span>
        <span>{percent}</span>
      </div>
      {item.missing > 0 && <small>{missingLabel(metric, item.missing)}</small>}
    </li>
  );
}

function Ranking({ data, metric, state }: { data: UsageHistory; metric: UsageMetric; state: HostState }) {
  const { total, top, remaining, rest } = distribution(data, metric);
  return (
    <section className="usage-chart" aria-label={`Usage by ${groups[data.group]}`}>
      <header className="usage-chart-header">
        <h3>By {groups[data.group]}</h3>
        <span className="usage-chart-note">Share of {metrics[metric].toLowerCase()}</span>
      </header>
      {top.length === 0 ? (
        <p className="usage-chart-note">No groups recorded.</p>
      ) : (
        <ul className="usage-ranking">
          {top.map((row, i) => (
            <RankBar
              key={row.key}
              label={
                data.group === "agent" ? (
                  <>
                    <Mark state={state} name={row.label} id={row.key} size="xs" />
                    <span>{row.label}</span>
                  </>
                ) : (
                  row.label
                )
              }
              item={row}
              total={total}
              metric={metric}
              style={
                data.group === "agent" ? agentStyle(state, row.label, row.key) : ({ "--a": tint(i) } as CSSProperties)
              }
            />
          ))}
          {remaining > 0 && (
            <RankBar
              label={`Other ${number.format(remaining)} ${remaining === 1 ? "group" : "groups"}`}
              item={rest}
              total={total}
              metric={metric}
              other
            />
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
}: {
  data: UsageHistory;
  state: HostState;
  metric: UsageMetric;
  setMetric: (metric: UsageMetric) => void;
}) {
  return (
    <section className="usage-visuals" aria-label="Usage overview">
      <Kpis total={data.total} />
      <div className="usage-chart-controls">
        <h3>Recorded activity</h3>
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
              <h3>Over time</h3>
            </header>
            <p className="usage-chart-note">Daily trends require the updated host. Restart the host to load them.</p>
          </section>
        )}
        <Ranking data={data} metric={metric} state={state} />
      </div>
    </section>
  );
}
