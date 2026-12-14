// Deliberation is a record of attributed stances, not a vote. Keep an earlier explicit stance
// visible when a later round fails or offers only commentary. Never manufacture a recommendation.
import type { Consultation, ConsultationResponse } from "../core/consultation.ts";
import type { ElicitationAnswer, ElicitationField } from "../core/elicitation.ts";
import { displayElicitationValue as formatFieldValue } from "./elicitation-value.ts";
export { formatFieldValue };

type Value = ElicitationAnswer[string];
type Participant = Consultation["participants"][number];
type StanceStatus = "recommended" | "abstained" | "unanswered" | "error";
export interface FieldTurn {
  stage: string;
  key: string;
  response: ConsultationResponse;
  status: StanceStatus;
  value: Value | undefined;
}
export interface FieldParticipant {
  person: Participant;
  turns: FieldTurn[];
  current: FieldTurn | undefined;
  previous: FieldTurn | undefined;
  latest: FieldTurn | undefined;
}

function fieldTurn(field: ElicitationField, response: ConsultationResponse, key: string, stage: string): FieldTurn {
  const advice = response.fieldAdvice?.[field.id];
  if (response.error) return { key, stage, response, status: "error", value: undefined };
  if (response.abstain || advice?.abstain) return { key, stage, response, status: "abstained", value: undefined };
  const value = response.answer && Object.hasOwn(response.answer, field.id) ? response.answer[field.id] : undefined;
  return { key, stage, response, value, status: value === undefined ? "unanswered" : "recommended" };
}

function participantTurns(consultation: Consultation, field: ElicitationField, person: Participant) {
  const turns: FieldTurn[] = [];
  function add(responses: ConsultationResponse[], key: string, stage: string) {
    const response = responses.find((response) => response.participantId === person.id);
    if (response) turns.push(fieldTurn(field, response, key, stage));
  }
  add(consultation.judgments, "original", "Independent judgment");
  add(consultation.reviews, "review", "Peer review");
  add(consultation.contributionReviews ?? [], "contribution", "Contribution review");
  for (const followup of consultation.followups ?? []) {
    if (followup.fieldId !== field.id || followup.status !== "complete") continue;
    const stage = `${followup.kind === "clarification" ? "Clarification" : "Reconsideration"} #${followup.id}`;
    add(followup.responses, `followup-${followup.id}`, stage);
  }
  add(consultation.decisionReviews, "post", "Post-decision review");
  return turns;
}

const explicit = (turn: FieldTurn) => turn.status === "recommended" || turn.status === "abstained";

export function fieldParticipants(consultation: Consultation, field: ElicitationField): FieldParticipant[] {
  return consultation.participants.map((person) => {
    const turns = participantTurns(consultation, field, person);
    const stances = turns.filter((turn) => turn.key !== "post" && explicit(turn));
    const current = stances.at(-1);
    const previous = current && stances.findLast((turn) => !sameStance(field, turn, current));
    // Preserve the pre-decision stance. Any post-decision review is a separate critique, not a retroactive vote.
    return { person, turns, current, previous, latest: turns.findLast((turn) => turn.key !== "post") };
  });
}

export function sameStance(field: ElicitationField, a: FieldTurn, b: FieldTurn) {
  if (a.status !== b.status) return false;
  return sameAnswer(field, a.value, b.value);
}

export function sameAnswer(field: ElicitationField, left: Value | undefined, right: Value | undefined) {
  if (field.kind === "multi_choice" && Array.isArray(left) && Array.isArray(right))
    return left.length === right.length && left.every((v) => right.includes(v));
  return JSON.stringify(left) === JSON.stringify(right);
}

export function stanceLabel(field: ElicitationField, turn: FieldTurn) {
  if (turn.status === "abstained") return "Abstained";
  if (turn.status === "error") return "Response failed";
  return turn.value === undefined ? "No field answer" : formatFieldValue(field, turn.value);
}

// A shared scale with unchanged units, no baseline implying merit. Normalize internally before subtracting:
// a valid finite proposal may be close to Number.MAX_VALUE, and min-to-max subtraction can overflow.
export function numericScale(values: number[]) {
  const min = values.reduce((a, b) => Math.min(a, b), Infinity);
  const max = values.reduce((a, b) => Math.max(a, b), -Infinity);
  const magnitude = Math.max(Math.abs(min), Math.abs(max));
  const position = (v: number) => {
    if (min === max) return 50;
    const span = max - min;
    const fraction = Number.isFinite(span)
      ? (v - min) / span
      : (v / magnitude - min / magnitude) / (max / magnitude - min / magnitude);
    return Math.max(0, Math.min(100, fraction * 100));
  };
  return { min, max, position };
}
