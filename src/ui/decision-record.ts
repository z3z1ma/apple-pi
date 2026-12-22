import { useEffect, useState } from "react";
import {
  decisionDetail,
  type DecisionDetail,
  type DecisionHistoryRow,
  type DecisionType,
  type HostState,
} from "./api.ts";
import { consultationTerminal } from "../core/consultation.ts";

function activeDetail(state: HostState | undefined, type: DecisionType, id: number): DecisionDetail | undefined {
  if (type === "elicitation") {
    const record = state?.elicitations?.find((e) => e.id === id);
    if (record) return { type, record };
  } else {
    const record = state?.consultations?.find((c) => c.id === id);
    if (record) return { type, record };
  }
  return undefined;
}

function detailRow(detail: DecisionDetail): DecisionHistoryRow & { dismissed: boolean } {
  if (detail.type === "elicitation") {
    const e = detail.record;
    return {
      type: detail.type,
      id: e.id,
      dismissed: !!e.dismissed,
      targetPerson: e.targetPerson,
      resolvedBy: e.resolvedBy,
      requester: e.requester,
      requesterId: e.requesterId,
      title: e.spec.title,
      revision: revisionOf(e),
      contributionCount: e.room?.contributions.length ?? e.contributionCount ?? 0,
      status: e.status,
      task: e.task,
      createdAt: e.createdAt,
      resolvedAt: e.resolvedAt,
    };
  }
  const c = detail.record;
  return {
    type: detail.type,
    id: c.id,
    dismissed: !!c.dismissed,
    targetPerson: c.targetPerson,
    resolvedBy: c.resolvedBy,
    requester: c.requester,
    requesterId: c.requesterId,
    title: c.title,
    status: consultationTerminal(c.phase) ? (c.phase as "complete" | "cancelled") : "pending",
    phase: c.phase,
    task: c.task,
    createdAt: c.createdAt,
    resolvedAt: c.resolvedAt,
  };
}

// Reconcile mounted copies after checking a lost receipt, even if the stream lags.
const updates = new EventTarget();
export function reconcileDecision(detail: DecisionDetail) {
  updates.dispatchEvent(new CustomEvent(`${detail.type}:${detail.record.id}`, { detail }));
}

function useRemoteDecision(
  type: DecisionType,
  id: number,
  needed: boolean,
  revision: number | undefined,
  setRemote: (detail: DecisionDetail) => void,
) {
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const key = `${type}:${id}`;
    const abort = new AbortController();
    const reconcile = (event: Event) => {
      abort.abort();
      setError("");
      setRemote((event as CustomEvent<DecisionDetail>).detail);
    };
    updates.addEventListener(key, reconcile);
    const cleanup = () => {
      updates.removeEventListener(key, reconcile);
      abort.abort();
    };
    if (!needed) return cleanup;
    setError("");
    void decisionDetail(type, id, abort.signal).then(
      (detail) => {
        if (!abort.signal.aborted) setRemote(detail);
      },
      (failure: unknown) => {
        if (!abort.signal.aborted) setError(String(failure));
      },
    );
    return cleanup;
  }, [needed, type, id, revision, attempt]);
  return { error, retry: () => setAttempt((n) => n + 1) };
}

function readWhileCollapsed(
  remote: DecisionDetail | undefined,
  lastLive: DecisionDetail | undefined,
  summary: DecisionHistoryRow | undefined,
) {
  if (remote && detailRow(remote).status !== "pending") return false;
  return !summary || !!lastLive || summary.status === "pending";
}

function updatedRow(detail: DecisionDetail, summary: DecisionHistoryRow | undefined, active?: DecisionDetail) {
  const row = detailRow(detail);
  // While collapsed, the active row can have newer counts than the last opened room.
  if (active?.type === "elicitation")
    row.contributionCount = Math.max(row.contributionCount ?? 0, active.record.contributionCount ?? 0);
  return { ...row, updateCount: Math.max(detail.updates?.length ?? 0, summary?.updateCount ?? 0) };
}

function revisionOf(record: { revision?: number }) {
  return record.revision ?? 1;
}

function settledConsultation(detail?: DecisionDetail) {
  return detail?.type === "consultation" && consultationTerminal(detail.record.phase);
}

// An active summary never includes the room. Prefer a matching fetched detail, but
// never show earlier advice while the new revision is loading, even for one render.
function currentDetail(active?: DecisionDetail, remote?: DecisionDetail, lastLive?: DecisionDetail) {
  if (settledConsultation(remote)) return remote;
  const live = active ?? lastLive;
  if (live?.type !== "elicitation") return active ?? remote ?? lastLive;
  if (remote?.type !== "elicitation") return live;
  return revisionOf(live.record) > revisionOf(remote.record) ? live : remote;
}

// A permalink may change before the next effect runs. Never pair its header or
// controls with a previously fetched record from another decision.
function matching(detail: DecisionDetail | undefined, type: DecisionType, id: number) {
  return detail?.type === type && detail.record.id === id ? detail : undefined;
}

// Live records arrive through the compact state stream. Closed cards with a summary don't read full bodies.
// On settlement the live record leaves that stream; read once to get the authoritative result, even collapsed.
export function useDecisionRecord(
  type: DecisionType,
  id: number,
  state: HostState | undefined,
  summary: DecisionHistoryRow | undefined,
  open: boolean,
) {
  const active = activeDetail(state, type, id);
  const [fetched, setRemote] = useState<DecisionDetail>();
  const [previous, setLastLive] = useState<DecisionDetail>();
  const remote = matching(fetched, type, id);
  const lastLive = matching(previous, type, id);
  useEffect(() => {
    if (active) setLastLive(active);
  }, [active?.record]);
  const needed = active ? open && type === "elicitation" : open || readWhileCollapsed(remote, lastLive, summary);
  const read = useRemoteDecision(type, id, needed, state?.decisionRevision, setRemote);
  const detail = currentDetail(active, remote, lastLive);
  const row = detail ? updatedRow(detail, summary, active) : summary;
  return { detail, row, ...read };
}
