import { Type } from "typebox";
import { Value } from "typebox/value";
import type { DirectionBody } from "./core/tool-results.d.ts";
import { maxReferenceLength } from "./core/revision.ts";
const strict = { additionalProperties: false };
const text = (maxLength: number) => Type.String({ maxLength, minLength: 1, pattern: "\\S" });
const reference = text(maxReferenceLength);
const optional = (n = 1000) => Type.Optional(text(n));
export const kind = Type.Enum(["principle", "goal", "inquiry"]);
const reason = Type.Object(
  { why: text(1000), revisit: text(1000), refs: Type.Optional(Type.Array(reference, { maxItems: 8 })) },
  strict,
);
export const body = Type.Object(
  {
    kind,
    title: Type.String({ maxLength: 120, pattern: "^[^\\r\\n]*\\S[^\\r\\n]*$" }),
    statement: text(600),
    reasons: Type.Array(reason, { minItems: 1, maxItems: 12 }),
    priority: Type.Optional(Type.Integer({ minimum: 1, maximum: 999 })),
    example: optional(),
    parent: Type.Optional(reference),
    metric: optional(),
    milestone: optional(),
    baseline: optional(),
    target: optional(),
    guardrail: optional(),
    method: optional(),
    test: optional(2000),
    threshold: optional(),
    result: optional(2000),
    guardrailResult: optional(),
    verdict: Type.Optional(Type.Enum(["adopt", "adapt", "reject", "ask"])),
    next: optional(2000),
  },
  strict,
);
const measurements = ["metric", "baseline", "target", "guardrail", "method"];
const fields = {
  principle: { required: ["priority", "example"], optional: [] },
  goal: { required: ["priority", "milestone", ...measurements], optional: ["parent"] },
  inquiry: {
    required: ["test", "threshold"],
    optional: [...measurements, "result", "guardrailResult", "verdict", "next"],
  },
};
function research(b: DirectionBody) {
  if (b.verdict && (!b.next || !b.result)) throw Error("Include the observed result and next step with a verdict.");
  guardrail(b);
}
function guardrail(b: DirectionBody) {
  if (b.result && measurements.some((key) => Object.hasOwn(b, key))) {
    for (const key of ["metric", "baseline", "method", "guardrail", "guardrailResult"])
      if (!Object.hasOwn(b, key)) throw Error(`Measured results require ${key}.`);
  }
  if (b.guardrailResult && !(b.guardrail && b.result))
    throw Error("A guardrail reading requires the guardrail and result.");
}
export function validate(b: DirectionBody, investigate: boolean) {
  if (!Value.Check(body, b)) throw Error("Invalid direction body. Check field types and lengths.");
  if ((b.kind === "inquiry") !== investigate) throw Error("Propose principles or goals. Use investigate for research.");
  const variant = fields[b.kind];
  const allowed = ["kind", "title", "statement", "reasons", ...variant.required, ...variant.optional];
  for (const key of variant.required) if (!Object.hasOwn(b, key)) throw Error(`Missing ${b.kind} field: ${key}.`);
  for (const key of Object.keys(b)) if (!allowed.includes(key)) throw Error(`Unexpected ${b.kind} field: ${key}.`);
  if (investigate) research(b);
  rejectBlanks(b);
  if (Buffer.byteLength(JSON.stringify(b)) > 16384) throw Error("Keep the body within 16 KiB. Cite larger artifacts.");
}
function rejectBlanks(b: DirectionBody) {
  for (const value of [...Object.values(b), ...b.reasons.flatMap((r) => [r.why, r.revisit])]) {
    if (typeof value === "string" && /^(?:none|n\/?a|tbd|todo|[.?!…-]+)[.!]?$/i.test(value.trim()))
      throw Error(`Replace the placeholder “${value}” with a concrete value or describe what remains unknown.`);
  }
}
