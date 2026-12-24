import { createPortal } from "react-dom";
import { type Ref, memo, useEffect, useImperativeHandle, useRef, useState } from "react";
import { type UsageGroup, type UsageHistory, type UsageMeasure, type UsagePeriod } from "../core/usage-history.ts";
import { type HostState, usageHistory } from "./api.ts";
import { HostPerformance } from "./host-performance.tsx";
import { Mark } from "./marks.tsx";
import { session } from "./identity.ts";
import { dollars, useMarkRoster } from "./facts.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { cost, full, type InspectGroup, share, totalTokens, UsageVisuals, type UsageMetric } from "./usage-visuals.tsx";
import "./usage-inspector.css";

const integer = new Intl.NumberFormat();
const show = (n: number) => integer.format(n);
const groupNames: Record<UsageGroup, string> = { agent: "Agent", task: "Task", model: "Model", day: "UTC day" };
const periods: Record<UsagePeriod, string> = {
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  all: "All recorded time",
};
type GroupRow = UsageHistory["rows"][number];
const lenses = ["Spend", "Tokens", "Context", "All columns"] as const;
type Lens = (typeof lenses)[number];
const columns = [
  { name: "Known USD", value: (row) => row.cost },
  { name: "Responses", value: (row) => row.responses },
  {
    name: "Avg USD",
    value: (row) => {
      const known = row.responses - row.unknownCost;
      return known > 0 ? row.cost / known : null;
    },
    format: (n) => (n >= 0.01 && n < 1 ? `$${n.toFixed(4)}` : cost(n)),
    lens: "Spend",
  },
  { lens: "Context", name: "Dispatches", value: (row) => row.dispatches },
  { lens: "Context", name: "Errors", value: (row) => row.errors },
  { name: "Recorded tokens", value: totalTokens, lens: "Tokens" },
  { lens: "Tokens", name: "Input", value: (row) => row.input },
  { lens: "Tokens", name: "Output", value: (row) => row.output },
  { lens: "Tokens", name: "Cache read", value: (row) => row.cacheRead },
  { lens: "Tokens", name: "Cache write", value: (row) => row.cacheWrite },
  {
    lens: "Tokens",
    name: "Read share",
    value: (row) => {
      const input = row.input + row.cacheRead + row.cacheWrite;
      return input && !row.unknownTokens ? row.cacheRead / input : null;
    },
    format: (share) => `${(share * 100).toFixed(1)}%`,
  },
  { lens: "Tokens", name: "Missing tokens¹", value: (row) => row.unknownTokens },
  {
    lens: "Context",
    name: "Avg context",
    value: (row) => (row.dispatches ? row.contextSum / row.dispatches : null),
    format: (n) => show(Math.round(n)),
  },
  { lens: "Context", name: "Max context", value: (row) => row.contextMax },
] satisfies {
  lens?: Lens;
  name: string;
  value: (row: UsageMeasure) => number | null;
  format?: (value: number) => string;
}[];

function Measures({ row, visible, total }: { row: UsageMeasure; visible: typeof columns; total: number }) {
  return (
    <>
      {visible.map(({ name, value, format }) => {
        const n = value(row);
        return (
          <td key={name} className={name === "Errors" && n ? "usage-error" : undefined}>
            {name === "Known USD" ? (
              <span className="usage-amount" title={full("cost", row.cost)}>
                <span title="Share of known total cost">{share(row.cost, total)}</span>
                {cost(row.cost)}
              </span>
            ) : n === null ? (
              "—"
            ) : (
              (format ?? show)(n)
            )}
            {name === "Known USD" && row.unknownCost > 0 && <small>{show(row.unknownCost)} unknown</small>}
            {name === "Recorded tokens" && row.unknownTokens > 0 && <small>Incomplete</small>}
          </td>
        );
      })}
    </>
  );
}

const byLabel = new Intl.Collator(undefined, { numeric: true });
type Sort = { column: string; direction: "ascending" | "descending" };
function sortedRows(rows: GroupRow[], { column, direction }: Sort) {
  const measure = columns.find(({ name }) => name === column);
  const sign = direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (!measure) return sign * byLabel.compare(a.label, b.label);
    const left = measure.value(a);
    const right = measure.value(b);
    // Missing measurements stay below real zeroes in either direction.
    if (left === null || right === null) return Number(left === null) - Number(right === null);
    return sign * (left - right);
  });
}

function RunMetric({ label, count, total }: { label: string; count: number; total: number }) {
  return (
    <div className="usage-run-metric">
      <dt>{label}</dt>
      <dd>
        {show(count)}
        <span className="usage-run-track" aria-hidden="true">
          <span style={{ width: `${total ? (count / total) * 100 : 0}%` }} />
        </span>
      </dd>
    </div>
  );
}

