import { Type, type Static } from "typebox";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
  consultationTerminal,
  consultationAwaitingHuman,
  summarizeVotes,
  MAX_CONTRIBUTIONS,
  type ConsultationContribution,
  type Consultation,
  type ConsultationResponse,
  type ConsultationFollowup,
} from "./core/consultation.ts";
import {
  decisionFeedbackSchema,
  elicitationSpecSchema,
  validateDecisionFeedback,
  validateElicitationSpec,
  type ElicitationSpec,
  type DecisionFeedback,
} from "./core/elicitation.ts";
import { currentPerson } from "./people.ts";
import { attribution, decisionActor, decisionTarget } from "./decision-people.ts";
import { defineOperation, type Caller } from "./operations.ts";
import type { Store, Trajectory, Task } from "./store.ts";
import type { ConsultationSnapshot } from "./consultation-store.ts";
import { branchFailure, runBranch } from "./consultation-branch.ts";

const MAX_PARTICIPANTS = 12;
const MAX_ACTIVE = 4;
const MAX_ACTIVE_CONSULTATIONS = 12;
const MAX_FOLLOWUPS = 8;

type Round = {
  value: Consultation;
  remaining: ConsultationSnapshot[];
  results: Map<string, ConsultationResponse>;
  running: Map<number, AbortController>;
};

function checkQuestion(title: string, elicitation: ElicitationSpec | undefined, askHuman: boolean) {
  if (!title.trim()) throw new Error("Consultation title cannot be blank.");
  if (elicitation) validateElicitationSpec(elicitation);
  if (askHuman && !elicitation) throw new Error("askHuman requires elicitation fields.");
}

function snapshotTask(task: Task) {
  const buffer = Buffer.alloc(16_000);
  try {
    const fd = openSync(join(task.dir, "task.md"), constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) return task.title;
      return `${task.title}\n${buffer.subarray(0, readSync(fd, buffer)).toString("utf8")}`;
    } finally {
      closeSync(fd);
    }
  } catch {
    return task.title;
  }
}

function requester(caller: Caller) {
  return { requester: caller.trajectory?.name ?? null, requesterId: caller.trajectory?.id ?? null };
}

