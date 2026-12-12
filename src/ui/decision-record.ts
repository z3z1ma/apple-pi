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

function detailRow(detail: DecisionDetail): DecisionHistoryRow {
  if (detail.type === "elicitation") {
    const e = detail.record;
    return {
      type: detail.type,
      id: e.id,
      targetPerson: e.targetPerson,
      resolvedBy: e.resolvedBy,
      title: e.spec.title,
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
    targetPerson: c.targetPerson,
    resolvedBy: c.resolvedBy,
    title: c.title,
    status: consultationTerminal(c.phase) ? (c.phase as "complete" | "cancelled") : "pending",
    phase: c.phase,
    task: c.task,
    createdAt: c.createdAt,
    resolvedAt: c.resolvedAt,
  };
}

function useRemoteDecision(
  type: DecisionType,
  id: number,
  needed: boolean,
  revision: number | undefined,
  remote: DecisionDetail | undefined,
  setRemote: (detail: DecisionDetail) => void,
) {
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!needed || (remote && detailRow(remote).status !== "pending")) return;
    const abort = new AbortController();
    setError("");
    void decisionDetail(type, id, abort.signal).then(
      (detail) => {
        if (!abort.signal.aborted) setRemote(detail);
      },
      (failure: unknown) => {
        if (!abort.signal.aborted) setError(String(failure));
      },
    );
    return () => abort.abort();
  }, [needed, type, id, revision, attempt]);
  return { error, retry: () => setAttempt((n) => n + 1) };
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
  const [remote, setRemote] = useState<DecisionDetail>();
  const [lastLive, setLastLive] = useState<DecisionDetail>();
  useEffect(() => {
    if (active) setLastLive(active);
  }, [active?.record]);
  const needed = !active && (open || !summary || !!lastLive || summary.status === "pending");
  const read = useRemoteDecision(type, id, needed, state?.decisionRevision, remote, setRemote);
  const detail = active ?? remote ?? lastLive;
  return { detail, row: detail ? detailRow(detail) : summary, ...read };
}
