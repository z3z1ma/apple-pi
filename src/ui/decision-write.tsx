import type { Consultation } from "../core/consultation.ts";
import type { DecisionFeedback, Elicitation, ElicitationAnswer } from "../core/elicitation.ts";
import { operationPath } from "../core/operation-names.ts";
import { decisionDetail, postReceipt, type Result } from "./api.ts";
import { reconcileDecision } from "./decision-record.ts";
import { decisionLocked, setDecisionWrite, useDecisionDraft } from "./decision-drafts.ts";

type RecordTarget = Elicitation | Consultation;
type Action = "answer" | "cancel" | "dismiss";
type Submission = { answer?: ElicitationAnswer; decision?: string; feedback?: DecisionFeedback | undefined };

function targetOf(record: RecordTarget) {
  const { id, createdAt } = record;
  const type = "status" in record ? "elicitation" : "consultation";
  const revision = "status" in record ? (record.revision ?? 1) : undefined;
  const key = `${type}:${id}`;
  return { type, id, createdAt, revision, key, draft: revision ? `${key}:${revision}` : key } as const;
}
type Target = ReturnType<typeof targetOf>;

function confirms(result: Result, target: Target, action: Action, submitted: Submission) {
  const { type, id, revision } = target;
  if (action === "dismiss") return result.text === `Dismissed ${type} ${id}.`;
  if (type === "elicitation") {
    const record = result.elicitation as Elicitation | undefined;
    if (result.ref !== `decision:${id}` || record?.revision !== revision || !matches(record, id, submitted))
      return false;
    return action === "cancel"
      ? record.status === "cancelled"
      : record.status === "answered" && JSON.stringify(record.answer) === JSON.stringify(submitted.answer);
  }
  return confirmsConsultation(result.consultation as Consultation | undefined, id, action, submitted);
}

function matches(record: RecordTarget | undefined, id: number, submitted: Submission): record is RecordTarget {
  return (
    record?.id === id && !record.dismissed && JSON.stringify(record.feedback) === JSON.stringify(submitted.feedback)
  );
}
function confirmsConsultation(record: Consultation | undefined, id: number, action: Action, submitted: Submission) {
  if (!matches(record, id, submitted)) return false;
  return action === "cancel"
    ? record.phase === "cancelled"
    : record.phase === "complete" && record.decision === submitted.decision;
}

async function send(target: Target, action: Action, submission: Submission) {
  const { type, id, key, revision } = target;
  const operation = type === "consultation" && action === "answer" ? "consultation_decide" : `${type}_${action}`;
  const signal = AbortSignal.timeout(30000);
  const result =
    action === "dismiss"
      ? await postReceipt("/api/needs/dismiss", { key, revision }, signal)
      : type === "elicitation" && action === "cancel"
        ? await postReceipt(operationPath("elicit"), { cancel: id, revision }, signal)
        : await postReceipt(operationPath(operation), { id, revision, ...submission }, signal);
  if (result.error !== undefined) return result.error;
  if (!confirms(result, target, action, submission)) throw new Error("Unconfirmed decision");
  return null;
}

// A read after a lost receipt can establish current status, not who caused it.
async function current({ type, id, revision, createdAt }: Target) {
  const detail = await decisionDetail(type, id, AbortSignal.timeout(15000));
  const record = detail.record;
  if (detail.type !== type || record.id !== id || record.createdAt !== createdAt)
    throw new Error("Unexpected decision");
  const status =
    detail.type === "elicitation" ? questionStatus(detail.record, revision ?? 1) : consultationStatus(detail.record);
  if (status !== "pending") reconcileDecision(detail);
  return status;
}

function questionStatus(record: Elicitation, revision: number) {
  if (!Array.isArray(record.spec.fields) || !record.revision || record.revision < revision)
    throw new Error("Unexpected decision revision");
  if (record.revision !== revision) return "changed";
  if (record.status === "answered") {
    if (!record.answer) throw new Error("Missing answer");
    return "answered";
  }
  if (record.status === "pending") return "pending";
  if (record.status === "cancelled") return record.dismissed ? "dismissed" : "cancelled";
  throw new Error("Missing decision status");
}
function consultationStatus(record: Consultation) {
  if (record.phase === "complete") return "complete";
  if (record.phase === "cancelled") return record.dismissed ? "dismissed" : "cancelled";
  if (
    ["independent", "peer_review", "contribution_review", "awaiting_decision", "followup", "decision_review"].includes(
      record.phase,
    )
  )
    return "pending";
  throw new Error("Missing consultation status");
}

export function useDecisionWrite(record: RecordTarget, done: (receipt: string) => void) {
  const target = targetOf(record);
  const key = target.draft;
  const { write, progress } = useDecisionDraft(key);
  function close(status: string) {
    const message = `${target.type} ${target.id} · ${status}`;
    setDecisionWrite(key, { phase: "closed", message });
    done(message);
  }
  async function commit(action: Action, submission: Submission = {}) {
    if (decisionLocked(key)) return;
    setDecisionWrite(key, { phase: "sending", message: "Recording…" });
    try {
      const refusal = await send(target, action, submission);
      if (refusal) return setDecisionWrite(key, { phase: "unknown", message: refusal });
    } catch {
      return setDecisionWrite(key, {
        phase: "unknown",
        message: "No confirmation. Check the decision before trying again.",
      });
    }
    close(action === "answer" ? "answer recorded" : action === "dismiss" ? "dismissed" : "cancelled");
  }
  async function check() {
    if (write?.phase !== "unknown") return;
    setDecisionWrite(key, { phase: "checking", message: "Checking…" });
    const status = await current(target).catch(() => null);
    if (!status || status === "changed")
      return setDecisionWrite(key, {
        phase: "unknown",
        message: status
          ? "The question changed. Open the latest revision."
          : "Still unconfirmed. Could not read the decision.",
      });
    if (status === "pending")
      return setDecisionWrite(key, {
        phase: "review",
        message: "Still pending. Review your draft before trying again.",
      });
    close(`${status}. Your submission wasn’t confirmed.`);
  }
  return {
    commit,
    check,
    write,
    draftLabel: progress ?? "Not submitted",
    locked: decisionLocked(key),
    sending: write?.phase === "sending",
  };
}

export function DecisionNotice({ status }: { status: ReturnType<typeof useDecisionWrite> }) {
  const { write, check } = status;
  if (!write || write.phase === "sending") return null;
  return (
    <div className={write.phase === "closed" ? "count" : "refused"} role="status">
      {write.message}{" "}
      {write.phase === "unknown" && (
        <button type="button" className="btn small" onClick={() => void check()}>
          Check decision
        </button>
      )}
    </div>
  );
}
