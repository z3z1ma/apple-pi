import { Type } from "typebox";
import { consultationTerminal, consultationAwaitingHuman, type Consultation } from "./core/consultation.ts";
import { decisionFeedbackSchema, validateDecisionFeedback } from "./core/elicitation.ts";
import { currentPerson } from "./people.ts";
import { attribution, decisionActor } from "./decision-people.ts";
import { defineOperation } from "./operations.ts";
import type { Store } from "./store.ts";

/** Compatibility for existing decisions and durable waits only. Never run a branch or infer an answer. */
export function createConsultations({
  store,
  changed,
  humanNeed,
}: {
  store: Store;
  changed: () => void;
  humanNeed: (requester: string, personId?: string) => void;
}) {
  const records = store.consultations;
  let checking = false;
  let suspended = false;
  records.interruptAttempts();

  function notifyResult(c: Consultation, prior: Consultation["phase"]) {
    const requester = records.requesterId(c.id);
    if (requester && !store.trajectoryById(requester)?.retired_at) {
      store.addFact(
        requester,
        `Consultation ${c.id} ${c.phase}${attribution(c.resolvedBy)}. See consultation:${c.id} in decision history.`,
        { wake: true },
      );
      store.taskExecution.defer(requester);
    }
    if (prior === "decision_review" || c.decision === null || c.phase !== "complete") return;
    notifyParticipants(c, requester);
  }

  function notifyParticipants(c: Consultation, requester: string | null) {
    const feedback = c.feedback ?? {};
    const hasFeedback = Boolean(feedback.rationale || Object.keys(feedback.fields ?? {}).length);
    for (const { id } of c.participants) {
      if (id === requester || store.trajectoryById(id)?.retired_at) continue;
      store.addFact(
        id,
        `The human recorded a decision${hasFeedback ? " and feedback" : ""} in consultation ${c.id}${attribution(c.resolvedBy)}. This is feedback, not a work assignment.`,
        { wake: hasFeedback },
      );
      if (hasFeedback) store.taskExecution.defer(id);
    }
  }

  function stopFollowups(c: Consultation) {
    return c.followups
      ? {
          ...c,
          followups: c.followups.map((f) =>
            f.status === "pending" ? { ...f, status: "cancelled" as const, resolvedAt: new Date().toISOString() } : f,
          ),
        }
      : c;
  }

  function settle(c: Consultation, reason?: string, dismissed = false) {
    if (consultationTerminal(c.phase)) return;
    const result: Consultation = {
      ...stopFollowups(c),
      progress: undefined,
      resolvedAt: new Date().toISOString(),
      ...(reason ? { phase: "cancelled", cancellationReason: reason } : { phase: "complete" }),
      ...(dismissed ? { dismissed: true } : {}),
    };
    store.transaction(() => {
      if (!records.replace(result, c.phase)) throw new Error(`Consultation ${c.id} changed.`);
      if (reason && c.elicitationId !== null && store.elicitations.get(c.elicitationId).status === "pending") {
        if (dismissed) store.elicitations.dismiss(c.elicitationId, c.resolvedBy);
        else store.elicitations.cancel(c.elicitationId, c.resolvedBy);
      }
      // Old decision_review rows already delivered participant feedback before starting that round.
      if (!dismissed) notifyResult(result, c.phase);
    });
    if (!dismissed) changed();
  }

  function dismiss(kind: "elicitation" | "consultation", id: number, revision?: number) {
    store.transaction(() => {
      const consultationId = kind === "consultation" ? id : store.elicitations.get(id).consultationId;
      if (consultationId === undefined)
        return store.elicitations.dismiss(id, decisionActor(store.elicitations.get(id)), revision);
      const c = records.get(consultationId);
      if (!consultationAwaitingHuman(c.phase) || c.decision !== null)
        throw new Error(`Consultation ${c.id} is not awaiting a decision.`);
      c.resolvedBy = decisionActor(c);
      if (c.elicitationId !== null) store.elicitations.dismiss(c.elicitationId, c.resolvedBy, revision);
      settle(c, "Dismissed by human.", true);
    });
  }

  function advance(c: Consultation, reason?: string) {
    // The store projects linked answers, feedback and signers, even across a crash between the two writes.
    if (c.decision !== null) return settle(c);
    if (c.elicitationId !== null) {
      const form = store.elicitations.get(c.elicitationId);
      if (form.status === "cancelled") return settle(c, "Linked elicitation cancelled.", form.dismissed);
    }
    if (reason) return settle(c, reason);
    if (store.task(c.task).status === "closed") return settle(c, "Task closed.");
    if (store.taskExecution.mode(c.task) === "cancelled") return settle(c, "Task execution cancelled.");
    if (c.phase === "awaiting_decision") return;
    openDecision(c);
  }

  function openDecision(c: Consultation) {
    if (!c.askHuman && !c.reviewDecision && c.elicitationId === null)
      return settle(c, "Automated consultation ended before completion.");
    // Preserve sealed evidence. An unfinished review or clarification must not keep a requested decision locked.
    store.transaction(() => {
      const elicitationId =
        c.elicitationId ??
        (c.askHuman && c.elicitation
          ? store.elicitations.recover(records.requesterId(c.id), c.task, c.elicitation, c.targetPerson).id
          : null);
      if (
        !records.replace(
          { ...stopFollowups(c), elicitationId, phase: "awaiting_decision", progress: undefined },
          c.phase,
        )
      )
        throw new Error(`Consultation ${c.id} changed.`);
    });
    humanNeed(c.requester ?? "human", c.targetPerson?.id);
    changed();
  }

  function check() {
    if (checking || suspended) return;
    checking = true;
    try {
      for (const c of records.active().reverse()) advance(c);
    } finally {
      checking = false;
    }
  }

  const cancel = defineOperation({
    name: "consultation_cancel",
    description: "Human only: cancel a pending legacy consultation and any linked form.",
    parameters: Type.Object({ id: Type.Integer() }),
    run(caller, { id }) {
      if (caller.trajectory) throw new Error("Only the human can cancel a legacy consultation.");
      const c = records.get(id);
      if (consultationTerminal(c.phase) || c.decision !== null)
        throw new Error(`Consultation ${id} is already settled.`);
      if (currentPerson()?.role === "member" && !consultationAwaitingHuman(c.phase))
        throw new Error("Members may cancel only an open human decision.");
      c.resolvedBy = decisionActor(c);
      settle(c, "Cancelled by human.");
      return { text: `Consultation ${id} cancelled.`, consultation: records.get(id) };
    },
  });
  function requireStandalone(c: Consultation) {
    if (c.phase !== "awaiting_decision" || c.elicitationId !== null || c.decision !== null)
      throw new Error("Consultation is not awaiting a standalone decision.");
    if (store.task(c.task).status === "closed" || store.taskExecution.mode(c.task) === "cancelled")
      throw new Error("Task closed or cancelled.");
  }

  const decide = defineOperation({
    name: "consultation_decide",
    description: "Human only: submit a pending standalone legacy decision.",
    parameters: Type.Object({
      id: Type.Integer(),
      decision: Type.Unknown(),
      feedback: Type.Optional(decisionFeedbackSchema),
    }),
    run(caller, { id, decision, feedback }) {
      if (caller.trajectory) throw new Error("Only the human can decide.");
      const c = records.get(id);
      c.resolvedBy = decisionActor(c);
      requireStandalone(c);
      if (decision === null || decision === undefined || JSON.stringify(decision).length > 12000)
        throw new Error("Decision must be non-null and at most 12000 characters.");
      if (feedback !== undefined) validateDecisionFeedback(c.elicitation, feedback);
      settle({ ...c, decision, feedback });
      return { text: `Decision recorded for consultation ${id}.`, consultation: records.get(id) };
    },
  });
  return {
    controls: [decide, cancel],
    dismiss,
    check,
    suspendAll() {
      suspended = true;
    },
    cancelAll() {
      records.active().forEach((c) => advance(c, "Human stopped all work."));
      suspended = false;
    },
    cancelTask: (task: number) =>
      records
        .active()
        .filter((c) => c.task === task)
        .forEach((c) => advance(c, "Task execution cancelled.")),
    close() {
      suspended = true;
    },
  };
}
