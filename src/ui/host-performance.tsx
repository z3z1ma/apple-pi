import { useEffect, useState } from "react";
import { performanceSnapshot, type PerformanceSnapshot } from "./api.ts";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const show = (n: number) => number.format(n);

function Timings({ title, sample }: { title: string; sample: PerformanceSnapshot["current"] }) {
  const rows = [
    { category: "Event loop delay", ...sample.loop, errors: null, aborted: null },
    { category: "Garbage collection", ...sample.gc, errors: null, aborted: null },
    ...sample.http.map((row) => ({ ...row, category: `HTTP · ${row.category}` })),
  ];
  return (
    <section>
      <div className="usage-section-heading">
        <h3>
          {title} · {show(Math.round(sample.elapsedMs / 1000))} s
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
            {rows.map((row) => (
              <tr key={row.category}>
                <th scope="row">{row.category}</th>
                <td>{show(row.count)}</td>
                {[row.p95Ms, row.p99Ms, row.maxMs].map((value, index) => (
                  <td key={index}>{row.count ? show(value) : "—"}</td>
                ))}
                <td>{row.errors ?? "—"}</td>
                <td>{row.aborted ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Incident = PerformanceSnapshot["incidents"][number];
const milliseconds = (value: number | null) => (value === null ? "—" : `${show(value)} ms`);

function IncidentWindow({ label, sample }: { label: string; sample: Incident["during"] }) {
  return (
    <p>
      <strong>
        {label} ({milliseconds(sample.elapsedMs)})
      </strong>{" "}
      · Peak loop delay {milliseconds(sample.loopMaxMs)} · GC {milliseconds(sample.gcMs)}
      <br />
      Readers: {show(sample.reports.completed)} completed · {milliseconds(sample.reports.waitMs)} waiting ·{" "}
      {milliseconds(sample.reports.runMs)} running
      <br />
      Writer: {show(sample.writer.completed)} completed · {milliseconds(sample.writer.waitMs)} waiting ·{" "}
      {milliseconds(sample.writer.commitMs)} committing
    </p>
  );
}

function Incidents({ incidents }: { incidents: Incident[] }) {
  if (!incidents?.length) return null;
  return (
    <section>
      <h3>Recent stream failures</h3>
      <p>
        Up to 16 SDK errors, newest first. Compare host-wide totals across adjacent five-second intervals. Concurrent
        jobs overlap; timing alone does not identify the cause.
      </p>
      {incidents.map((entry, index) => (
        <details key={`${entry.at}-${index}`}>
          <summary>
            {new Date(entry.at).toLocaleString()} · {entry.kind === "disconnect" ? "Disconnect" : "Provider error"} ·
            SDK gap {milliseconds(entry.gapMs)}
          </summary>
          <p>
            At failure: {entry.reports.running} reader jobs running, {entry.reports.queued} queued ·{" "}
            {entry.writer.running} writes running, {entry.writer.queued} queued.
          </p>
          {entry.previous && <IncidentWindow label="Before" sample={entry.previous} />}
          <IncidentWindow
            label={entry.complete ? "Failure interval" : "Failure interval so far"}
            sample={entry.during}
          />
        </details>
      ))}
    </section>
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
      <p>
        As of {new Date(data.asOf).toLocaleTimeString()} · {show(Math.round(data.memory.rssBytes / 1048576))} MiB
        resident · {show(Math.round(data.memory.heapUsedBytes / 1048576))} MiB JS heap
      </p>
      <Timings title="Current window" sample={data.current} />
      {data.previous && <Timings title="Previous window" sample={data.previous} />}
      <p>
        Windows reset about once a minute. Loop delay is time beyond the {data.cadenceMs} ms sampling interval. HTTP
        measures completed responses, excluding dedicated streams.
      </p>
      <Incidents incidents={data.incidents} />
      <h3>Current counts and totals since startup</h3>
      {Object.entries(groups).map(([group, values]) => (
        <details key={group}>
          <summary>{group}</summary>
          <dl>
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

function Snapshot({ lost }: { lost: boolean }) {
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<PerformanceSnapshot>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (lost) return;
    const request = new AbortController();
    setLoading(true);
    setError("");
    performanceSnapshot(request.signal).then(
      (value) => {
        if (!request.signal.aborted) {
          setData(value);
          setLoading(false);
        }
      },
      () => {
        if (!request.signal.aborted) {
          setError("Performance unavailable on this host.");
          setLoading(false);
        }
      },
    );
    return () => request.abort();
  }, [lost, revision]);
  return (
    <div className="host-performance">
      <button className="btn" disabled={lost || loading} onClick={() => setRevision((n) => n + 1)}>
        Update performance
      </button>
      {lost ? <p>Host disconnected</p> : error ? <p role="alert">{error}</p> : loading && <p>Reading host…</p>}
      {data && <Readings data={data} />}
    </div>
  );
}

export function HostPerformance({ lost }: { lost: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="usage-notes" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Host performance</summary>
      {open && <Snapshot lost={lost} />}
    </details>
  );
}
