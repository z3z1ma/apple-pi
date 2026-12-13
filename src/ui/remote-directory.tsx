import { networkPeer } from "./network-scope.ts";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { NetworkDirectory, Peer } from "../core/network.ts";
import { request } from "./api.ts";

export const machineName = ({ host, user }: Peer) => `${user}@${host}`;

function sameMachine(a: Peer, b: Peer) {
  return a.id === b.id && a.owner === b.owner && a.user === b.user && a.host === b.host;
}

// Keep this tab's last known owned rows available for orientation and copying
// links across a disconnect. Never retain a collaborator's grant or substitute
// old data for an online machine (even if its new roster is empty).
function preserveOffline(next: NetworkDirectory, previous?: NetworkDirectory): NetworkDirectory {
  if (networkPeer) return { ...next, peers: [] };
  if (!previous || !sameMachine(previous.self, next.self)) return next;
  const peers = new Map(next.peers.map((p) => [p.id, p]));
  for (const p of previous.peers) {
    const live = peers.get(p.id);
    if (p.owner !== next.self.owner || live?.online) continue;
    if (live && !sameMachine(p, live)) continue;
    peers.set(p.id, { ...p, online: false });
  }
  return { ...next, peers: [...peers.values()] };
}

// One directory per app, shared by the roster, picker, sharing controls and open record.
// Abort the old request on a refresh so it can't overwrite a more recent sharing change.
function useSnapshot(enabled: boolean) {
  const [data, setData] = useState<NetworkDirectory>();
  const [error, setError] = useState("");
  const [revision, change] = useState(0);
  const refresh = useCallback(() => change((n) => n + 1), []);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function poll() {
      try {
        const response = await request("/api/network", { signal });
        if (!response.ok) throw new Error(`Directory unavailable (${response.status}).`);
        const snapshot: NetworkDirectory | null = await response.json();
        if (signal.aborted) return;
        setData((before) => (snapshot ? preserveOffline(snapshot, before) : undefined));
        setError(snapshot ? "" : "Network is not configured.");
      } catch (reason) {
        if (signal.aborted) return;
        setError(String(reason));
      }
      timer = window.setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [revision, enabled]);
  return { data, error: enabled ? error : "Disconnected", refresh };
}
const Directory = createContext<ReturnType<typeof useSnapshot>>({ data: undefined, error: "", refresh: () => {} });
export const useDirectory = () => useContext(Directory);
export function RemoteDirectory({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const snapshot = useSnapshot(enabled);
  return <Directory.Provider value={snapshot}>{children}</Directory.Provider>;
}
