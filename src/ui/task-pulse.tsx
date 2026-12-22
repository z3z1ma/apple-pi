import { useState } from "react";
import type { TaskSummary } from "./api.ts";
import { go, paths } from "./route.ts";

const numbers = new Intl.NumberFormat();
const small = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
function money(usd: number) {
  return (
    "$" +
    usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: usd > 0 && usd < 0.01 ? 4 : 2 })
  );
}
type Activity = NonNullable<TaskSummary["activity"]>;
const stamp = (at: number) =>
  new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function History({ activity }: { activity: Activity }) {
  const [position, select] = useState<number>();
  const [cost, showCost] = useState(false);
  const { first, last, bins } = activity;
  const start = Date.parse(first),
    end = Date.parse(last);
  const width = (end - start) / bins.length;
  const series = bins.map((b) => (cost ? b.usd : b.responses));
  const max = Math.max(...series);
  const index = Math.min(position ?? series.length - 1, series.length - 1);
  const amount = cost ? money(series[index]!) : numbers.format(series[index]!);
  return (
    <section className="task-chart">
      <div className="task-chart-head">
        <div role="group" aria-label="Activity measure">
          <button aria-pressed={!cost} onClick={() => showCost(false)}>
            Responses
          </button>
          <button aria-pressed={cost} onClick={() => showCost(true)}>
            Cost
          </button>
        </div>
        <span>{position === undefined ? `Peak ${cost ? money(max) : numbers.format(max)}` : amount}</span>
      </div>
      <div
        className="task-plot"
        onPointerLeave={() => select(undefined)}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          select(Math.max(0, Math.floor(((e.clientX - rect.x) / rect.width) * series.length)));
        }}
      >
        {series.map((n, i) => (
          <i
            key={i}
            data-inspect={position !== undefined && i === index}
            style={{ height: n ? `${Math.max(4, (n / max) * 100)}%` : "1px" }}
          />
        ))}
        <input
          type="range"
          min={0}
          max={series.length - 1}
          value={index}
          aria-label={cost ? "Recorded cost by interval" : "Responses by interval"}
          aria-valuetext={`${stamp(start + width * index)} · ${amount}`}
          onFocus={() => select(index)}
          onBlur={() => select(undefined)}
          onChange={(e) => select(Number(e.target.value))}
        />
      </div>
      <div className="task-axis">
        <span>{stamp(position === undefined ? start : start + index * width)}</span>
        <span>{stamp(position === undefined ? end : start + (index + 1) * width)}</span>
      </div>
    </section>
  );
}
function Tokens({ scope }: { scope: TaskSummary["usage"]["direct"] }) {
  const entries = [
    ["Input", scope.input_tokens],
    ["Written", scope.cache_write_tokens],
    ["Read", scope.cache_read_tokens],
    ["Output", scope.output_tokens],
  ] as const;
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  if (!total) return null;
  return (
    <details className="task-token">
      <summary>{small.format(total)} tokens · including cache</summary>
      <div className="task-token-bar" aria-hidden="true">
        {entries.map(([name, n]) => (
          <i key={name} style={{ flex: n }} />
        ))}
      </div>
      <dl>
        {entries.map(([name, n]) => (
          <div key={name}>
            <dt>{name === "Read" || name === "Written" ? `Cache ${name.toLowerCase()}` : name}</dt>
            <dd>{numbers.format(n)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
function Meter({ summary }: { summary: TaskSummary }) {
  const budget = summary.budgets.find((b) => b.task_id === summary.execution.task);
  if (!budget || budget.usd === null) return null;
  return (
    <div className="task-spend">
      <span>With subtasks · advisory</span>
      <strong>
        {money(budget.spent)} / {money(budget.usd)}
      </strong>
      {budget.usd > 0 && <meter min={0} max={budget.usd} value={budget.spent} aria-label="Cost relative to target" />}
    </div>
  );
}
export function Pulse({ summary }: { summary: TaskSummary }) {
  const { usage, activity } = summary;
  const value = usage.direct;
  return (
    <section className="task-pulse">
      <header className="task-section-head">
        <h2>This task</h2>
        <button className="link" onClick={() => go(`${paths.task(usage.task_id)}?part=execution`)}>
          Execution →
        </button>
      </header>
      <dl className="task-readings">
        <div>
          <dt>Recorded cost</dt>
          <dd>{money(value.usd)}</dd>
        </div>
        <div>
          <dt>Responses</dt>
          <dd>{numbers.format(value.responses)}</dd>
        </div>
        <div>
          <dt>Runs</dt>
          <dd>{numbers.format(value.runs)}</dd>
        </div>
        <div>
          <dt>Commands</dt>
          <dd>{numbers.format(value.commands)}</dd>
        </div>
      </dl>
      {value.unknown_cost > 0 && <p>{value.unknown_cost} without recorded cost</p>}
      {activity && activity.bins.length > 1 && <History activity={activity} />}
      <Meter summary={summary} />
      <Tokens scope={value} />
    </section>
  );
}
