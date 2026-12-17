import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { operationPath } from "../core/operation-names.ts";
import { request } from "./api.ts";
import { HostPerformance } from "./host-performance.tsx";
import { networkPeer } from "./network-scope.ts";

type Mux = import("../core/network.ts").MuxStats;
type Report = {
  relay: {
    state: string;
    transport?: string;
    lastFailure?: { reason: string; at: string };
    mux?: Mux;
  };
  peers: {
    id: string;
    application: string;
    connectedAt: string;
    directory: { available: boolean; elapsedMs: number; at: string } | null;
    ownerStream: { status: string; since: string } | null;
    incoming: number;
    outgoing: number;
    queuedBytes: number;
  }[];
};

function laneSummary(lane: Mux["primary"]) {
  const rtt = lane.lastRttMs === null ? "No RTT sample" : `${lane.lastRttMs.toFixed(1)} ms RTT`;
  return `${rtt} · ${lane.bufferedBytes.toLocaleString()} B buffered · ${lane.maxDispatchMs} ms peak dispatch`;
}
const time = (stamp: string) => new Date(stamp).toLocaleString();
function details(peer: Report["peers"][number]): [string, string][] {
  const { directory, ownerStream } = peer;
  return [
    ["Session", `Connected since ${time(peer.connectedAt)}`],
    ["Application", peer.application],
    [
      "Last directory read",
      directory
        ? `${directory.available ? "OK" : "Failed"} · ${directory.elapsedMs} ms · ${time(directory.at)}`
        : "No sample",
    ],
    ["Workspace stream", ownerStream ? `${ownerStream.status} since ${time(ownerStream.since)}` : "Not subscribed"],
    ["Active calls", `${peer.incoming} in · ${peer.outgoing} out · ${peer.queuedBytes.toLocaleString()} B queued`],
  ];
}
function Summary({ report, id }: { report: Report; id: string | undefined }) {
  const { relay } = report;
  const { mux, lastFailure } = relay;
  const peer = report.peers.find((p) => p.id === id);
  const rows: [string, string][] = [["Relay", [relay.transport, relay.state].filter(Boolean).join(" · ")]];
  if (mux) {
    rows.push(["Primary", laneSummary(mux.primary)], ["Reconnects", String(mux.reconnects)]);
    if (mux.bulk) rows.push(["Bulk", laneSummary(mux.secondary)]);
  }
  if (lastFailure) rows.push(["Last relay failure", `${lastFailure.reason} · ${time(lastFailure.at)}`]);
  if (peer) rows.push(...details(peer));
  else if (id) rows.push(["Session", "No authenticated connection"]);
  return (
    <>
      <dl className="network-readings">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>Transport and stream counters</summary>
        <pre>{JSON.stringify({ relay, peer }, null, 2)}</pre>
      </details>
    </>
  );
}

// Read only on demand, not on every roster refresh. The HTTP operation takes
// a local snapshot; opening diagnostics never starts peer traffic.
function Diagnostics({ id, status, close }: { id: string | undefined; status: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [revision, refresh] = useState(0);
  const [report, show] = useState<Report | null>();
  useLayoutEffect(() => ref.current!.showModal(), []);
  useEffect(() => {
    const controller = new AbortController();
    show(undefined);
    void request(operationPath("network"), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: "{}",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    })
      .then(async (response) => {
        const data = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) show(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) show(null);
      });
    return () => controller.abort();
  }, [revision]);
  return createPortal(
    <dialog ref={ref} className="network-diagnostics" aria-label="Network diagnostics" onClose={close}>
      <div className="form">
        <h2>Network · {id ?? "This machine"}</h2>
        <p>{id && `Browser: ${status}. `}Counters are from this machine, not a new peer probe.</p>
        {report ? (
          <Summary report={report} id={id} />
        ) : (
          <p role="status">{report === null ? "Diagnostics unavailable." : "Reading local counters…"}</p>
        )}
        <HostPerformance lost={false} />
        <footer className="row">
          <button className="btn" disabled={report === undefined} onClick={() => refresh((n) => n + 1)}>
            Refresh
          </button>
          <button className="btn" onClick={() => ref.current?.close()}>
            Close
          </button>
        </footer>
      </div>
    </dialog>,
    document.body,
  );
}

export function MachineStatus({
  id,
  status,
  connected,
}: {
  id: string | undefined;
  status: string;
  connected: boolean;
}) {
  const [open, setOpen] = useState(false);
  const label = <span className="rail-label">{status}</span>;
  if (networkPeer)
    return (
      <span className="machine-status" data-online={connected}>
        {label}
      </span>
    );
  return (
    <>
      <button
        className="machine-status"
        data-online={connected}
        data-status={status}
        title="Inspect network and stream health"
        aria-label={`Network diagnostics for ${id ?? "this machine"} · ${status}`}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {open && <Diagnostics id={id} status={status} close={() => setOpen(false)} />}
    </>
  );
}
