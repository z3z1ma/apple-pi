import { useState } from "react";
import type { TaskSummary } from "./api.ts";
import { TaskControls } from "./task-coordination.tsx";

const numbers = new Intl.NumberFormat();
const small = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
function money(usd: number) {
  return (
    "$" +
    usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: usd > 0 && usd < 0.01 ? 4 : 2 })
  );
}
type Activity = NonNullable<TaskSummary["activity"]>;
type Scope = TaskSummary["usage"]["direct"];
function stamp(at: number, width: number) {
  return new Date(at).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: width < 60000 ? "2-digit" : undefined,
    fractionalSecondDigits: width < 1000 ? 3 : undefined,
  });
}
function Figures({
  scope,
  point,
  bins,
}: {
  scope: Scope;
  point?: Activity["bins"][number] | undefined;
  bins?: Activity["bins"];
}) {
  const value = point ?? scope;
  return (
    <dl className="pulse-figures">
      <div>
        <dt>Responses</dt>
        <dd data-width={numbers.format(scope.responses)}>
          <span>{numbers.format(value.responses)}</span>
        </dd>
        {bins && <small>Peak {numbers.format(Math.max(...bins.map((b) => b.responses)))}</small>}
      </div>
      <div>
        <dt>Recorded cost</dt>
        <dd data-width={money(scope.usd)}>
          <span>{money(value.usd)}</span>
        </dd>
        {bins && <small>Peak {money(Math.max(...bins.map((b) => b.usd)))}</small>}
      </div>
    </dl>
  );
}
function Trace({ bins, index }: { bins: Activity["bins"]; index: number | undefined }) {
  const peak = Math.max(1, ...bins.map((b) => b.responses));
  const max = Math.max(...bins.map((b) => b.usd)) || 1;
  const line = bins.map((b, i) => `${i + 0.5},${100 - (100 * b.usd) / max}`).join(" ");
  return (
    <div aria-hidden="true" className="pulse-trace">
      <div>
        {bins.map((b, i) => (
          <i
            key={i}
            data-picked={index === i}
            style={{ height: b.responses ? `${Math.max(3, (100 * b.responses) / peak)}%` : 0 }}
          />
        ))}
      </div>
      <svg viewBox={`0 0 ${bins.length} 100`} preserveAspectRatio="none">
        <polygon points={`0.5,100 ${line} ${bins.length - 0.5},100`} fill="currentColor" opacity=".15" />
        <polyline
          points={line}
          stroke="currentColor"
          fill="none"
          vectorEffect="non-scaling-stroke"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
      {index !== undefined && <b style={{ left: `${(100 * (index + 0.5)) / bins.length}%` }} />}
    </div>
  );
}
function History({ activity, scope }: { activity: Activity; scope: Scope }) {
  const [hover, inspect] = useState<number>();
  const [selected, select] = useState<number>();
  const { first, last, bins } = activity;
  const start = Date.parse(first),
    end = Date.parse(last),
    width = (end - start) / bins.length;
  const position = hover ?? selected;
  const index = Math.min(position ?? bins.length - 1, bins.length - 1);
  const value = bins[index]!;
  const from = stamp(start + width * index, width),
    to = stamp(start + width * (index + 1), width);
  return (
    <div className="pulse-history">
      <Figures scope={scope} bins={bins} point={position === undefined ? undefined : value} />
      <div
        className="pulse-plot"
        onPointerLeave={() => inspect(undefined)}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse") return;
          const rect = e.currentTarget.getBoundingClientRect();
          inspect(Math.max(0, Math.floor(((e.clientX - rect.x) / rect.width) * bins.length)));
        }}
      >
        <Trace bins={bins} index={position === undefined ? undefined : index} />
        <input
          type="range"
          min={0}
          max={bins.length - 1}
          value={index}
          aria-label="Responses and recorded cost by interval"
          aria-valuetext={`${from} to ${to}: ${value.responses} responses, ${money(value.usd)}`}
          onFocus={() => select(index)}
          onBlur={() => select(undefined)}
          onKeyDown={() => inspect(undefined)}
          onChange={(e) => {
            inspect(undefined);
            select(Number(e.target.value));
          }}
        />
      </div>
      <div className="pulse-axis">
        <span>{position === undefined ? "Task total" : `Interval ${index + 1}/${bins.length}`}</span>
        <span>{position === undefined ? stamp(start, end - start) : from}</span>
        <span>{position === undefined ? stamp(end, end - start) : to}</span>
      </div>
    </div>
  );
}
function Tokens({ scope }: { scope: Scope }) {
  const entries = [
    ["Cache read", scope.cache_read_tokens],
    ["Input", scope.input_tokens],
    ["Output", scope.output_tokens],
    ["Cache write", scope.cache_write_tokens],
  ] as const;
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  if (!total) return null;
  const ratio = scope.cache_read_tokens / total;
  const share =
    ratio > 0.999 && ratio < 1
      ? ">99.9%"
      : new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(ratio);
  return (
    <section className="pulse-tokens">
      <h2 title={numbers.format(total)}>{small.format(total)} tokens</h2>
      <div className="pulse-wheel">
        <svg viewBox="0 0 112 112" aria-hidden="true">
          {entries.map(([label, n], i) => {
            const offset = entries.slice(0, i).reduce((sum, [, count]) => sum + count, 0);
            return (
              <circle
                key={label}
                cx={56}
                cy={56}
                r={49}
                pathLength={100}
                strokeDasharray={`${(100 * n) / total} 100`}
                strokeDashoffset={(-100 * offset) / total}
              />
            );
          })}
        </svg>
        <strong>{share}</strong>Cache read
      </div>
      <dl>
        {entries.map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{numbers.format(n)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
const count = (value: number) => numbers.format(value);
function Usage({ usage }: { usage: TaskSummary["usage"] }) {
  function row(label: string, field: keyof typeof usage.direct, format = count) {
    return (
      <tr>
        <th scope="row">{label}</th>
        <td>{format(usage.direct[field])}</td>
        <td>{format(usage.subtree[field])}</td>
      </tr>
    );
  }
  return (
    <div className="coord-usage">
      <table aria-label="Task usage">
        <thead>
          <tr>
            <th scope="col">Resource</th>
            <th scope="col">This task</th>
            <th scope="col">With subtasks</th>
          </tr>
        </thead>
        <tbody>
          {row("Cost", "usd", (value) => `$${value.toFixed(4)}`)}
          {row("Responses", "responses")}
          {usage.subtree.unknown_cost > 0 && row("Without recorded cost", "unknown_cost")}
          {row("Input tokens", "input_tokens")}
          {row("Output tokens", "output_tokens")}
          {row("Cache reads (tokens)", "cache_read_tokens")}
          {row("Cache writes (tokens)", "cache_write_tokens")}
          {row("Inferences", "inferences")}
          {row("Runs", "runs")}
          {row("Active runs", "active_runs")}
          {row("Active commands", "active_commands")}
          {row("Active terminals", "active_terminals")}
          {row("Commands", "commands")}
          {row("Terminals", "terminals")}
        </tbody>
      </table>
    </div>
  );
}

function Work({ usage }: { usage: TaskSummary["usage"] }) {
  const [compare, setCompare] = useState(false);
  const scope = usage.direct;
  const entries = [
    ["Runs", scope.runs, scope.active_runs],
    ["Commands", scope.commands, scope.active_commands],
    ["Terminals", scope.terminals, scope.active_terminals],
  ] as const;
  return (
    <footer className="pulse-work">
      {entries.map(([label, total, n]) => (
        <span key={label}>
          {label} <strong>{numbers.format(total)}</strong>
          {n > 0 && <em>{n} active</em>}
        </span>
      ))}
      <button className="link" aria-expanded={compare} onClick={() => setCompare(!compare)}>
        {compare ? "Hide comparison" : "Compare with subtasks"} <i className="disclosure-chevron" aria-hidden="true" />
      </button>
      {compare && <Usage usage={usage} />}
    </footer>
  );
}
export function Pulse({ summary }: { summary: TaskSummary }) {
  const { usage, activity } = summary;
  const scope = usage.direct;
  const total = usage.subtree;
  const hasWork = total.runs + total.responses + total.commands + total.terminals > 0;
  return (
    <section className="pulse" aria-label="Task activity and controls">
      {hasWork && (
        <>
          <div className="pulse-model">
            {activity && activity.bins.length > 1 ? (
              <History scope={scope} activity={activity} />
            ) : (
              <Figures scope={scope} />
            )}
            {scope.unknown_cost > 0 && <span>{scope.unknown_cost} responses without recorded cost</span>}
          </div>
          <Tokens scope={scope} />
          <Work usage={usage} />
        </>
      )}
      <TaskControls summary={summary} />
    </section>
  );
}
