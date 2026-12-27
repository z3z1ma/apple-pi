import { maxReferenceLength } from "./revision.ts";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";

const strict = { additionalProperties: false };
const label = Type.String({ minLength: 1, maxLength: 500 });
const description = Type.Optional(Type.String({ maxLength: 12000 }));
const value = Type.String({ minLength: 1, maxLength: 12000 });
const values = Type.Array(value, { maxItems: 100, uniqueItems: true });
export const presentationSchema = Type.Object(
  { title: label, html: Type.String({ minLength: 1, maxLength: 64000 }) },
  strict,
);
const visual = Type.Optional(
  Type.Object(presentationSchema.properties, {
    ...strict,
    description: "Self-contained sandboxed HTML preview. Local scripts only; no host API or answer binding.",
  }),
);
const options = Type.Array(Type.Object({ value, label, description, visual }, strict), { minItems: 1, maxItems: 100 });
const common = {
  id: Type.String({ pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" }),
  label,
  description,
  required: Type.Optional(Type.Boolean()),
};
const defaults = <
  T extends
    | ReturnType<typeof Type.String>
    | ReturnType<typeof Type.Array>
    | ReturnType<typeof Type.Boolean>
    | ReturnType<typeof Type.Number>,
>(
  schema: T,
) => ({ default: Type.Optional(schema), recommended: Type.Optional(schema) });
const elicitationFieldSchema = Type.Union([
  Type.Object({ ...common, kind: Type.Literal("text"), ...defaults(value) }, strict),
  Type.Object({ ...common, kind: Type.Literal("boolean"), ...defaults(Type.Boolean()) }, strict),
  Type.Object(
    {
      ...common,
      kind: Type.Literal("number"),
      min: Type.Optional(Type.Number()),
      max: Type.Optional(Type.Number()),
      ...defaults(Type.Number()),
    },
    strict,
  ),
  Type.Object(
    {
      ...common,
      kind: Type.Literal("choice"),
      options,
      allowCustom: Type.Optional(Type.Boolean()),
      ...defaults(value),
    },
    strict,
  ),
  Type.Object(
    {
      ...common,
      kind: Type.Literal("multi_choice"),
      options,
      allowCustom: Type.Optional(Type.Boolean()),
      min: Type.Optional(Type.Integer({ minimum: 0, maximum: 100 })),
      max: Type.Optional(Type.Integer({ minimum: 0, maximum: 100 })),
      ...defaults(values),
    },
    strict,
  ),
  Type.Object({ ...common, kind: Type.Literal("ranked_choice"), options, ...defaults(values) }, strict),
]);
export const elicitationSpecSchema = Type.Object(
  {
    title: label,
    description,
    visual,
    presentations: Type.Optional(Type.Array(presentationSchema, { maxItems: 16 })),
    refs: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: maxReferenceLength }), { maxItems: 32 })),
    fields: Type.Array(elicitationFieldSchema, { minItems: 1, maxItems: 32 }),
  },
  strict,
);
export type ElicitationSpec = Static<typeof elicitationSpecSchema>;
export type ElicitationField = Static<typeof elicitationFieldSchema>;
export type ElicitationAnswer = Record<string, string | string[] | boolean | number>;
export const decisionFeedbackSchema = Type.Object(
  {
    rationale: Type.Optional(Type.String({ minLength: 1, maxLength: 12000 })),
    fields: Type.Optional(
      Type.Record(
        Type.String({ pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" }),
        Type.String({ minLength: 1, maxLength: 4000 }),
      ),
    ),
  },
  strict,
);
export type DecisionFeedback = Static<typeof decisionFeedbackSchema>;

export interface DecisionPerson {
  id: string;
  name: string;
}

export interface DecisionPeople {
  targetPerson?: DecisionPerson | undefined;
  resolvedBy?: DecisionPerson | undefined;
}

export interface Elicitation extends DecisionPeople {
  revision?: number;
  contributionCount?: number;
  invitedPeople?: { id: string; createdAt: string }[];
  /** Lazy detail only; never put historical specs or contributions on the state stream. */
  room?: import("./decision-room.ts").DecisionRoom;
  id: number;
  requester: string | null;
  requesterId: string | null;
  task: number | null;
  spec: ElicitationSpec;
  status: "pending" | "answered" | "cancelled";
  createdAt: string;
  resolvedAt: string | null;
  answer: ElicitationAnswer | null;
  feedback?: DecisionFeedback;
  consultationId?: number;
  /** A silent human dismissal, not a cancellation event for select. */
  dismissed?: true;
}

const nonblank = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 12000;
type ChoiceField = Extract<ElicitationField, { kind: "choice" | "multi_choice" | "ranked_choice" }>;
function minimum(field: Extract<ChoiceField, { kind: "multi_choice" }>) {
  return field.min ?? (field.required === false ? 0 : 1);
}
function maximum(field: Extract<ChoiceField, { kind: "multi_choice" }>) {
  return field.max ?? (field.allowCustom ? 100 : field.options.length);
}
function validChoice(field: ChoiceField, answer: unknown) {
  const allowed = new Set(field.options.map((o) => o.value));
  const valid = (v: unknown) =>
    nonblank(v) && (allowed.has(v) || ("allowCustom" in field && field.allowCustom === true));
  if (field.kind === "choice") return valid(answer);
  if (!Array.isArray(answer) || new Set(answer).size !== answer.length || !answer.every(valid)) return false;
  if (field.kind === "ranked_choice") return answer.length === allowed.size;
  return answer.length >= minimum(field) && answer.length <= maximum(field);
}
function validValue(field: ElicitationField, answer: unknown): boolean {
  switch (field.kind) {
    case "text":
      return nonblank(answer);
    case "boolean":
      return typeof answer === "boolean";
    case "number":
      return (
        typeof answer === "number" &&
        Number.isFinite(answer) &&
        answer >= (field.min ?? -Infinity) &&
        answer <= (field.max ?? Infinity)
      );
    default:
      return validChoice(field, answer);
  }
}
function expectedNumber(field: Extract<ElicitationField, { kind: "number" }>) {
  return `a finite number${field.min === undefined ? "" : ` ≥ ${field.min}`}${field.max === undefined ? "" : ` ≤ ${field.max}`}`;
}
function expectedValue(field: ElicitationField) {
  switch (field.kind) {
    case "number":
      return expectedNumber(field);
    case "boolean":
      return "true or false";
    case "text":
      return "nonblank text up to 12,000 characters";
    case "choice":
      return field.allowCustom ? "a nonblank string" : "one listed option value";
    case "multi_choice":
      return `an array of ${minimum(field)}–${maximum(field)} distinct ${field.allowCustom ? "strings" : "option values"}`;
    case "ranked_choice":
      return "an array containing every option value exactly once";
  }
}
function checkValue(field: ElicitationField, answer: unknown) {
  if (!validValue(field, answer))
    throw new Error(`Invalid answer for field ${field.id}. Expected ${expectedValue(field)}.`);
}
function validateChoices(field: ChoiceField) {
  if (
    new Set(field.options.map((o) => o.value)).size !== field.options.length ||
    field.options.some((o) => !o.label.trim() || !o.value.trim())
  )
    throw new Error(`Invalid or duplicate options for ${field.id}.`);
  if (field.kind !== "multi_choice") return;
  if (minimum(field) > maximum(field) || (!field.allowCustom && maximum(field) > field.options.length))
    throw new Error(`Invalid choice limits for ${field.id}.`);
}
function validateField(field: ElicitationField) {
  if (!field.label.trim()) throw new Error(`Blank label for ${field.id}.`);
  if (field.kind === "number" && (field.min ?? -Infinity) > (field.max ?? Infinity))
    throw new Error(`Invalid number limits for ${field.id}.`);
  if ("options" in field) validateChoices(field);
  if (field.default !== undefined) checkValue(field, field.default);
  if (field.recommended !== undefined) checkValue(field, field.recommended);
}
function validateVisuals(spec: ElicitationSpec) {
  const visuals = [
    spec.visual,
    ...(spec.presentations ?? []),
    ...spec.fields.flatMap((field) => ("options" in field ? field.options.map((option) => option.visual) : [])),
  ].filter((item) => item !== undefined);
  // Bound live sandbox count independently of the serialized size limit.
  if (visuals.length > 16) throw new Error("Use at most 16 visuals per elicitation.");
  for (const item of visuals) {
    if (!item.title.trim() || !item.html.trim()) throw new Error("Visuals require a title and HTML.");
  }
}
export function validateElicitationSpec(input: unknown): asserts input is ElicitationSpec {
  if (!Value.Check(elicitationSpecSchema, input)) throw new Error("Invalid elicitation specification.");
  if (!input.title.trim() || new Set(input.fields.map((f) => f.id)).size !== input.fields.length)
    throw new Error("Elicitation requires a title and unique field IDs.");
  input.fields.forEach(validateField);
  validateVisuals(input);
  if (JSON.stringify(input).length > 128000) throw new Error("Elicitation specification is too large.");
}

export function validateDecisionFeedback(
  spec: ElicitationSpec | undefined,
  input: unknown,
): asserts input is DecisionFeedback {
  if (!Value.Check(decisionFeedbackSchema, input) || JSON.stringify(input).length > 128000)
    throw new Error("Invalid decision feedback.");
  if (input.rationale !== undefined && !input.rationale.trim()) throw new Error("Blank decision rationale.");
  for (const [key, text] of Object.entries(input.fields ?? {})) {
    if (!spec?.fields.some((f) => f.id === key)) throw new Error(`Unknown feedback field ${key}.`);
    if (!text.trim()) throw new Error(`Blank feedback for field ${key}.`);
  }
}

function validateAnswerField(field: ElicitationField, answer: Record<string, unknown>, partial: boolean) {
  if (Object.hasOwn(answer, field.id)) checkValue(field, answer[field.id]);
  else if (!partial && field.required !== false) throw new Error(`Missing answer for field ${field.id}.`);
}

/** Contributions and draft proposals may omit required fields; only the final answer must be complete. */
export function validateElicitationAnswer(
  spec: ElicitationSpec,
  input: unknown,
  partial = false,
): asserts input is ElicitationAnswer {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Answer must be an object keyed by field ID.");
  const answer = input as Record<string, unknown>;
  for (const key of Object.keys(answer))
    if (!spec.fields.some((f) => f.id === key)) throw new Error(`Unknown answer field ${key}.`);
  for (const field of spec.fields) validateAnswerField(field, answer, partial);
  if (JSON.stringify(input).length > 128000) throw new Error("Elicitation answer is too large.");
}
