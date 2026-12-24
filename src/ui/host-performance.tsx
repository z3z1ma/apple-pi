import { memo, useEffect, useId, useState } from "react";
import { performanceSnapshot, type PerformanceSnapshot } from "./api.ts";
import "./host-performance.css";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const show = (n: number) => (Number.isFinite(n) ? number.format(n) : "—");
const milliseconds = (value: number | null) => (value === null ? "—" : `${show(value)} ms`);

type Sample = PerformanceSnapshot["current"];
const metrics = { p95Ms: "p95", p99Ms: "p99", maxMs: "Max" };
type Metric = keyof typeof metrics;

function measures(sample: Sample) {
  return [
    { category: "Event loop delay", ...sample.loop, errors: null, aborted: null },
    {
      category: "Garbage collection",
      ...sample.gc,
      count: sample.gc.supported ? sample.gc.count : null,
      errors: null,
      aborted: null,
    },
    ...sample.http.map((row) => ({ ...row, category: `HTTP · ${row.category}` })),
  ];
}
type Measure = ReturnType<typeof measures>[number];

function Timings({ title, sample }: { title: string; sample: Sample }) {
  return (
    <section>
      <div className="usage-section-heading">
        <h3>
          {title} · {show(sample.elapsedMs / 1000)} s
        </h3>
        <span className="usage-muted">
          Loop busy {sample.utilization === null ? "unavailable" : `${show(100 * sample.utilization)}%`} · GC{" "}
          {sample.gc.supported ? `${show(sample.gc.totalMs)} ms` : "unavailable"}
        </span>
      </div>
      <div className="usage-table-wrap" tabIndex={0} role="region" aria-label={`${title} timings`}>
        <table className="usage-table">
          <thead>
            <tr>
              {["Measure", "Samples", "p95 ms", "p99 ms", "Max ms", "HTTP ≥400", "Aborted"].map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {measures(sample).map((row) => (
              <tr key={row.category}>
                <th scope="row">{row.category}</th>
                <td>{row.count === null ? "Unsupported" : show(row.count)}</td>
                {[row.p95Ms, row.p99Ms, row.maxMs].map((value, index) => (
                  <td key={index}>{row.count ? show(value) : "—"}</td>
                ))}
                <td>{row.errors === null ? "—" : show(row.errors)}</td>
                <td>{row.aborted === null ? "—" : show(row.aborted)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function latency(row: Measure | undefined, metric: Metric) {
  return row?.count ? row[metric] : null;
}

// A category can disappear after reset or contain only aborts. Neither is a zero-duration request.
function compare(data: PerformanceSnapshot, metric: Metric) {
  const current = new Map(measures(data.current).map((row) => [row.category, row]));
  const previous = new Map(data.previous && measures(data.previous).map((row) => [row.category, row]));
  const categories = new Set([...current.keys(), ...previous.keys()]);
  const rows = Array.from(categories, (category) => {
    const now = current.get(category);
    const before = previous.get(category);
    return { category, now, before, value: latency(now, metric), prior: latency(before, metric) };
  });
  const http = rows.slice(2); // Keep loop and GC first, even when unavailable.
  http.sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.category.localeCompare(b.category));
  const max = Math.max(0, ...rows.flatMap((row) => [row.value ?? 0, row.prior ?? 0]));
  return { rows: [...rows.slice(0, 2), ...http], max };
}

function Reading({ row, value }: { row: Measure | undefined; value: number | null }) {
  if (!row) return <td>—</td>;
  if (row.count === null)
    return (
      <td>
        <small>Unsupported</small>
      </td>
    );
  return (
    <td>
      {value === null ? "—" : show(value)}
      <small>n = {show(row.count)}</small>
      {!!row.errors && <small className="hp-issue">{show(row.errors)} HTTP ≥400</small>}
      {!!row.aborted && <small className="hp-issue">{show(row.aborted)} aborted</small>}
    </td>
  );
}

function Bar({ value, max }: { value: number | null; max: number }) {
  return (
    <span className="hp-track">
      {value !== null && <span style={{ width: `${max ? (100 * value) / max : 0}%` }} />}
    </span>
  );
}

function Latencies({ data }: { data: PerformanceSnapshot }) {
  const [metric, select] = useState<Metric>("p95Ms");
  const name = useId();
  const { rows, max } = compare(data, metric);
  const label = metrics[metric];
  return (
    <section>
      <div className="hp-heading">
        <h3>Latency · ms</h3>
        <div className="hp-switch" role="radiogroup" aria-label="Latency statistic">
          {(Object.keys(metrics) as Metric[]).map((key) => (
            <label key={key}>
              <input type="radio" name={name} value={key} checked={key === metric} onChange={() => select(key)} />
              {metrics[key]}
            </label>
          ))}
        </div>
      </div>
      <table className="hp-compare" aria-label={`${label} latency in milliseconds and sample counts`}>
        <thead>
          <tr>
            <th scope="col">
              <div className="hp-plot">
                <span aria-live="polite">{label} · ms</span>
                {max > 0 && (
                  <span className="hp-scale">
                    <span>0</span>
                    {show(max)}
                  </span>
                )}
              </div>
            </th>
            <th scope="col">
              <span className="hp-key">Current</span>
              <small>{show(data.current.elapsedMs / 1000)} s elapsed</small>
            </th>
            {data.previous && (
              <th scope="col">
                <span className="hp-key">Previous</span>
                <small>{show(data.previous.elapsedMs / 1000)} s</small>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ category, now, before, value, prior }) => (
            <tr key={category}>
              <th scope="row">
                <div className="hp-plot">
                  <span>{category}</span>
                  <div className="hp-bars" aria-hidden="true">
                    <Bar value={value} max={max} />
                    {data.previous && <Bar value={prior} max={max} />}
                  </div>
                </div>
              </th>
              <Reading row={now} value={value} />
              {data.previous && <Reading row={before} value={prior} />}
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {!data.previous && "No completed window yet. "}Windows reset about once a minute. n = samples; — = no reading.
        Loop delay excludes the {data.cadenceMs} ms sampling interval.
        {rows.length > 2
          ? ` HTTP sorted by current ${label}, highest first. Only completed responses are timed; dedicated streams are excluded.`
          : " No HTTP categories recorded."}
      </p>
      <details>
        <summary>All timings and HTTP counts</summary>
        <Timings title="Current window" sample={data.current} />
        {data.previous && <Timings title="Previous window" sample={data.previous} />}
      </details>
    </section>
  );
}

type Incident = PerformanceSnapshot["incidents"][number];
type Interval = Incident["during"];
const readings: [string, (sample: Interval) => string][] = [
  ["Interval length", (sample) => milliseconds(sample.elapsedMs)],
  ["Peak loop delay", (sample) => milliseconds(sample.loopMaxMs)],
  ["GC", (sample) => milliseconds(sample.gcMs)],
  ["Readers completed", (sample) => show(sample.reports.completed)],
  ["Readers failed", (sample) => show(sample.reports.failed)],
  ["Reader wait", (sample) => milliseconds(sample.reports.waitMs)],
  ["Reader run", (sample) => milliseconds(sample.reports.runMs)],
  ["Writes completed", (sample) => show(sample.writer.completed)],
  ["Writes failed", (sample) => show(sample.writer.failed)],
  ["Writer wait", (sample) => milliseconds(sample.writer.waitMs)],
  ["Writer commit", (sample) => milliseconds(sample.writer.commitMs)],
];

function IncidentWindows({ entry }: { entry: Incident }) {
  return (
    <div className="usage-table-wrap incident-windows" role="region" aria-label="Failure interval timings" tabIndex={0}>
      <table className="usage-table">
        <thead>
          <tr>
            <th scope="col">Host totals</th>
            {entry.previous && <th scope="col">Before</th>}
            <th scope="col">{entry.complete ? "Failure interval" : "Partial interval"}</th>
          </tr>
        </thead>
        <tbody>
          {readings.map(([label, read]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {entry.previous && <td>{read(entry.previous)}</td>}
              <td>{read(entry.during)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Incidents({ incidents }: { incidents: Incident[] }) {
  const latest = incidents?.[0];
  if (!latest) return null;
  return (
    <details className="hp-incidents">
      <summary>
        Recent stream failures · {incidents.length}{" "}
        <span className="usage-muted">Latest: {new Date(latest.at).toLocaleString()}</span>
      </summary>
      <p>
        Up to 16 SDK errors, newest first. Compare host-wide totals across adjacent five-second intervals. Concurrent
        jobs overlap; timing alone does not identify the cause.
      </p>
      {incidents.map((entry) => (
        <details key={`${entry.at}-${entry.offsetMs}-${entry.kind}`}>
          <summary>
            <span className="hp-incident">
              <span>{entry.kind === "disconnect" ? "Disconnect" : "Provider error"}</span>
              <span>
                {new Date(entry.at).toLocaleString()}
                {!entry.complete && " · Partial interval"}
              </span>
              <span className="usage-muted">SDK gap {milliseconds(entry.gapMs)}</span>
            </span>
          </summary>
          <p>
            At failure ({milliseconds(entry.offsetMs)} into the interval): {entry.reports.running} reader jobs running,{" "}
            {entry.reports.queued} queued · {entry.writer.running} writes running, {entry.writer.queued} queued.
          </p>
          {!entry.complete && <p>Interval incomplete at capture. Update performance to check for final totals.</p>}
          <IncidentWindows entry={entry} />
        </details>
      ))}
    </details>
  );
}

function Readings({ data }: { data: PerformanceSnapshot }) {
  const groups = {
    "Model streams": data.streams,
    "Event connections": data.events,
    "Report workers": data.reports,
    "Database writer": data.writer,
  };
  return (
    <>
      <dl className="hp-overview" aria-label="Host snapshot">
        <div>
          <dt>Loop busy</dt>
          <dd>{data.current.utilization === null ? "Unavailable" : `${show(data.current.utilization * 100)}%`}</dd>
        </div>
        <div>
          <dt>GC this window</dt>
          <dd>{data.current.gc.supported ? milliseconds(data.current.gc.totalMs) : "Unsupported"}</dd>
        </div>
        <div>
          <dt>Readers queued</dt>
          <dd>{show(data.reports.queued)}</dd>
        </div>
        <div>
          <dt>Writes queued</dt>
          <dd>{show(data.writer.queued)}</dd>
        </div>
        <div>
          <dt>Resident</dt>
          <dd>{show(Math.round(data.memory.rssBytes / 1048576))} MiB</dd>
        </div>
        <div>
          <dt>JS heap</dt>
          <dd>{show(Math.round(data.memory.heapUsedBytes / 1048576))} MiB</dd>
        </div>
      </dl>
      <Incidents incidents={data.incidents} />
      <Latencies data={data} />
      <h3>Current counts and totals since startup</h3>
      {Object.entries(groups).map(([group, values]) => (
        <details key={group}>
          <summary>{group}</summary>
          <dl className="hp-counts">
            {Object.entries(values).map(([key, value]) => (
              <div key={key}>
                <dt>{key.replace(/([A-Z])/g, " $1").toLowerCase()}</dt>
                <dd>{show(value)}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
      <p>
        Model stream gaps are between SDK events, not a measurement of network latency. Event stalls count socket
        backpressure, not lost updates.
      </p>
    </>
  );
}

function useSnapshot(lost: boolean) {
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<PerformanceSnapshot>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (lost) return;
    const request = new AbortController();
    setLoading(true);
    setError("");
    const timeout = AbortSignal.timeout(10000);
    performanceSnapshot(AbortSignal.any([request.signal, timeout])).then(
      (value) => {
        if (!request.signal.aborted) {
          setData(value);
          setLoading(false);
        }
      },
      () => {
        if (!request.signal.aborted) {
          setError(
            timeout.aborted ? "Performance request timed out. Try again." : "Performance unavailable on this host.",
          );
          setLoading(false);
        }
      },
    );
    return () => request.abort();
  }, [lost, revision]);
  return { data, loading, error: lost ? "" : error, refresh: () => setRevision((n) => n + 1) };
}

function Snapshot({ lost }: { lost: boolean }) {
  const { data, loading, error, refresh } = useSnapshot(lost);
  const status = lost ? "Host disconnected. " : loading && "Reading host… ";
  return (
    <div className="host-performance">
      <div className="hp-heading">
        <button
          className="btn"
          disabled={lost}
          aria-disabled={loading || undefined}
          onClick={() => {
            if (!loading) refresh();
          }}
        >
          {error ? "Retry performance" : "Update performance"}
        </button>
        <span role="status" className="usage-muted">
          {status}
          {data && (
            <>
              {status || error ? "Last snapshot" : "Snapshot"} {new Date(data.asOf).toLocaleString()}
            </>
          )}
        </span>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && <Readings data={data} />}
    </div>
  );
}

export const HostPerformance = memo(function HostPerformance({ lost }: { lost: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="usage-notes" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Host performance</summary>
      {open && <Snapshot lost={lost} />}
    </details>
  );
});