function Coordination({ data }: { data: UsageHistory["coordination"] }) {
  const metrics = [
    ["Open", data.open],
    ["Aborted", data.aborted],
    ["Peer wakes", data.peer],
    ["Watcher wakes", data.watcher],
    ["No-tool runs", data.noTool],
    ["Peer or watcher no-tool", data.peerOrWatcherNoTool],
  ] as const;
  return (
    <section className="usage-coordination" aria-labelledby="usage-coordination-title">
      <div className="usage-section-heading">
        <h3 id="usage-coordination-title">Coordination counts</h3>
        <span className="usage-muted">Workspace-wide · by run start</span>
      </div>
      <div className="usage-coordination-grid">
        <dl className="usage-run-total">
          <dt>Recorded runs</dt>
          <dd>{show(data.runs)}</dd>
        </dl>
        <dl className="usage-run-metrics">
          {metrics.map(([label, count]) => (
            <RunMetric key={label} label={label} count={count} total={data.runs} />
          ))}
        </dl>
      </div>
      <p>
        Each bar is a share of recorded runs; wake causes can overlap. No-tool runs are non-aborted finished runs with
        no recorded assistant tool call, not a measure of usefulness.
      </p>
      {data.limited && (
        <p>
          Partial run history: this host includes only the {show(data.limit!)} most recent runs in this period. Update
          the host for full history.
        </p>
      )}
      {data.unclassified > 0 && (
        <p>
          {show(data.unclassified)} finished runs could not be checked for tool calls.{" "}
          {data.limit === null
            ? "Their recorded run boundaries are incomplete or invalid."
            : "This host skips long runs and runs without valid boundaries."}
        </p>
      )}
    </section>
  );
}

function defaultColumn(lens: Lens, group: UsageGroup) {
  if (lens === "Tokens") return "Recorded tokens";
  if (lens === "Context") return "Max context";
  return group === "day" ? groupNames.day : "Known USD";
}

// Put the default sort at the left edge of wide tables so even narrow views show why a group leads.
function visibleColumns(lens: Lens, group: UsageGroup) {
  const visible = columns.filter((col) => !col.lens || lens === "All columns" || col.lens === lens);
  if (lens !== "Tokens" && lens !== "Context") return visible;
  const first = defaultColumn(lens, group);
  return visible.sort((a, b) => Number(b.name === first) - Number(a.name === first));
}

type Filter = { text: string; key?: string };
function matches(rows: GroupRow[], filter: Filter) {
  if (filter.key !== undefined) return rows.filter((row) => row.key === filter.key);
  const text = filter.text.trim().toLowerCase();
  return text
    ? rows.filter(
        (row) => row.label.toLowerCase().includes(text) || (text.length >= 6 && row.key.toLowerCase().startsWith(text)),
      )
    : rows;
}

function MatchSummary({ rows, data }: { rows: GroupRow[]; data: UsageHistory }) {
  const subtotal = rows.reduce((sum, row) => sum + row.cost, 0);
  const unknown = rows.reduce((sum, row) => sum + row.unknownCost, 0);
  return (
    <span className="usage-muted" role="status">
      {rows !== data.rows && `${show(rows.length)} of `}
      {show(data.rows.length)} {data.rows.length === 1 ? "group" : "groups"} returned
      {data.omittedGroups > 0 && ` · ${show(data.omittedGroups)} omitted`}
      {rows !== data.rows && rows.length > 0 && (
        <>
          {" · "}
          {cost(subtotal)} known{data.total.cost > 0 && ` (${share(subtotal, data.total.cost)} of known USD)`}
          {unknown > 0 && ` · ${show(unknown)} unknown`}
        </>
      )}
    </span>
  );
}

function totalLabel(data: UsageHistory) {
  return data.responseLimited || data.dispatchLimited ? "Partial total" : "Period total";
}

