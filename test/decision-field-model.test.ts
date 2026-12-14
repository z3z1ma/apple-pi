import assert from "node:assert/strict";
import { test } from "node:test";
import type { Consultation, ConsultationResponse, ConsultationFollowup } from "../src/core/consultation.ts";
import type { ElicitationField, ElicitationAnswer } from "../src/core/elicitation.ts";
import { fieldParticipants, numericScale, stanceLabel } from "../src/ui/decision-field-model.ts";

const options = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
];
const field: ElicitationField = { kind: "choice", id: "plan", label: "Plan", options };
const person = { id: "mira", name: "Mira" };
const response = (answer?: ElicitationAnswer, more?: Partial<ConsultationResponse>): ConsultationResponse => ({
  participantId: person.id,
  recommendation: "Advice",
  rationale: "Reasoning",
  answer,
  ...more,
});
const consultation = (more: Partial<Consultation>): Consultation => ({
  id: 1,
  requester: null,
  requesterId: null,
  task: 1,
  title: "Decision",
  phase: "awaiting_decision",
  participants: [person],
  judgments: [],
  reviews: [],
  decisionReviews: [],
  elicitationId: null,
  askHuman: true,
  decision: null,
  reviewDecision: false,
  createdAt: "2026-12-11T00:00:00Z",
  resolvedAt: null,
  ...more,
});
const clarification = (more: Partial<ConsultationFollowup>): ConsultationFollowup => ({
  id: 2,
  fieldId: "plan",
  question: "Explain",
  kind: "clarification",
  participantIds: [person.id],
  createdAt: "2026-12-11T00:00:00Z",
  resolvedAt: "2026-12-11T01:00:00Z",
  status: "complete",
  responses: [],
  ...more,
});

test("a clarification that does not recommend a value cannot erase an attributed stance; post-decision critique isn't pre-decision advice", () => {
  const [participant] = fieldParticipants(
    consultation({
      judgments: [response({ plan: "a" })],
      reviews: [response({ plan: "b" })],
      followups: [
        clarification({
          responses: [response(undefined, { fieldAdvice: { plan: { rationale: "Additional reasons" } } })],
        }),
      ],
      decisionReviews: [response({ plan: "a" })],
    }),
    field,
  );
  assert.equal(participant!.current?.value, "b");
  assert.equal(participant!.previous?.value, "a");
  assert.equal(participant!.latest?.status, "unanswered");
  assert.deepEqual(
    participant!.turns.map((t) => t.stage),
    ["Independent judgment", "Peer review", "Clarification #2", "Post-decision review"],
  );
});

test("field-specific abstention replaces prior advice but an error does not masquerade as abstention", () => {
  const [participant] = fieldParticipants(
    consultation({
      judgments: [response({ plan: "a" })],
      reviews: [response(undefined, { fieldAdvice: { plan: { abstain: true, abstentionReason: "Uncertain" } } })],
      followups: [clarification({ responses: [response(undefined, { error: "Unavailable" })] })],
    }),
    field,
  );
  assert.equal(participant!.current?.status, "abstained");
  assert.equal(participant!.previous?.value, "a");
  assert.equal(participant!.latest?.status, "error");
  assert.equal(stanceLabel(field, participant!.current!), "Abstained");
  assert.equal(stanceLabel(field, participant!.latest!), "Response failed");
});

test("unsealed and unrelated follow-ups do not change a question's advice", () => {
  const [participant] = fieldParticipants(
    consultation({
      judgments: [response({ plan: "a" })],
      followups: [
        clarification({ status: "pending", resolvedAt: null, responses: [response({ plan: "b" })] }),
        clarification({ id: 3, fieldId: "other", responses: [response({ plan: "b" })] }),
      ],
    }),
    field,
  );
  assert.equal(participant!.current?.value, "a");
  assert.equal(participant!.turns.length, 1);
});

test("multi-choice order is immaterial, ranking order is a stance change", () => {
  const input = consultation({
    judgments: [response({ plan: ["a", "b"] })],
    reviews: [response({ plan: ["b", "a"] })],
  });
  const [multi] = fieldParticipants(input, { id: "plan", label: "Plan", kind: "multi_choice", options });
  const [ranking] = fieldParticipants(input, { id: "plan", label: "Plan", kind: "ranked_choice", options });
  assert.equal(multi!.previous, undefined);
  assert.deepEqual(ranking!.previous?.value, ["a", "b"]);
  assert.deepEqual(ranking!.current?.value, ["b", "a"]);
});

test("false, zero, and an empty multi-choice set remain explicit recommendations", () => {
  const cases: [ElicitationField, ElicitationAnswer[string]][] = [
    [{ id: "plan", label: "Flag", kind: "boolean" }, false],
    [{ id: "plan", label: "Amount", kind: "number" }, 0],
    [{ id: "plan", label: "Bundle", kind: "multi_choice", options, min: 0 }, []],
  ];
  for (const [field, value] of cases) {
    const [participant] = fieldParticipants(consultation({ judgments: [response({ plan: value })] }), field);
    assert.equal(participant!.current?.status, "recommended");
    assert.deepEqual(participant!.current?.value, value);
  }
});

test("numeric recommendations share a scale without hiding equal or extreme finite positions", () => {
  const scale = numericScale([-2, 0, 2]);
  assert.equal(scale.position(-2), 0);
  assert.equal(scale.position(0), 50);
  assert.equal(scale.position(2), 100);
  assert.equal(numericScale([0, 0]).position(0), 50);
  const wide = numericScale([-Number.MAX_VALUE, Number.MAX_VALUE]);
  assert.equal(wide.position(0), 50);
  assert.equal(wide.position(-Number.MAX_VALUE), 0);
  assert.equal(wide.position(Number.MAX_VALUE), 100);
  const narrow = numericScale([1, 1 + Number.EPSILON]);
  assert.equal(narrow.position(1), 0);
  assert.equal(narrow.position(1 + Number.EPSILON), 100);
});

test("a review responding to human contributions can revise a position before focused follow-ups", () => {
  const [participant] = fieldParticipants(
    consultation({
      judgments: [response({ plan: "a" })],
      reviews: [response({ plan: "a" })],
      contributionReviews: [response({ plan: "b" })],
      followups: [clarification({ responses: [response()] })],
    }),
    field,
  );
  assert.equal(participant!.current?.stage, "Contribution review");
  assert.equal(participant!.current?.value, "b");
  assert.equal(participant!.previous?.stage, "Peer review");
  assert.equal(participant!.latest?.stage, "Clarification #2");
});