export function createConsultations({
  store,
  runtime,
  snapshot,
  modelFor,
  changed,
  humanNeed,
}: {
  store: Store;
  runtime: ModelRuntime;
  snapshot: (t: Trajectory) => ConsultationSnapshot;
  modelFor: (id: string) => Model<Api>;
  changed: () => void;
  humanNeed: (requester: string, personId?: string) => void;
}) {
  const records = store.consultations;
  const rounds = new Map<number, Round>();
  let closed = false;
  let checking = false;
  let suspended = false;

  function notifyRequester(c: Consultation, status: "complete" | "cancelled") {
    const requester = records.requesterId(c.id);
    if (!requester || store.trajectoryById(requester)?.retired_at) return;
    store.addFact(
      requester,
      `Consultation ${c.id} ${status}${attribution(c.resolvedBy)}. Read it with consultation_get.`,
      { wake: true },
    );
    store.taskExecution.defer(requester);
  }

  function notifyParticipants(c: Consultation) {
    const feedback = c.feedback ?? {};
    const hasFeedback = Boolean(feedback.rationale || Object.keys(feedback.fields ?? {}).length);
    const others = c.participants.filter(({ id }) => id !== c.requesterId && !store.trajectoryById(id)?.retired_at);
    for (const participant of others) {
      // The requester has its own terminal notification (and the linked form answer, if any).
      store.addFact(
        participant.id,
        `The human recorded a decision${hasFeedback ? " and feedback" : ""} in consultation ${c.id}.${c.resolvedBy ? ` Author:${attribution(c.resolvedBy)}.` : ""} Read it with consultation_get. This is feedback, not a work assignment.`,
        { wake: hasFeedback },
      );
      if (hasFeedback) store.taskExecution.defer(participant.id);
    }
  }

  function complete(c: Consultation, patch: Partial<Consultation> = {}) {
    store.transaction(() => {
      const settled = {
        ...c,
        ...patch,
        phase: "complete" as const,
        progress: undefined,
        resolvedAt: new Date().toISOString(),
      };
      if (!records.replace(settled, c.phase)) return;
      notifyRequester(c, "complete");
      if (c.phase === "awaiting_decision" && settled.decision !== null) notifyParticipants(settled);
    });
    changed();
  }

  function abortRound(id: number, outcome: "cancelled" | "interrupted") {
    const round = rounds.get(id);
    if (!round) return;
    rounds.delete(id);
    for (const [attempt, controller] of round.running) {
      records.endAttempt(attempt, outcome);
      controller.abort();
    }
  }

  function cancelled(c: Consultation, reason: string): Consultation {
    const followups = c.followups?.map((f) =>
      f.status === "pending" ? { ...f, status: "cancelled" as const, resolvedAt: new Date().toISOString() } : f,
    );
    return {
      ...c,
      ...(followups ? { followups } : {}),
      progress: undefined,
      phase: "cancelled",
      cancellationReason: reason,
      resolvedAt: new Date().toISOString(),
    };
  }

  // A dismissal closes both sides of a pending decision without notifying anyone or starting decision review.
  function dismiss(kind: "elicitation" | "consultation", id: number) {
    store.transaction(() => {
      const consultationId = kind === "consultation" ? id : store.elicitations.get(id).consultationId;
      if (consultationId === undefined)
        return store.elicitations.dismiss(id, decisionActor(store.elicitations.get(id)));
      const c = records.get(consultationId);
      const resolvedBy = decisionActor(c);
      if (!consultationAwaitingHuman(c.phase)) throw new Error(`Consultation ${c.id} is not awaiting a decision.`);
      if (c.elicitationId !== null) store.elicitations.dismiss(c.elicitationId, resolvedBy);
      if (!records.replace({ ...cancelled(c, "Dismissed by human."), resolvedBy, dismissed: true }, c.phase))
        throw new Error(`Consultation ${c.id} changed during dismissal.`);
      abortRound(c.id, "cancelled");
    });
  }

  function cancel(c: Consultation, reason: string) {
    if (consultationTerminal(c.phase)) return;
    abortRound(c.id, "cancelled");
    store.transaction(() => {
      if (!records.replace(cancelled(c, reason), c.phase)) return;
      notifyRequester(c, "cancelled");
      if (c.phase === "awaiting_decision" && c.decision !== null) notifyParticipants(c);
      if (c.elicitationId !== null && store.elicitations.get(c.elicitationId).status === "pending")
        store.elicitations.cancel(c.elicitationId, c.resolvedBy);
    });
    changed();
  }

  function cancellationReason(c: Consultation) {
    if (store.task(c.task).status === "closed") return "Task closed.";
    if (store.taskExecution.mode(c.task) === "cancelled") return "Task execution cancelled.";
    const owner = records.requesterId(c.id);
    if (owner && store.trajectoryById(owner)?.retired_at) return "Requester retired.";
    return undefined;
  }

  const initialProgress = (total: number) => ({ total, completed: 0, running: 0 });

  function afterDecision(c: Consultation, decision: unknown, feedback?: DecisionFeedback) {
    if (c.reviewDecision) {
      store.transaction(() => {
        const review = {
          ...c,
          phase: "decision_review" as const,
          decision,
          feedback,
          progress: initialProgress(c.participants.length),
        };
        if (records.replace(review, c.phase)) notifyParticipants(review);
      });
      changed();
    } else complete(c, { decision, feedback });
  }

  function checkDecision(c: Consultation) {
    if (c.elicitationId === null) return;
    const linked = store.elicitations.get(c.elicitationId);
    if (linked.status === "answered") afterDecision(c, linked.answer, linked.feedback);
    if (linked.status === "cancelled") cancel(c, "Linked elicitation cancelled.");
  }

  function afterDeliberation(c: Consultation) {
    if (c.elicitation && c.askHuman) {
      store.transaction(() => {
        // Linked decision is created exactly once, atomically with the round barrier.
        const elicitationId =
          c.elicitationId ??
          store.elicitations.create(records.requesterId(c.id), c.task, c.elicitation!, undefined, c.targetPerson).id;
        records.replace({ ...c, elicitationId, phase: "awaiting_decision", progress: undefined }, c.phase);
      });
      humanNeed(c.requester ?? "human", c.targetPerson?.id);
    } else if (c.reviewDecision) {
      if (records.replace({ ...c, phase: "awaiting_decision", progress: undefined }, c.phase))
        humanNeed(c.requester ?? "human", c.targetPerson?.id);
    } else complete(c);
  }

  function roundParticipants(c: Consultation) {
    const targets = c.phase === "followup" ? c.followups?.at(-1)?.participantIds : undefined;
    return targets ? c.participants.filter((p) => targets.includes(p.id)) : c.participants;
  }

  function finishDeliberationRound(c: Consultation, responses: ConsultationResponse[]) {
    const progress = initialProgress(c.participants.length);
    const votes = summarizeVotes(c, responses);
    if (c.phase === "independent") {
      records.replace(
        { ...c, judgments: responses, votes: { judgments: votes }, phase: "peer_review", progress },
        c.phase,
      );
    } else if (c.phase === "peer_review") {
      const sealed = { ...c, reviews: responses, votes: { ...c.votes, reviews: votes } };
      if (c.contributions?.some((entry) => entry.round === "contribution_review"))
        records.replace({ ...sealed, phase: "contribution_review", progress }, c.phase);
      else afterDeliberation(sealed);
    } else if (c.phase === "contribution_review") {
      afterDeliberation({ ...c, contributionReviews: responses, votes: { ...c.votes, contributionReviews: votes } });
    } else complete(c, { decisionReviews: responses, votes: { ...c.votes, decisionReviews: votes } });
  }

  function finishRound(round: Round) {
    const c = round.value;
    const responses = roundParticipants(c).map(({ id }) => round.results.get(id)!);
    rounds.delete(c.id);
    if (c.phase === "followup") {
      const followups = c.followups!.map((f) =>
        f.status === "pending"
          ? { ...f, status: "complete" as const, resolvedAt: new Date().toISOString(), responses }
          : f,
      );
      if (records.replace({ ...c, followups, phase: "awaiting_decision", progress: undefined }, c.phase))
        humanNeed(c.requester ?? "human", c.targetPerson?.id);
    } else finishDeliberationRound(c, responses);
    changed();
  }

  function getRound(c: Consultation) {
    let round = rounds.get(c.id);
    if (!round) {
      const targets = new Set(roundParticipants(c).map((p) => p.id));
      const remaining = records.snapshots(c.id).filter((s) => targets.has(s.id));
      if (remaining.length !== targets.size) throw new Error("Missing frozen branch evidence.");
      round = { value: c, remaining, results: new Map(), running: new Map() };
      rounds.set(c.id, round);
    }
    return round;
  }

  function publishProgress(round: Round) {
    const { value: c, remaining, results, running } = round;
    c.progress = {
      ...c.progress,
      total: remaining.length + results.size + running.size,
      completed: results.size,
      running: running.size,
    };
    records.replace(c, c.phase);
  }

  function running() {
    return [...rounds.values()].reduce((n, r) => n + r.running.size, 0);
  }

  async function dispatch(round: Round, branch: ConsultationSnapshot) {
    const c = round.value;
    const controller = new AbortController();
    const attempt = records.startAttempt(c, branch);
    round.running.set(attempt, controller);
    publishProgress(round);
    changed();
    const result = await Promise.resolve()
      .then(() => runBranch(runtime, modelFor(branch.model), branch, c, controller.signal))
      .catch((error: unknown) => ({ response: branchFailure(branch.id, error), outcome: "failure", usage: undefined }));
    // Stop, cancellation, or shutdown may have ended this attempt synchronously already.
    if (rounds.get(c.id) !== round || closed) return;
    records.endAttempt(attempt, result.outcome, result.usage);
    round.running.delete(attempt);
    round.results.set(branch.id, result.response);
    publishProgress(round);
    changed();
    check();
  }

  function schedule(c: Consultation) {
    const round = getRound(c);
    if (!round.remaining.length && !round.running.size) return finishRound(round);
    if (store.taskExecution.mode(c.task) !== "enabled") return;
    while (round.remaining.length && running() < MAX_ACTIVE && !store.accounting.runLimit(c.task))
      void dispatch(round, round.remaining.shift()!);
  }

  function linkedSettled(c: Consultation) {
    return c.elicitationId !== null && store.elicitations.get(c.elicitationId).status !== "pending";
  }

  function advance(c: Consultation) {
    const why = cancellationReason(c);
    if (why) return cancel(c, why);
    if (c.phase === "awaiting_decision") return checkDecision(c);
    if (c.phase !== "decision_review" && linkedSettled(c))
      return cancel(c, "Linked elicitation settled during deliberation.");
    schedule(c);
  }

  function check() {
    if (closed || checking || suspended) return;
    checking = true;
    try {
      for (const c of records.active().reverse()) {
        try {
          advance(c);
        } catch (error) {
          cancel(c, `Consultation failed: ${(error as Error).message}`);
        }
      }
    } finally {
      checking = false;
    }
  }

  function authorize(caller: Caller, id: number) {
    const c = records.get(id);
    if (caller.trajectory && caller.trajectory.id !== records.requesterId(id))
      throw new Error("Only the requester or human can cancel a consultation.");
    return c;
  }

  function eligibleParticipants(caller: Caller, task: number) {
    if (store.task(task).status === "closed" || store.taskExecution.mode(task) === "cancelled")
      throw new Error("Consultation task is closed or cancelled.");
    const participants = store.participants(task).map(({ id, name }) => ({ id, name }));
    if (caller.trajectory && !participants.some((p) => p.id === caller.trajectory!.id))
      throw new Error("Only a task participant or the human can start a consultation.");
    if (!participants.length || participants.length > MAX_PARTICIPANTS)
      throw new Error(`Consultations require 1–${MAX_PARTICIPANTS} active task participants.`);
    if (records.active().length >= MAX_ACTIVE_CONSULTATIONS) throw new Error("Too many active consultations.");
    return participants;
  }

  const parameters = Type.Object({
    task: Type.Integer(),
    title: Type.String({ minLength: 1, maxLength: 500 }),
    to: Type.Optional(Type.String()),
    description: Type.Optional(Type.String({ maxLength: 12000 })),
    elicitation: Type.Optional(elicitationSpecSchema),
    reviewDecision: Type.Optional(Type.Boolean()),
    askHuman: Type.Optional(Type.Boolean()),
  });
  function start(
    caller: Caller,
    {
      task,
      title,
      to,
      description,
      elicitation,
      reviewDecision = false,
      askHuman = Boolean(elicitation),
    }: Static<typeof parameters>,
    elicitationId: number | null = null,
  ) {
    checkQuestion(title, elicitation, askHuman);
    const targetPerson = decisionTarget(store.people, to);
    if (targetPerson && !askHuman && !reviewDecision)
      throw new Error("A directed consultation must ask for a decision.");
    const participants = eligibleParticipants(caller, task);
    const taskContext = snapshotTask(store.task(task));
    const frozen = participants.map(({ id }) => ({ ...snapshot(store.trajectoryById(id)!), taskContext }));
    const owner = requester(caller);
    const c = records.create(
      {
        ...owner,
        requestedBy: caller.trajectory ? undefined : decisionActor({}),
        targetPerson,
        task,
        title,
        description,
        elicitation,
        reviewDecision,
        askHuman,
        phase: "independent",
        participants,
        judgments: [],
        reviews: [],
        decisionReviews: [],
        elicitationId,
        decision: null,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
        progress: initialProgress(participants.length),
      },
      owner.requesterId,
      frozen,
      caller.trajectory ? caller.position() : undefined,
    );
    return c;
  }

  const consult = defineOperation({
    name: "consult",
    description:
      "Start bounded independent judgments and peer review by task participants' isolated ephemeral branches. Returns an id immediately; use consultation_get or select consultation completion. Optionally supply structured elicitation fields for typed recommendations (askHuman defaults true when supplied; false keeps a standalone consultation). Set `to` to person:<id> for a directed decision (default shared). Set reviewDecision to critique the final human decision. Does not interrupt participant parents; requester receives a completion note.",
    parameters,
    run(caller, input) {
      const c = start(caller, input);
      changed();
      return { text: `Started consultation ${c.id}.`, id: c.id, consultation: c };
    },
  });
  const get = defineOperation({
    name: "consultation_get",
    description: "Read consultation state, completed round judgments, peer dissent, and human decision review.",
    parameters: Type.Object({ id: Type.Integer() }),
    run: (_caller, { id }) => {
      const c = records.get(id);
      return { text: JSON.stringify(c), consultation: c };
    },
  });
  const cancelOperation = defineOperation({
    name: "consultation_cancel",
    description: "Cancel an active consultation and any linked pending elicitation; only requester or human.",
    parameters: Type.Object({ id: Type.Integer() }),
    run(caller, { id }) {
      const c = authorize(caller, id);
      if (consultationTerminal(c.phase)) throw new Error(`Consultation ${id} is already ${c.phase}.`);
      if (!caller.trajectory) {
        const actor = decisionActor(c);
        if (currentPerson()?.role === "member" && !consultationAwaitingHuman(c.phase))
          throw new Error("Members may cancel only an open human decision.");
        if (c.decision !== null || linkedSettled(c)) throw new Error("The decision is already settled.");
        c.resolvedBy = actor;
      }
      cancel(c, "Cancelled by requester or human.");
      return { text: `Consultation ${id} cancelled.`, consultation: records.get(id) };
    },
  });
  const decide = defineOperation({
    name: "consultation_decide",
    description:
      "Human only: submit the decision for a standalone consultation awaiting a decision, triggering the final independent review round.",
    parameters: Type.Object({
      id: Type.Integer(),
      decision: Type.Unknown(),
      feedback: Type.Optional(decisionFeedbackSchema),
    }),
    run(caller, { id, decision, feedback }) {
      if (caller.trajectory) throw new Error("Only the human can decide.");
      const c = records.get(id);
      c.resolvedBy = decisionActor(c);
      if (c.phase !== "awaiting_decision" || c.elicitationId !== null)
        throw new Error("Consultation is not awaiting a standalone decision.");
      const reason = cancellationReason(c);
      if (reason) throw new Error(reason);
      if (decision === null || decision === undefined || JSON.stringify(decision).length > 12000)
        throw new Error("Decision must be non-null and at most 12000 characters.");
      if (feedback !== undefined) validateDecisionFeedback(c.elicitation, feedback);
      afterDecision(c, decision, feedback);
      return { text: `Decision recorded for consultation ${id}.`, consultation: records.get(id) };
    },
  });
  function assertContribution(c: Consultation, text: string, fieldId?: string) {
    if (c.phase !== "independent" && c.phase !== "peer_review")
      throw new Error("Contributions close when peer review finishes.");
    const reason = cancellationReason(c);
    if (reason) throw new Error(reason);
    if (linkedSettled(c)) throw new Error("The decision is already settled.");
    if (!text.trim()) throw new Error("Contribution cannot be blank.");
    if (fieldId !== undefined && !c.elicitation?.fields.some((f) => f.id === fieldId))
      throw new Error(`Unknown consultation field ${fieldId}.`);
  }

  const contribute = defineOperation({
    name: "consultation_contribute",
    description:
      "Human only: add a proposal, constraint or challenge during independent judgments or peer review. Inputs are considered together in the next sealed round, never as a decision.",
    parameters: Type.Object(
      {
        id: Type.Integer(),
        kind: Type.Union([Type.Literal("proposal"), Type.Literal("constraint"), Type.Literal("challenge")]),
        text: Type.String({ minLength: 1, maxLength: 4000 }),
        fieldId: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
      },
      { additionalProperties: false },
    ),
    run(caller, { id, kind, text, fieldId }) {
      if (caller.trajectory) throw new Error("Only the human can contribute to a consultation.");
      const c = records.get(id);
      const author = decisionActor(c);
      assertContribution(c, text, fieldId);
      const history = c.contributions ?? [];
      if (history.length >= MAX_CONTRIBUTIONS)
        throw new Error(`Consultations support at most ${MAX_CONTRIBUTIONS} contributions.`);
      const entry: ConsultationContribution = {
        id: history.length + 1,
        author,
        kind,
        text: text.trim(),
        fieldId,
        createdAt: new Date().toISOString(),
        round: c.phase === "independent" ? "peer_review" : "contribution_review",
      };
      const contributions = [...history, entry];
      if (!records.replace({ ...c, contributions }, c.phase)) throw new Error("Consultation phase changed.");
      // Progress writes and the round barrier use the live copy. Branch prompts filter by the sealed cutoff.
      const round = rounds.get(id);
      if (round) round.value.contributions = contributions;
      changed();
      return { text: `Queued contribution ${entry.id} for consultation ${id}.`, consultation: records.get(id) };
    },
  });

  function assertFollowupQuestion(c: Consultation, fieldId: string, question: string) {
    if (c.phase !== "awaiting_decision" || linkedSettled(c))
      throw new Error("Consultation is not awaiting a human decision.");
    const reason = cancellationReason(c);
    if (reason) throw new Error(reason);
    if (!question.trim()) throw new Error("Follow-up question cannot be blank.");
    if (!c.elicitation?.fields.some((f) => f.id === fieldId)) throw new Error(`Unknown consultation field ${fieldId}.`);
  }

  function followupTargets(c: Consultation, participantIds?: string[]) {
    if (participantIds?.some((p) => !c.participants.some(({ id }) => id === p)))
      throw new Error("Follow-up targets must be original consultation participants.");
    const targets = c.participants.filter((p) => !participantIds || participantIds.includes(p.id)).map((p) => p.id);
    if (!targets.length) throw new Error("Follow-up needs at least one participant.");
    return targets;
  }

  const followup = defineOperation({
    name: "consultation_followup",
    description:
      "Human only: ask selected consultation participants (all by default) to clarify or reconsider one field before deciding. One bounded isolated round; sealed prior advice remains unchanged.",
    parameters: Type.Object(
      {
        id: Type.Integer(),
        fieldId: Type.String({ minLength: 1, maxLength: 64 }),
        question: Type.String({ minLength: 1, maxLength: 4000 }),
        kind: Type.Union([Type.Literal("clarification"), Type.Literal("reconsideration")]),
        participantIds: Type.Optional(
          Type.Array(Type.String(), { minItems: 1, maxItems: MAX_PARTICIPANTS, uniqueItems: true }),
        ),
      },
      { additionalProperties: false },
    ),
    run(caller, { id, fieldId, question, kind, participantIds }) {
      if (caller.trajectory) throw new Error("Only the human can request a consultation follow-up.");
      const c = records.get(id);
      const askedBy = decisionActor(c);
      assertFollowupQuestion(c, fieldId, question);
      const history = c.followups ?? [];
      if (history.length >= MAX_FOLLOWUPS)
        throw new Error(`Consultations support at most ${MAX_FOLLOWUPS} follow-ups.`);
      const targets = followupTargets(c, participantIds);
      const entry: ConsultationFollowup = {
        id: history.length + 1,
        askedBy,
        fieldId,
        question: question.trim(),
        kind,
        participantIds: targets,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
        status: "pending",
        responses: [],
      };
      records.replace(
        { ...c, phase: "followup", followups: [...history, entry], progress: initialProgress(targets.length) },
        c.phase,
      );
      changed();
      return { text: `Started follow-up ${entry.id} for consultation ${id}.`, consultation: records.get(id) };
    },
  });
  records.interruptAttempts();
  // No partial response is persisted. On restart the entire unsealed round runs again; expose that honestly.
  for (const c of records.active()) {
    if (c.phase === "awaiting_decision") continue;
    const total = roundParticipants(c).length;
    records.replace(
      {
        ...c,
        progress: {
          ...initialProgress(total),
          ...(c.progress?.restarted || records.roundAttempted(c) ? { restarted: true } : {}),
        },
      },
      c.phase,
    );
  }
  return {
    start,
    operations: [consult, get, cancelOperation],
    controls: [decide, followup, contribute],
    dismiss,
    check,
    suspendAll() {
      suspended = true;
      for (const id of rounds.keys()) abortRound(id, "cancelled");
    },
    cancelAll() {
      records.active().forEach((c) => cancel(c, "Human stopped all work."));
      suspended = false;
    },
    cancelTask: (task: number) =>
      records
        .active()
        .filter((c) => c.task === task)
        .forEach((c) => cancel(c, "Task execution cancelled.")),
    close() {
      closed = true;
      for (const id of rounds.keys()) abortRound(id, "interrupted");
    },
  };
}
