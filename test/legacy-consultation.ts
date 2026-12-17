import { summarizeVotes, type Consultation } from "../src/core/consultation.ts";
import type { startHost } from "./harness.ts";

/** A record from before review automation was retired. No model turns, scripts or tool calls. */
export function seedConsultation(
  host: Awaited<ReturnType<typeof startHost>>,
  requester: string | null,
  data: Partial<Consultation> & Pick<Consultation, "task" | "title">,
) {
  const { store } = host;
  const requesterId = requester === null ? null : store.requireTrajectory(requester).id;
  const last = requester === null ? undefined : host.entries(requester).at(-1);
  const c: Consultation = {
    id: 0,
    requester,
    requesterId,
    phase: "awaiting_decision",
    participants: store.participants(data.task).map(({ id, name }) => ({ id, name })),
    judgments: [],
    reviews: [],
    decisionReviews: [],
    elicitationId: null,
    askHuman: Boolean(data.elicitation),
    decision: null,
    reviewDecision: !data.elicitation,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    ...data,
  };
  if (c.elicitation && c.askHuman && (c.phase === "awaiting_decision" || c.phase === "followup")) {
    c.elicitationId ??= store.elicitations.create(requesterId, c.task, c.elicitation, undefined, c.targetPerson).id;
  }
  c.votes ??= { judgments: summarizeVotes(c, c.judgments), reviews: summarizeVotes(c, c.reviews) };
  return store.consultations.create(c, requesterId, [], last && { seq: last.seq, callId: null });
}
