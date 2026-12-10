import type { ElicitationSpec, ElicitationAnswer } from "./elicitation.ts";

export type ConsultationPhase =
  | "independent"
  | "peer_review"
  | "awaiting_decision"
  | "decision_review"
  | "complete"
  | "cancelled";

interface ConsultationParticipant {
  id: string;
  name: string;
}

export interface ConsultationResponse {
  participantId: string;
  recommendation: string;
  rationale: string;
  dissent?: string | undefined;
  abstain?: boolean;
  abstentionReason?: string | undefined;
  answer?: ElicitationAnswer | undefined;
  confidence?: "low" | "medium" | "high" | undefined;
  assumptions?: string[] | undefined;
  tradeoffs?: string[] | undefined;
  changeCriteria?: string | undefined;
  alternatives?: string[] | undefined;
  error?: string;
  cost?: number;
}

/** A round is published atomically, never while an independent branch is still reasoning. */
export interface Consultation {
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
  decisionReviews: ConsultationResponse[];
  votes?: Partial<Record<"judgments" | "reviews" | "decisionReviews", ConsultationFieldVotes[]>>;
  elicitation?: ElicitationSpec | undefined;
  elicitationId: number | null;
  askHuman: boolean;
  decision: unknown;
  reviewDecision: boolean;
  createdAt: string;
  resolvedAt: string | null;
  cancellationReason?: string;
}

export const consultationTerminal = (phase: ConsultationPhase) => phase === "complete" || phase === "cancelled";

export interface ConsultationFieldVotes {
  fieldId: string;
  participants: number;
  abstentions: number;
  errors: number;
  missing: number;
  choices: { value: ElicitationAnswer[string]; count: number }[];
}

/** Count typed values, not prose. Multi-choice value sets are order-insensitive; rankings retain order. */
export function summarizeVotes(c: Consultation, responses: ConsultationResponse[]): ConsultationFieldVotes[] {
  return (c.elicitation?.fields ?? []).map((field) => {
    const counts = new Map<string, { value: ElicitationAnswer[string]; count: number }>();
    const tally: ConsultationFieldVotes = {
      fieldId: field.id,
      participants: c.participants.length,
      abstentions: 0,
      errors: 0,
      missing: 0,
      choices: [],
    };
    for (const response of responses) {
      if (response.error) {
        tally.errors++;
        continue;
      }
      if (response.abstain) {
        tally.abstentions++;
        continue;
      }
      const value = response.answer?.[field.id];
      if (value === undefined) {
        tally.missing++;
        continue;
      }
      const normalized = field.kind === "multi_choice" && Array.isArray(value) ? [...value].sort() : value;
      const key = JSON.stringify(normalized);
      const previous = counts.get(key);
      counts.set(key, { value: normalized, count: (previous?.count ?? 0) + 1 });
    }
    tally.missing += c.participants.length - responses.length;
    tally.choices = [...counts.values()];
    return tally;
  });
}
