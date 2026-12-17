import { useEffect, useRef, useState } from "react";
import { type UsageGroup, type UsageHistory, type UsageMeasure, type UsagePeriod } from "../core/usage-history.ts";
import { type HostState, usageHistory } from "./api.ts";
import { HostPerformance } from "./host-performance.tsx";
import { session } from "./identity.ts";
import { dollars } from "./facts.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { UsageVisuals, type UsageMetric } from "./usage-visuals.tsx";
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
function cacheShare(row: UsageMeasure) {
  const input = row.input + row.cacheRead + row.cacheWrite;
  return input && !row.unknownTokens ? `${((100 * row.cacheRead) / input).toFixed(1)}%` : "—";
}

function Measures({ row }: { row: UsageMeasure }) {
  return (
    <>
      <td>
        {dollars(row.cost)}
        {row.unknownCost > 0 && <small>{show(row.unknownCost)} unknown</small>}
      </td>
      <td>{show(row.responses)}</td>
      <td>{show(row.dispatches)}</td>
      <td>{show(row.errors)}</td>
      <td>{show(row.input)}</td>
      <td>{show(row.output)}</td>
      <td>{show(row.cacheRead)}</td>
      <td>{show(row.cacheWrite)}</td>
      <td>{cacheShare(row)}</td>
      <td>{show(row.unknownTokens)}</td>
      <td>{row.dispatches ? show(Math.round(row.contextSum / row.dispatches)) : "—"}</td>
      <td>{row.contextMax === null ? "—" : show(row.contextMax)}</td>
    </>
  );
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
        <p>Partial run history: only the {show(data.limit)} most recent recorded runs in this period are included.</p>
      )}
      {data.unclassified > 0 && (
        <p>
          {show(data.unclassified)} finished runs exceeded the transcript checking limit or lack an end sequence and are
          not classified as no-tool.
        </p>
      )}
    </section>
  );
}

function Breakdown({ data }: { data: UsageHistory }) {
  return (
    <section className="usage-breakdown" aria-labelledby="usage-breakdown-title">
      <div className="usage-section-heading">
        <h3 id="usage-breakdown-title">Detailed breakdown</h3>
        <span className="usage-muted">
          {show(data.rows.length)} {data.rows.length === 1 ? "group" : "groups"}
        </span>
      </div>
      <div className="usage-table-wrap" tabIndex={0} role="region" aria-labelledby="usage-breakdown-title">
        <table className="usage-table">
          <thead>
            <tr>
              <th scope="col">{groupNames[data.group]}</th>
              <th scope="col">Known USD</th>
              <th scope="col">Responses</th>
              <th scope="col">Dispatches</th>
              <th scope="col">Errors</th>
              <th scope="col">Input</th>
              <th scope="col">Output</th>
              <th scope="col">Cache read</th>
              <th scope="col">Cache write</th>
              <th scope="col">Read share</th>
              <th scope="col">Missing tokens¹</th>
              <th scope="col">Avg context</th>
              <th scope="col">Max context</th>
            </tr>
          </thead>
          <tbody>
            <tr className="usage-total">
              <th scope="row">Sample total</th>
              <Measures row={data.total} />
            </tr>
            {data.rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <Measures row={row} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.rows.length === 0 && <p>No events recorded in this period.</p>}
      {data.omittedGroups > 0 && (
        <p>{show(data.omittedGroups)} more groups are omitted from the table but included in the sample total.</p>
      )}
    </section>
  );
}

function History({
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
    <>
      {(data.responseLimited || data.dispatchLimited) && (
        <p role="status" className="usage-limit">
          Partial history: showing up to {show(data.sampleLimit)} most recent {data.responseLimited ? "responses" : ""}
          {data.responseLimited && data.dispatchLimited ? " and " : ""}
          {data.dispatchLimited ? "dispatches" : ""}.
        </p>
      )}
      <UsageVisuals data={data} state={state} metric={metric} setMetric={setMetric} />
      <Breakdown data={data} />
      <Coordination data={data.coordination} />
      <details className="usage-notes">
        <summary>How usage is counted</summary>
        <p>
          Recorded entries only, including retired agents; inherited transcript entries are not counted again. The
          header spend meter is a live reading for non-retired agents and need not match this historical sample.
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
}

function useUsageSnapshot(open: boolean, lost: boolean, period: UsagePeriod, group: UsageGroup) {
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{ period: UsagePeriod; group: UsageGroup; data: UsageHistory }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const data = snapshot?.period === period && snapshot.group === group ? snapshot.data : null;
  useEffect(() => {
    if (!open || lost) return;
    let active = true;
    setLoading(true);
    setError("");
    usageHistory(period, group).then(
      (history) => {
        if (active) {
          setSnapshot({ period, group, data: history });
          setLoading(false);
        }
      },
      (err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      },
    );
    return () => {
      active = false;
    };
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
                : "Loading usage…"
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
      <dialog ref={dialog} className="usage-inspector" aria-labelledby="usage-title" onClose={() => setOpen(false)}>
        <header className="usage-header">
          <div className="usage-heading">
            <h2 id="usage-title">Usage history</h2>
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
            <button
              className="btn usage-refresh"
              disabled={lost}
              aria-disabled={loading || undefined}
              onClick={refresh}
            >
              <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" aria-hidden="true">
                <path d="M13.5 7a5.5 5.5 0 1 0-.9 4.3M13.5 2.5V7H9" strokeLinejoin="round" />
              </svg>
              Refresh
            </button>
          </div>
          <UsageReadout {...{ data, lost, loading, error }} />
        </header>
        <div className="usage-body" aria-busy={!lost && loading}>
          {open && session()?.person.role === "owner" && <HostPerformance lost={lost} />}
          {data && <History data={data} state={state} metric={metric} setMetric={setMetric} />}
          {lost && !data && <p className="usage-state">No history loaded.</p>}
        </div>
      </dialog>
    </>
  );
}
