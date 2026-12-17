import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { HostState } from "./api.ts";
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
export function startRemote(host: string) {
  go(`${paths.remote(host)}?new=${crypto.randomUUID()}`);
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
