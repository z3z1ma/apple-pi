import { networkPeer } from "./network-scope.ts";
import { machineHealth } from "./machine-health.ts";
import { networkTarget } from "./network-routes.ts";
import { machineName, useMachineDirectory } from "./remote-directory.tsx";
import { openSplit, paths, place } from "./route.ts";
import { useOwnerIssues } from "./owner-snapshots.tsx";

const routeKey = (peer: string | null) => `apple-pi:machine-route:${peer ?? ""}`;

// Only restore a workspace path. Never trust storage with an origin, launch
// fragment or machine choice; the button supplies the destination each time.
function lastRoute(peer: string | null) {
  try {
    sessionStorage.setItem(routeKey(networkPeer), location.pathname + location.search);
    const raw = sessionStorage.getItem(routeKey(peer));
    if (!raw) return;
    const url = new URL(raw, location.origin);
    if (url.origin !== location.origin || raw !== url.pathname + url.search) return;
    const route = place(url.pathname);
    if (route.view === "nucleus" && !route.name && !["/", "/nucleus"].includes(url.pathname)) return;
    if (url.searchParams.get("network") === peer) return url;
  } catch {
    // A full store or malformed return address shouldn't prevent switching.
  }
  return;
}

// A fresh document pins every request, continuation and split to one machine.
// Native navigation also honors the editors' unsaved-change guards.
export function switchMachine(peer: string | null) {
  const saved = lastRoute(peer);
  const here = place();
  const inline =
    !networkPeer && here.view === "network" && here.address.split("/")[0] === peer
      ? networkTarget(here.address, new URLSearchParams(location.search))
      : null;
  const next = inline ? new URL(inline, location.origin) : (saved ?? new URL("/", location.origin));
  next.searchParams.delete("networkNew");
  if (peer) next.searchParams.set("network", peer);
  else next.searchParams.delete("network");
  location.assign(next.href);
}

function selectedMachine(data: ReturnType<typeof useMachineDirectory>["data"]) {
  return networkPeer ? data?.peers.find((p) => p.id === networkPeer) : data?.self;
}

export function MachineSwitch({ live, hostname }: { live: boolean; hostname: string }) {
  const { data, error, refresh } = useMachineDirectory();
  const issues = useOwnerIssues();
  const others = data?.peers.filter((p) => p.owner === data.self.owner && p.id !== networkPeer);
  const current = selectedMachine(data);
  return (
    <section className="host-switch" aria-label="Switch workspace machine">
      <strong>Workspace machine</strong>
      <div className="machine-list">
        <button aria-current="true" disabled>
          <strong>{networkPeer ?? "Local"}</strong>
          <span>{current ? machineName(current) : hostname}</span>
          <span>{live ? "Current" : "Offline"}</span>
        </button>
        {networkPeer && (
          <button onClick={() => switchMachine(null)}>
            <strong>Local</strong>
            <span>{data ? machineName(data.self) : "This computer"}</span>
            <span>Switch</span>
          </button>
        )}
        {others?.map((peer) => {
          const health = machineHealth(peer, !!data?.online, !!error, undefined, issues.get(peer.id));
          const disabled = !!error || !health.connected;
          return (
            <div className="machine-choice" key={peer.id}>
              <button disabled={disabled} onClick={() => switchMachine(peer.id)}>
                <strong>{peer.id}</strong>
                <span>{machineName(peer)}</span>
                <span>{health.status}</span>
              </button>
              {!networkPeer && (
                <button
                  className="machine-split"
                  title={`Open ${peer.id} in split`}
                  aria-label={`Open ${peer.id} in split`}
                  disabled={disabled}
                  onClick={(event) => {
                    event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
                    openSplit(paths.remote(peer.id));
                  }}
                >
                  Split
                </button>
              )}
            </div>
          );
        })}
      </div>
      <MachineListStatus data={data} error={error} refresh={refresh} />
    </section>
  );
}

function MachineListStatus({
  data,
  error,
  refresh,
}: Pick<ReturnType<typeof useMachineDirectory>, "data" | "error" | "refresh">) {
  return error || data?.online === false ? (
    <span role="status">
      Machine list unavailable.{" "}
      <button className="link" onClick={refresh}>
        Retry
      </button>
    </span>
  ) : (
    !data && <span role="status">Finding machines…</span>
  );
}
