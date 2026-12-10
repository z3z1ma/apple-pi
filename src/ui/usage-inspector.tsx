import { useEffect, useRef, useState } from "react";
import { type UsageGroup, type UsageHistory, type UsageMeasure, type UsagePeriod } from "../core/usage-history.ts";
import { usageHistory } from "./api.ts";
import { dollars } from "./facts.ts";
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

function Coordination({ data }: { data: UsageHistory["coordination"] }) {
  return (
    <section className="usage-coordination" aria-label="Coordination counts">
      <h3>Coordination counts</h3>
      <dl>
        <div>
          <dt>Recorded runs</dt>
          <dd>{show(data.runs)}</dd>
        </div>
        <div>
          <dt>Open</dt>
          <dd>{show(data.open)}</dd>
        </div>
        <div>
          <dt>Aborted</dt>
          <dd>{show(data.aborted)}</dd>
        </div>
        <div>
          <dt>Peer wakes</dt>
          <dd>{show(data.peer)}</dd>
        </div>
        <div>
          <dt>Watcher wakes</dt>
          <dd>{show(data.watcher)}</dd>
        </div>
        <div>
          <dt>No-tool runs</dt>
          <dd>{show(data.noTool)}</dd>
        </div>
        <div>
          <dt>Peer or watcher no-tool</dt>
          <dd>{show(data.peerOrWatcherNoTool)}</dd>
        </div>
      </dl>
      <p>
        Workspace-wide, by recorded run start time in this period; wake causes can overlap. No-tool runs are non-aborted
        finished runs with no recorded assistant tool call, not a measure of usefulness.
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

function History({ data }: { data: UsageHistory }) {
  return (
    <>
      <p className="usage-as-of">
        {data.since ? `${data.since.slice(0, 19).replace("T", " ")} – ` : "Through "}
        {data.asOf.slice(0, 19).replace("T", " ")} UTC
      </p>
      {(data.responseLimited || data.dispatchLimited) && (
        <p role="status" className="usage-limit">
          Partial history: showing up to {show(data.sampleLimit)} most recent {data.responseLimited ? "responses" : ""}
          {data.responseLimited && data.dispatchLimited ? " and " : ""}
          {data.dispatchLimited ? "dispatches" : ""}. Older records are excluded. Choose a shorter period to narrow the
          sample.
        </p>
      )}
      <div className="usage-table-wrap" tabIndex={0} aria-label="Scrollable usage history">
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
      <Coordination data={data.coordination} />
      <div className="usage-notes">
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
      </div>
    </>
  );
}

export function UsageInspector({ spend, lost }: { spend: number; lost: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<UsagePeriod>("7d");
  const [group, setGroup] = useState<UsageGroup>("agent");
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<UsageHistory | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open || lost) return;
    let active = true;
    setData(null);
    setError("");
    usageHistory(period, group).then(
      (history) => {
        if (active) setData(history);
      },
      (err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      active = false;
    };
  }, [open, lost, period, group, revision]);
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
        <div className="usage-heading">
          <h2 id="usage-title">Usage history</h2>
          <button className="btn" onClick={() => dialog.current?.close()}>
            Close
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
          <button className="btn" disabled={lost} onClick={() => setRevision((n) => n + 1)}>
            Refresh
          </button>
        </div>
        {lost && <p role="status">Host disconnected. Last loaded history may be stale.</p>}
        {data ? (
          <History data={data} />
        ) : error ? (
          <p role="alert">{error}</p>
        ) : (
          <p role="status">{lost ? "No history loaded." : "Loading usage…"}</p>
        )}
      </dialog>
    </>
  );
}
