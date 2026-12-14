import type {
  DecisionPeople,
  DecisionPerson,
  ElicitationSpec,
  ElicitationAnswer,
  DecisionFeedback,
  ElicitationField,
} from "./elicitation.ts";

export type ConsultationPhase =
  | "independent"
  | "peer_review"
  | "contribution_review"
  | "awaiting_decision"
  | "followup"
  | "decision_review"
  | "complete"
  | "cancelled";

interface ConsultationParticipant {
  id: string;
  name: string;
}

/** Field-specific evidence is distinct from the recommended typed value in answer[fieldId]. */
export interface ConsultationFieldAdvice {
  rationale?: string | undefined;
  confidence?: "low" | "medium" | "high" | undefined;
  dissent?: string | undefined;
  objections?: string[] | undefined;
  evidence?: string[] | undefined;
  assumptions?: string[] | undefined;
  changeReason?: string | undefined;
  changeCriteria?: string | undefined;
  abstain?: boolean;
  abstentionReason?: string | undefined;
  optionCritiques?: { value: string; critique: string }[] | undefined;
}

export interface ConsultationResponse {
  participantId: string;
  recommendation: string;
  rationale: string;
  dissent?: string | undefined;
  abstain?: boolean;
  abstentionReason?: string | undefined;
  answer?: ElicitationAnswer | undefined;
  fieldAdvice?: Record<string, ConsultationFieldAdvice> | undefined;
  confidence?: "low" | "medium" | "high" | undefined;
  assumptions?: string[] | undefined;
  tradeoffs?: string[] | undefined;
  changeCriteria?: string | undefined;
  alternatives?: string[] | undefined;
  error?: string;
  cost?: number;
}

interface ConsultationProgress {
  total: number;
  completed: number;
  running: number;
  /** A previously interrupted unsealed round must be tried again, not reported as complete. */
  restarted?: boolean;
}

export const MAX_CONTRIBUTIONS = 8;

export interface ConsultationContribution {
  id: number;
  author?: DecisionPerson | undefined;
  kind: "proposal" | "constraint" | "challenge";
  text: string;
  fieldId?: string | undefined;
  createdAt: string;
  /** First round whose branches see this contribution. */
  round: "peer_review" | "contribution_review";
}

export interface ConsultationFollowup {
  askedBy?: DecisionPerson | undefined;
  id: number;
  fieldId: string;
  question: string;
  kind: "clarification" | "reconsideration";
  participantIds: string[];
  createdAt: string;
  resolvedAt: string | null;
  status: "pending" | "complete" | "cancelled";
  responses: ConsultationResponse[];
}

/** A round is published atomically, never while an independent branch is still reasoning. */
export interface Consultation extends DecisionPeople {
  requestedBy?: DecisionPerson | undefined;
  id: number;
  requester: string | null;
  requesterId: string | null;
  task: number;
  title: string;
  description?: string | undefined;
  phase: ConsultationPhase;
  participants: ConsultationParticipant[];
  judgments: ConsultationResponse[];
  reviews: ConsultationResponse[];
  contributions?: ConsultationContribution[];
  contributionReviews?: ConsultationResponse[];
  decisionReviews: ConsultationResponse[];
  votes?: Partial<
    Record<"judgments" | "reviews" | "contributionReviews" | "decisionReviews", ConsultationFieldVotes[]>
  >;
  elicitation?: ElicitationSpec | undefined;
  elicitationId: number | null;
  askHuman: boolean;
  decision: unknown;
  feedback?: DecisionFeedback | undefined;
  progress?: ConsultationProgress | undefined;
  followups?: ConsultationFollowup[];
  reviewDecision: boolean;
  createdAt: string;
  resolvedAt: string | null;
  cancellationReason?: string;
  /** A silent human dismissal, not a cancellation event for select. */
  dismissed?: true;
}

export const consultationAwaitingHuman = (phase: ConsultationPhase) =>
  phase === "awaiting_decision" || phase === "followup";

export const consultationTerminal = (phase: ConsultationPhase) => phase === "complete" || phase === "cancelled";

export interface ConsultationFieldVotes {
  fieldId: string;
  participants: number;
  abstentions: number;
  errors: number;
  missing: number;
  choices: { value: ElicitationAnswer[string]; count: number }[];
}

type ChoiceCount = { value: ElicitationAnswer[string]; count: number };

function responseValue(response: ConsultationResponse, field: ElicitationField) {
  return response.answer && Object.hasOwn(response.answer, field.id) ? response.answer[field.id] : undefined;
}

function tallyResponse(
  field: ElicitationField,
  response: ConsultationResponse,
  tally: ConsultationFieldVotes,
  counts: Map<string, ChoiceCount>,
) {
  if (response.error) {
    tally.errors++;
    return;
  }
  if (response.abstain || response.fieldAdvice?.[field.id]?.abstain) {
    tally.abstentions++;
    return;
  }
  const value = responseValue(response, field);
  if (value === undefined) {
    tally.missing++;
    return;
  }
  addChoice(field, value, counts);
}

function addChoice(field: ElicitationField, value: ElicitationAnswer[string], counts: Map<string, ChoiceCount>) {
  const normalized = field.kind === "multi_choice" && Array.isArray(value) ? [...value].sort() : value;
  const key = JSON.stringify(normalized);
  const previous = counts.get(key);
  counts.set(key, { value: normalized, count: (previous?.count ?? 0) + 1 });
}

/** Count typed values, not prose. Multi-choice value sets are order-insensitive; rankings retain order. */
export function summarizeVotes(c: Consultation, responses: ConsultationResponse[]): ConsultationFieldVotes[] {
  return (c.elicitation?.fields ?? []).map((field) => {
    const counts = new Map<string, ChoiceCount>();
    const tally: ConsultationFieldVotes = {
      fieldId: field.id,
      participants: c.participants.length,
      abstentions: 0,
      errors: 0,
      missing: c.participants.length - responses.length,
      choices: [],
    };
    for (const response of responses) tallyResponse(field, response, tally, counts);
    tally.choices = [...counts.values()];
    return tally;
  });
}
