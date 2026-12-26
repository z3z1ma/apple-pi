import { useEffect, useState } from "react";
import { changeTrust, instrumentTrust, type HostState, type TaskInfo } from "./api.ts";
import { session } from "./identity.ts";

type Place = HostState["views"][number];
type Approval = Awaited<ReturnType<typeof instrumentTrust>>[number];

// Fetch on admission even when the rail has already loaded its badges. The host stream
// invalidates these personal records without broadcasting them to other viewers.
function useTrustRecords(state: HostState | undefined) {
  const version = session()?.person.role === "owner" ? state?.trustRevision : undefined;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ version: number; records: Map<string, Approval> | null }>();
  useEffect(() => {
    if (version === undefined) return;
    let active = true;
    instrumentTrust().then(
      (rows) => {
        if (active) setResult({ version, records: new Map(rows.map((row) => [row.path, row])) });
      },
      () => {
        if (active) setResult({ version, records: null });
      },
    );
    return () => {
      active = false;
    };
  }, [version, attempt]);
  return {
    records: version === undefined ? null : result?.records,
    pending: version !== undefined && version !== result?.version,
    retry: () => setAttempt((n) => n + 1),
  };
}
export function instrumentOwner(state: HostState | undefined, agent: string | null, task: TaskInfo | null) {
  if (task) return JSON.stringify([task.id, task.created_by]);
  return agent ? state?.trajectories.find((t) => t.name === agent)?.id : "workspace";
}
function forget(record: Approval) {
  return changeTrust({ path: record.path, expected: record.id, trust: null });
}
export function useViewTrust(
  state: HostState | undefined,
  path: string,
  revision: string,
  agent: string | null,
  task: TaskInfo | null,
) {
  const { records, pending, retry } = useTrustRecords(state);
  const owner = instrumentOwner(state, agent, task);
  const prior = records?.get(path);
  const current = prior && prior.revision === revision && prior.owner === owner ? prior : null;
  return {
    current,
    prior,
    pending,
    unavailable: records === null,
    retry,
    available: !!records && !!owner,
    save: (direct: boolean) =>
      changeTrust({
        path,
        expected: prior?.id ?? null,
        trust: { revision, owner: owner!, direct, ...(task ? { task: task.id } : {}) },
      }),
    forget: () => forget(prior!),
  };
}
export function useLibraryTrust(state: HostState | undefined) {
  const { records } = useTrustRecords(state);
  return {
    saved(v: Place) {
      const record = records?.get(v.path);
      if (!record) return;
      return record.revision === v.revision && record.owner === v.trajectory ? "Trusted" : "Changed";
    },
    forget: (v: Place) => forget(records!.get(v.path)!),
  };
}
