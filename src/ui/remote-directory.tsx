import { networkPeer } from "./network-scope.ts";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { readable, type NetworkDirectory, type Peer } from "../core/network.ts";
import { mergeDirectory } from "./machine-health.ts";
import { launchDirectory, request } from "./api.ts";

export const machineName = ({ host, user }: Peer) => `${user}@${host}`;

// One directory per app, shared by the roster, picker, sharing controls and open record.
// Abort the old request on a refresh so it can't overwrite a more recent sharing change.
function useSnapshot(enabled: boolean, launch = false) {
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
        const timeout = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
        const response = await (launch ? launchDirectory(timeout) : request("/api/network", { signal: timeout }));
        if (!response.ok) throw new Error(`Directory unavailable (${response.status}).`);
        const snapshot: NetworkDirectory | null = await response.json();
        if (signal.aborted) return;
        setData((before) =>
          snapshot ? mergeDirectory(networkPeer && !launch ? { ...snapshot, peers: [] } : snapshot, before) : undefined,
        );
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
  }, [revision, enabled, launch]);
  // Streaming previews re-render the shell, not the directory or its subscribers.
  return useMemo(
    () => ({ data, enabled, error: enabled ? error : "Disconnected", refresh }),
    [data, enabled, error, refresh],
  );
}
const Directory = createContext<ReturnType<typeof useSnapshot>>({
  data: undefined,
  enabled: false,
  error: "",
  refresh: () => {},
});
export const useDirectory = () => useContext(Directory);
export function RemoteDirectory({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const snapshot = useSnapshot(enabled);
  return <Directory.Provider value={snapshot}>{children}</Directory.Provider>;
}

// Never put the launch directory in the selected machine's context. In particular,
// its agents must not appear in the rail, search, sharing controls or composer.
export function useMachineDirectory() {
  const local = useDirectory();
  const launch = useSnapshot(!!networkPeer, true);
  return networkPeer ? launch : local;
}

export function readableChat(id: string | undefined, { data, error }: ReturnType<typeof useDirectory>) {
  if (!id || !data || error) return;
  const agent = data.agents.find((item) => item.id === id);
  if (!agent) return;
  const rules = data.sharing?.rules.filter((rule) => rule.agent === id) ?? [];
  if (!readable(agent.visibility) && !rules.some((rule) => readable(rule.visibility))) return;
  return { agent, rules, self: data.self };
}