function Breakdown({
  data,
  state,
  ref,
  metric,
}: {
  data: UsageHistory;
  state: HostState;
  ref: Ref<InspectGroup>;
  metric: UsageMetric;
}) {
  const group = groupNames[data.group];
  const [filter, setFilter] = useState<Filter>({ text: "" });
  const [lens, setLens] = useState<Lens>("Spend");
  const [sort, setSort] = useState<Sort>({ column: defaultColumn("Spend", data.group), direction: "descending" });
  const visible = visibleColumns(lens, data.group);
  const rows = matches(data.rows, filter);
  const input = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  function showColumns(next: Lens, column = defaultColumn(next, data.group)) {
    setLens(next);
    setSort({ column, direction: "descending" });
    table.current?.scrollTo(0, 0);
  }
  function update(next: Filter) {
    setFilter(next);
    table.current?.scrollTo(0, 0);
  }
  function clear() {
    update({ text: "" });
    input.current?.focus();
  }
  useImperativeHandle(ref, () => (row) => {
    // Drill into the current chart metric; editing the filter keeps a manual sort.
    if (metric === "tokens") showColumns("Tokens");
    else showColumns("Spend", metric === "responses" ? "Responses" : "Known USD");
    setFilter(row ? { text: row.label, key: row.key } : { text: "" });
    input.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (!input.current || input.current !== document.activeElement) return;
      input.current.select();
      input.current.closest(".usage-breakdown")?.scrollIntoView({ block: "start" });
    });
  });
  function toggle(column: string) {
    const ascending = sort.column === column ? sort.direction === "descending" : column === group;
    if (table.current) table.current.scrollTop = 0;
    setSort({ column, direction: ascending ? "ascending" : "descending" });
  }
  return (
    <section className="usage-breakdown" aria-labelledby="usage-breakdown-title">
      <div className="usage-section-heading">
        <h3 id="usage-breakdown-title">Detailed breakdown</h3>
        <MatchSummary rows={rows} data={data} />
      </div>
      <div className="usage-explore">
        <input
          type="text"
          ref={input}
          value={filter.text}
          aria-label={`Filter breakdown by ${group.toLowerCase()}`}
          placeholder={`Find ${data.group === "day" ? group : group.toLowerCase()}…`}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => update({ text: event.currentTarget.value })}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !filter.text || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            clear();
          }}
        />
        {filter.text && (
          <button type="button" className="link" onClick={clear}>
            Clear
          </button>
        )}
        <select
          aria-label="Breakdown columns"
          value={lens}
          onChange={(event) => showColumns(event.target.value as Lens)}
        >
          {lenses.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
      <div ref={table} className="usage-table-wrap" tabIndex={0} role="region" aria-labelledby="usage-breakdown-title">
        <table className="usage-table">
          <thead>
            <tr>
              {[group, ...visible.map(({ name }) => name)].map((name) => (
                <th scope="col" key={name} aria-sort={name === sort.column ? sort.direction : undefined}>
                  <button type="button" onClick={() => toggle(name)}>
                    {name}
                    <svg
                      aria-hidden="true"
                      width="12"
                      height="12"
                      viewBox="0 0 12 12"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M6 1.5v9m-3.5-4L6 10l3.5-3.5" />
                    </svg>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="usage-total">
              <th scope="row">{totalLabel(data)}</th>
              <Measures row={data.total} total={data.total.cost} visible={visible} />
            </tr>
            {sortedRows(rows, sort).map((row) => (
              <tr key={row.key}>
                <th scope="row">
                  <span className="usage-group-name">
                    {data.group === "agent" && <Mark state={state} name={row.label} id={row.key} size="xs" />}
                    {row.label}
                  </span>
                </th>
                <Measures row={row} total={data.total.cost} visible={visible} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && data.rows.length > 0 && <p>No matching {group.toLowerCase()} in the returned groups.</p>}
      {data.rows.length === 0 && <p>No events recorded in this period.</p>}
      <p className="usage-muted">
        Shares use total known USD.
        {(lens === "Spend" || lens === "All columns") && " Avg USD is per response with a recorded cost."}
      </p>
      {data.omittedGroups > 0 && (
        <p>
          This host only returns the {data.group === "day" ? "most recent days" : "highest-cost groups"} for search and
          sorting. Totals include omitted groups. Update the host to see every group.
        </p>
      )}
    </section>
  );
}

// The historical table and charts read live state only for agent marks.
function OpenHistory({ state, ...props }: HistoryProps) {
  return <History {...props} state={useMarkRoster(state)} />;
}
type HistoryProps = {
  data: UsageHistory;
  state: HostState;
  metric: UsageMetric;
  setMetric: (metric: UsageMetric) => void;
};
const History = memo(function History({ data, state, metric, setMetric }: HistoryProps) {
  const inspect = useRef<InspectGroup>(null);
  return (
    <>
      {(data.responseLimited || data.dispatchLimited) && (
        <p role="status" className="usage-limit">
          Partial history: this host includes only the {show(data.sampleLimit!)} most recent{" "}
          {data.responseLimited ? "responses" : ""}
          {data.responseLimited && data.dispatchLimited ? " and " : ""}
          {data.dispatchLimited ? "dispatches" : ""}.
          {data.responseLimited &&
            data.daily?.some((day) => day.responses > 0) &&
            ` Response sample starts on ${data.daily.find((day) => day.responses > 0)!.key} UTC. Earlier spend is excluded.`}{" "}
          Update the host for full history.
        </p>
      )}
      <UsageVisuals
        onInspect={(row) => inspect.current?.(row)}
        data={data}
        state={state}
        metric={metric}
        setMetric={setMetric}
      />
      <Breakdown ref={inspect} metric={metric} key={data.group} data={data} state={state} />
      <Coordination data={data.coordination} />
      <details className="usage-notes">
        <summary>How usage is counted</summary>
        <p>
          Recorded entries only, including retired agents; inherited transcript entries are not counted again. The
          header spend meter is a live reading for non-retired agents and need not match these historical totals.
        </p>
        <p>
          USD and token totals sum recorded values, not estimates or invoices. Unknown cost is counted separately. ¹
          Missing tokens counts responses with one or more token fields absent. Read share = cache read / (input + cache
          read + cache write); unavailable with incomplete token records.
        </p>
        <p>
          Context is the host's estimated dispatch stack size in tokens, not the provider's actual context window.
          Errors are dispatches with a recorded error. Dispatches and responses are counted at their own timestamps,
          with dispatched and recorded response models respectively; their totals may differ. Dates are UTC.
        </p>
        <p>
          Tasks use the run owner captured at dispatch, directly (no subtree double counting). “Unknown task owner”
          means no ownership record; “No task” means a recorded run not owned by a task. Labels are current names and
          titles.
        </p>
      </details>
    </>
  );
});

function useUsageSnapshot(open: boolean, lost: boolean, period: UsagePeriod, group: UsageGroup) {
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{ period: UsagePeriod; group: UsageGroup; data: UsageHistory }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const data = snapshot?.period === period && snapshot.group === group ? snapshot.data : null;
  useEffect(() => {
    if (!open || lost) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    usageHistory(period, group, controller.signal).then(
      (history) => {
        if (!controller.signal.aborted) {
          setSnapshot({ period, group, data: history });
          setLoading(false);
        }
      },
      (err: unknown) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      },
    );
    return () => controller.abort();
  }, [open, lost, period, group, revision]);
  return { data, loading, error, refresh: () => !loading && setRevision((n) => n + 1) };
}

function UsageReadout({
  data,
  lost,
  loading,
  error,
}: {
  data: UsageHistory | null;
  lost: boolean;
  loading: boolean;
  error: string;
}) {
  return (
    <>
      <div className="usage-readout">
        {data && (
          <p className="usage-as-of">
            {data.since ? `${data.since.slice(0, 19).replace("T", " ")} – ` : "Through "}
            {data.asOf.slice(0, 19).replace("T", " ")} UTC
          </p>
        )}
        <p className="usage-status" role="status">
          {lost
            ? "Host disconnected · last known usage"
            : loading
              ? data
                ? "Refreshing usage…"
                : "Calculating usage for the selected period…"
              : ""}
        </p>
      </div>
      {error && !lost && (
        <p className="usage-status usage-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export function UsageInspector({ spend, lost, state }: { spend: number; lost: boolean; state: HostState }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<UsagePeriod>("7d");
  const [group, setGroup] = useState<UsageGroup>("agent");
  const [metric, setMetric] = useState<UsageMetric>("cost");
  const { data, loading, error, refresh } = useUsageSnapshot(open, lost, period, group);
  return (
    <>
      <button
        className="cell spend"
        aria-label={`Spend ${dollars(spend)} — usage history`}
        title="Inspect recorded usage"
        disabled={lost}
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        <span className="k">Usage</span>
        <span className="v">{dollars(spend)}</span>
      </button>
      {createPortal(
        <dialog ref={dialog} className="usage-inspector" aria-labelledby="usage-title" onClose={() => setOpen(false)}>
          <header className="usage-header">
            <div className="usage-heading">
              <h2 id="usage-title">Usage history</h2>
              <button
                className="btn usage-refresh"
                aria-label="Refresh"
                title="Refresh"
                disabled={lost}
                aria-disabled={loading || undefined}
                onClick={refresh}
              >
                <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" aria-hidden="true">
                  <path d="M13.5 7a5.5 5.5 0 1 0-.9 4.3M13.5 2.5V7H9" strokeLinejoin="round" />
                </svg>
                <span>Refresh</span>
              </button>
              <button className="btn" onClick={() => dialog.current?.close()}>
                Close <Kbd of={KEYS.anywhere.close} />
              </button>
            </div>
            <div className="usage-controls">
              <label>
                Period
                <select disabled={lost} value={period} onChange={(e) => setPeriod(e.target.value as UsagePeriod)}>
                  {Object.entries(periods).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Group by
                <select disabled={lost} value={group} onChange={(e) => setGroup(e.target.value as UsageGroup)}>
                  {Object.entries(groupNames).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <UsageReadout {...{ data, lost, loading, error }} />
            </div>
          </header>
          <div className="usage-body" aria-busy={!lost && loading}>
            {open && data && <OpenHistory data={data} state={state} metric={metric} setMetric={setMetric} />}
            {lost && !data && <p className="usage-state">No history loaded.</p>}
            {open && session()?.person.role === "owner" && <HostPerformance lost={lost} />}
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
