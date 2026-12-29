import { z } from "zod";
import { MAX_ATTACHMENTS } from "./attachments.ts";
import { sharedAttachment } from "./network-attachments.ts";
import type { NetworkDecision } from "./network.ts";
import type { DecisionContribution } from "./decision-room.ts";
import { validateElicitationAnswer, validateElicitationSpec, type ElicitationSpec } from "./elicitation.ts";

const positive = z.int().positive();
const body = z
  .string()
  .max(12000)
  .refine((s) => !!s.trim());
const answer = z.record(
  z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  z.union([z.boolean(), z.number(), z.string(), z.array(z.string()).max(100)]),
);
export const advisorName = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[^\p{Cc}]+$/u);
export const sharedAdvice = z.strictObject({
  id: z.uuid(),
  decision: positive,
  revision: positive,
  key: z.uuidv4(),
  body,
  answer: answer.optional(),
  replyTo: positive.optional(),
  attachments: z.array(z.uuid()).min(1).max(MAX_ATTACHMENTS).optional(),
  consultation: z.uuid().optional(),
});
const contribution = z.strictObject({
  id: positive,
  revision: positive,
  createdAt: z.iso.datetime(),
  body,
  author: z.strictObject({
    kind: z.literal("person"),
    id: z.string().regex(/^network:[\w-]{1,64}$/),
    name: z.string().min(1).max(324),
  }),
  refs: z.array(z.string()).max(0),
  attachments: z.array(sharedAttachment).min(1).max(MAX_ATTACHMENTS).optional(),
  advisor: advisorName.optional(),
  replyTo: positive.optional(),
  answer: answer.optional(),
});
export function parseContribution(input: unknown): DecisionContribution {
  const { answer, attachments, advisor, replyTo, ...entry } = contribution.parse(input);
  return {
    ...entry,
    ...(answer && { answer }),
    ...(attachments && { attachments }),
    ...(advisor && { advisor }),
    ...(replyTo && { replyTo }),
  };
}

// Never pass a peer's HTML, workspace references or local room data to a shared card.
export function publicSpec({ title, description, fields }: ElicitationSpec): ElicitationSpec {
  return {
    title,
    ...(description !== undefined && { description }),
    fields: fields.map((field) => {
      if (!("options" in field)) return field;
      return {
        ...field,
        options: field.options.map(({ value, label, description }) => ({
          value,
          label,
          ...(description !== undefined && { description }),
        })),
      };
    }),
  };
}
const summary = z.strictObject({
  type: z.enum(["elicitation", "consultation"]),
  id: positive,
  title: z.string(),
  description: z.string().optional(),
  questions: z.array(z.string()).max(100),
});
const card = summary.extend({
  type: z.literal("elicitation"),
  seq: z.int().nonnegative().optional(),
  revision: positive,
  createdAt: z.iso.datetime(),
  status: z.enum(["pending", "answered", "cancelled"]),
  spec: z.unknown(),
  moreContributions: z.literal(true).optional(),
  contributions: z.array(z.unknown()).max(100),
});
function parseDecision(input: unknown): NetworkDecision {
  const item = z.union([summary, card]).parse(input);
  if (!("revision" in item)) return item;
  const { seq, spec, contributions, moreContributions, ...header } = item;
  validateElicitationSpec(spec);
  const entries = contributions.map(parseContribution);
  for (const entry of entries) {
    if (entry.revision !== item.revision) throw new Error("Mismatched decision revision.");
    if (entry.answer) validateElicitationAnswer(spec, entry.answer, true);
  }
  return {
    ...header,
    ...(moreContributions && { moreContributions }),
    ...(seq !== undefined && { seq }),
    spec: publicSpec(spec),
    contributions: entries,
  };
}
export function parseDecisions(input: unknown): NetworkDecision[] {
  return z.array(z.unknown()).max(1024).parse(input).map(parseDecision);
}
