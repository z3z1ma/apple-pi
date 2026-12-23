import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { watchOwners, type HostState } from "./api.ts";
import { PendingOwnerSnapshots, needsOf, useDeferredNeeds, type Need, type Tiers } from "./attention.ts";
import { Live } from "./facts.ts";
import { trackAttention } from "./notification-events.ts";
import { playNotificationSound } from "./notification-sounds.ts";
import { useRailOrder } from "./rail-drag.ts";
import { useRemoteTiers } from "./remote-attention.ts";
import { useDirectory } from "./remote-directory.tsx";
import { pane } from "./pane.ts";
import type { StreamIssue } from "./machine-health.ts";
import { networkPeer } from "./network-scope.ts";

export interface OwnerSnapshot {
  state: HostState;
  needs: Need[];
  deferred: Set<string>;
  tiers: Tiers;
  order: ReturnType<typeof useRailOrder>;
  live: boolean;
}
const Issues = createContext<ReadonlyMap<string, StreamIssue>>(new Map());
export const useOwnerIssues = () => useContext(Issues);
const Owners = createContext<ReadonlyMap<string, OwnerSnapshot>>(new Map());
export const useOwners = () => useContext(Owners);
type Machine = Pick<OwnerSnapshot, "state" | "live">;
type Update = (id: string, snapshot?: OwnerSnapshot) => void;

function useOwnerStates(query: string) {
  const [issues, setIssues] = useState(new Map<string, StreamIssue>());
  const [machines, setMachines] = useState(new Map<string, Machine>());
  useEffect(() => {
    const controller = new AbortController();
    if (!query) return;
    void watchOwners(
      query,
      (id, state, issue) => {
        setIssues((before) => {
          if (before.get(id) === issue) return before;
          const next = new Map(before);
          if (issue) next.set(id, issue);
          else next.delete(id);
          return next;
        });
        setMachines((previous) => {
          const latest = state ?? previous.get(id)?.state;
          return latest ? new Map(previous).set(id, { state: latest, live: !!state }) : previous;
        });
      },
      controller.signal,
    );
    return () => {
      controller.abort();
      setMachines(new Map());
      setIssues(new Map());
    };
  }, [query]);
  return { machines, issues };
}

function Observer({ id, machine, report }: { id: string; machine: Machine; report: Update }) {
  const { state, live } = machine;
  const needs = useMemo(() => needsOf(state), [state]);
  const deferred = useDeferredNeeds(needs, id);
  const order = useRailOrder(id);
  const tiers = useRemoteTiers(id, state, needs);
  const attention = useMemo(() => trackAttention(() => void playNotificationSound()), [id]);
  useEffect(() => attention(state), [state, attention]);
  useLayoutEffect(() => {
    report(id, { state, live, tiers, order, needs, deferred });
  }, [state, live, tiers, order, needs, deferred, id, report]);
  useLayoutEffect(() => () => report(id), [id, report]);
  return null;
}

export function OwnerSnapshots({ children }: { children: ReactNode }) {
  const { data, enabled } = useDirectory();
  const ids =
    !networkPeer && !pane && data?.online && enabled
      ? data.peers
          .filter((p) => p.owner === data.self.owner && p.online)
          .map((p) => p.id)
          .sort()
      : [];
  const query = new URLSearchParams(ids.map((id) => ["peer", id])).toString();
  const { machines, issues } = useOwnerStates(query);
  const [snapshots, setSnapshots] = useState(new Map<string, OwnerSnapshot>());
  const report = useMemo<Update>(
    () => (id, snapshot) =>
      setSnapshots((before) => {
        const next = new Map(before);
        if (snapshot) next.set(id, snapshot);
        else next.delete(id);
        return next;
      }),
    [],
  );
  // A missing snapshot is transitional only for a still-authorized, online
  // peer with no stream error. Never retain actions or expose stale needs.
  const waiting = new Set(ids.filter((id) => !snapshots.has(id) && !issues.has(id)));
  return (
    <Issues.Provider value={issues}>
      <Owners.Provider value={snapshots}>
        {ids.map((id) => {
          const machine = machines.get(id);
          return (
            machine && (
              <Live.Provider key={id} value={machine.live}>
                <Observer id={id} machine={machine} report={report} />
              </Live.Provider>
            )
          );
        })}
        <PendingOwnerSnapshots.Provider value={waiting}>{children}</PendingOwnerSnapshots.Provider>
      </Owners.Provider>
    </Issues.Provider>
  );
}
