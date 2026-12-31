import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { showRefusal, type HostState } from "./api.ts";
import { personalKey } from "./identity.ts";
import { networkPeer } from "./network-scope.ts";
import { machineHealth } from "./machine-health.ts";
import { useOwnerIssues } from "./owner-snapshots.tsx";
import { machineName, useDirectory } from "./remote-directory.tsx";
import { go, paths } from "./route.ts";
import "./remote-start.css";

const OPEN = "apple-pi:choose-machine";
export function chooseMachine(local: () => void) {
  if (networkPeer) return local();
  dispatchEvent(new CustomEvent(OPEN, { detail: local }));
}
// Keep folder paths out of browser history and copied links. Resolve the
// opaque request in the initiating document (its viewer may differ from the
// peer's), retaining recent Back entries and independent split-pane visits.
const folderKey = (host: string) => personalKey("apple-pi:new-agent-folders", host);
function requests(host: string): { id: string; cwd: string }[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(folderKey(host)) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}
export function requestedFolder(host: string, id: string) {
  const cwd = requests(host).find((request) => request?.id === id)?.cwd;
  return typeof cwd === "string" && cwd.startsWith("/") ? cwd : undefined;
}
export function startRemote(host: string, cwd?: string) {
  const id = (cwd === undefined ? "" : "folder-") + crypto.randomUUID();
  if (cwd !== undefined) {
    try {
      sessionStorage.setItem(folderKey(host), JSON.stringify([{ id, cwd }, ...requests(host)].slice(0, 20)));
    } catch {
      return showRefusal("This tab couldn’t save the selected folder. Free up tab storage and try again.");
    }
  }
  go(`${paths.remote(host)}?new=${id}`);
}

function PickerStatus({ empty }: { empty: boolean }) {
  const { data, error, refresh } = useDirectory();
  return error || data?.online === false ? (
    <p role="alert">
      {error && data?.online ? "Directory unavailable." : "Network unavailable."}{" "}
      <button className="link" onClick={refresh}>
        Retry
      </button>
    </p>
  ) : !data ? (
    <p role="status">Finding machines…</p>
  ) : (
    empty && <p>No other machines of yours are connected.</p>
  );
}

export function MachineDialog({ state }: { state: HostState | undefined }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [local, choose] = useState<() => void>();
  const { data, error, enabled } = useDirectory();
  const issues = useOwnerIssues();
  useEffect(() => {
    const open = (e: Event) => choose(() => (e as CustomEvent<() => void>).detail);
    addEventListener(OPEN, open);
    return () => removeEventListener(OPEN, open);
  }, []);
  useLayoutEffect(() => {
    if (local) dialog.current?.showModal();
  }, [local]);
  if (!local || !state?.network) return null;
  const close = () => {
    dialog.current?.close();
    choose(undefined);
  };
  const mine = data?.peers.filter((p) => p.owner === data.self.owner);
  return (
    <dialog className="machine-dialog" aria-label="New agent" ref={dialog} onCancel={close}>
      <div className="form">
        <h2>New agent</h2>
        <p>Which machine should run this agent?</p>
        <div className="machine-list">
          <button
            onClick={() => {
              close();
              local();
            }}
          >
            <strong>This machine</strong>
            <span>{data ? machineName(data.self) : state.host.hostname}</span>
            <span>Local</span>
          </button>
          {mine?.map((peer) => {
            const health = machineHealth(peer, !!data?.online, !!error, undefined, issues.get(peer.id));
            return (
              <button
                key={peer.id}
                disabled={!enabled || !health.connected}
                onClick={() => {
                  close();
                  startRemote(peer.id);
                }}
              >
                <strong>{machineName(peer)}</strong>
                <span>{peer.id}</span>
                <span>{health.status}</span>
              </button>
            );
          })}
        </div>
        <PickerStatus empty={!mine?.length} />
        <footer className="row">
          <button className="btn" onClick={close}>
            Cancel
          </button>
        </footer>
      </div>
    </dialog>
  );
}
