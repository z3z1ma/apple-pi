import { Type } from "typebox";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
  consultationTerminal,
  summarizeVotes,
  type Consultation,
  type ConsultationResponse,
} from "./core/consultation.ts";
import { elicitationSpecSchema, validateElicitationSpec, type ElicitationSpec } from "./core/elicitation.ts";
import { defineOperation, type Caller } from "./operations.ts";
import type { Store, Trajectory, Task } from "./store.ts";
import type { ConsultationSnapshot } from "./consultation-store.ts";
import { branchFailure, runBranch } from "./consultation-branch.ts";

const MAX_PARTICIPANTS = 12;
const MAX_ACTIVE = 4;
const MAX_ACTIVE_CONSULTATIONS = 12;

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
  humanNeed: (requester: string) => void;
}) {
  const records = store.consultations;
  const rounds = new Map<number, Round>();
  let closed = false;
  let checking = false;
  let suspended = false;

  function notifyRequester(c: Consultation, status: "complete" | "cancelled") {
    const requester = records.requesterId(c.id);
    if (!requester || store.trajectoryById(requester)?.retired_at) return;
    store.addFact(requester, `Consultation ${c.id} ${status}. Read it with consultation_get.`, { wake: true });
    store.taskExecution.defer(requester);
  }

  function complete(c: Consultation, patch: Partial<Consultation> = {}) {
    store.transaction(() => {
      if (records.replace({ ...c, ...patch, phase: "complete", resolvedAt: new Date().toISOString() }, c.phase))
        notifyRequester(c, "complete");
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

  function cancel(c: Consultation, reason: string) {
    if (consultationTerminal(c.phase)) return;
    abortRound(c.id, "cancelled");
    store.transaction(() => {
      if (
        !records.replace(
          { ...c, phase: "cancelled", cancellationReason: reason, resolvedAt: new Date().toISOString() },
          c.phase,
        )
      )
        return;
      notifyRequester(c, "cancelled");
      if (c.elicitationId !== null && store.elicitations.get(c.elicitationId).status === "pending")
        store.elicitations.cancel(c.elicitationId);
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

  function afterDecision(c: Consultation, decision: unknown) {
    if (c.reviewDecision) {
      records.replace({ ...c, phase: "decision_review", decision }, c.phase);
      changed();
    } else complete(c, { decision });
  }

  function checkDecision(c: Consultation) {
    if (c.elicitationId === null) return;
    const linked = store.elicitations.get(c.elicitationId);
    if (linked.status === "answered") afterDecision(c, linked.answer);
    if (linked.status === "cancelled") cancel(c, "Linked elicitation cancelled.");
  }

  function afterPeerReview(c: Consultation, reviews: ConsultationResponse[]) {
    if (c.elicitation && c.askHuman) {
      store.transaction(() => {
        // Linked decision is created exactly once, atomically with the round barrier.
        const elicitation = store.elicitations.create(records.requesterId(c.id), c.task, c.elicitation!);
        records.replace({ ...c, reviews, elicitationId: elicitation.id, phase: "awaiting_decision" }, c.phase);
      });
      humanNeed(c.requester ?? "human");
    } else if (c.reviewDecision) {
      if (records.replace({ ...c, reviews, phase: "awaiting_decision" }, c.phase)) humanNeed(c.requester ?? "human");
    } else complete(c, { reviews });
  }

  function finishRound(round: Round) {
    const c = round.value;
    const responses = c.participants.map(({ id }) => round.results.get(id)!);
    const key = c.phase === "independent" ? "judgments" : c.phase === "peer_review" ? "reviews" : "decisionReviews";
    c.votes = { ...c.votes, [key]: summarizeVotes(c, responses) };
    rounds.delete(c.id);
    if (c.phase === "independent") records.replace({ ...c, judgments: responses, phase: "peer_review" }, c.phase);
    else if (c.phase === "peer_review") afterPeerReview(c, responses);
    else complete(c, { decisionReviews: responses });
    changed();
  }

  function getRound(c: Consultation) {
    let round = rounds.get(c.id);
    if (!round) {
      round = { value: c, remaining: records.snapshots(c.id), results: new Map(), running: new Map() };
      rounds.set(c.id, round);
    }
    return round;
  }

  function running() {
    return [...rounds.values()].reduce((n, r) => n + r.running.size, 0);
  }

  async function dispatch(round: Round, branch: ConsultationSnapshot) {
    const c = round.value;
    const controller = new AbortController();
    const attempt = records.startAttempt(c, branch);
    round.running.set(attempt, controller);
    changed();
    const result = await Promise.resolve()
      .then(() => runBranch(runtime, modelFor(branch.model), branch, c, controller.signal))
      .catch((error: unknown) => ({ response: branchFailure(branch.id, error), outcome: "failure", usage: undefined }));
    // Stop, cancellation, or shutdown may have ended this attempt synchronously already.
    if (rounds.get(c.id) !== round || closed) return;
    records.endAttempt(attempt, result.outcome, result.usage);
    round.running.delete(attempt);
    round.results.set(branch.id, result.response);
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

  function advance(c: Consultation) {
    const why = cancellationReason(c);
    if (why) return cancel(c, why);
    if (c.phase === "awaiting_decision") return checkDecision(c);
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

  const consult = defineOperation({
    name: "consult",
    description:
      "Start bounded independent judgments and peer review by task participants' isolated ephemeral branches. Returns an id immediately; use consultation_get or select consultation completion. Optionally supply structured elicitation fields for typed recommendations (askHuman defaults true when supplied; false keeps a standalone consultation). Set reviewDecision to critique the final human decision. Does not interrupt participant parents; requester receives a completion note.",
    parameters: Type.Object({
      task: Type.Integer(),
      title: Type.String({ minLength: 1, maxLength: 500 }),
      description: Type.Optional(Type.String({ maxLength: 12000 })),
      elicitation: Type.Optional(elicitationSpecSchema),
      reviewDecision: Type.Optional(Type.Boolean()),
      askHuman: Type.Optional(Type.Boolean()),
    }),
    run(caller, { task, title, description, elicitation, reviewDecision = false, askHuman = Boolean(elicitation) }) {
      checkQuestion(title, elicitation, askHuman);
      const participants = eligibleParticipants(caller, task);
      const taskContext = snapshotTask(store.task(task));
      const frozen = participants.map(({ id }) => ({ ...snapshot(store.trajectoryById(id)!), taskContext }));
      const owner = requester(caller);
      const c = records.create(
        {
          ...owner,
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
          elicitationId: null,
          decision: null,
          createdAt: new Date().toISOString(),
          resolvedAt: null,
        },
        owner.requesterId,
        frozen,
      );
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
      cancel(c, "Cancelled by requester or human.");
      return { text: `Consultation ${id} cancelled.`, consultation: records.get(id) };
    },
  });
  const decide = defineOperation({
    name: "consultation_decide",
    description:
      "Human only: submit the decision for a standalone consultation awaiting a decision, triggering the final independent review round.",
    parameters: Type.Object({ id: Type.Integer(), decision: Type.Unknown() }),
    run(caller, { id, decision }) {
      if (caller.trajectory) throw new Error("Only the human can decide.");
      const c = records.get(id);
      if (c.phase !== "awaiting_decision" || c.elicitationId !== null)
        throw new Error("Consultation is not awaiting a standalone decision.");
      if (decision === null || decision === undefined || JSON.stringify(decision).length > 12000)
        throw new Error("Decision must be non-null and at most 12000 characters.");
      afterDecision(c, decision);
      return { text: `Decision recorded for consultation ${id}.`, consultation: records.get(id) };
    },
  });
  records.interruptAttempts();
  return {
    operations: [consult, get, cancelOperation],
    controls: [decide],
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
