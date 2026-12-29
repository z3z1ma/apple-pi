import { Type, type Static } from "typebox";
import type { ElicitationAnswer } from "./core/elicitation.ts";
import { loadDecisionVisual } from "./decision-artifacts.ts";
import type { Caller } from "./operations.ts";
import { parameters } from "./parameters.ts";
import type { Reference } from "./references.ts";
import type { Store } from "./store.ts";

// Keep human-authored view proposals on the ordinary mail schema. Only agents
// can use this route; people contribute with their authenticated UI operation.
const advice = {
  revision: Type.Optional(Type.Integer({ minimum: 1 })),
  // The room validates the exact values against the revision's field types.
  // A union of primitive types here would let tool coercion rewrite them.
  answer: Type.Optional(Type.Unsafe<ElicitationAnswer>({ type: "object" })),
  path: Type.Optional(Type.String({ minLength: 1 })),
  replyTo: Type.Optional(Type.Integer({ minimum: 1 })),
};
export const sendParameters = Type.Object({
  ...parameters.send.properties,
  publishAttachments: Type.Optional(Type.Boolean({ description: "Human only: share files with chat readers." })),
  request: Type.Optional(Type.String({ description: "One agent whose reply is needed." })),
  answers: Type.Optional(Type.Integer()),
  ...advice,
});
export const decisionMailHelp =
  ' To publish advice (not a human decision), use only to:["decision:42"], revision, message and optional refs, answer (field values), path (local HTML) or replyTo (contribution ID).';

// Check the entire envelope before fanout, retry key generation or remote
// delivery. Never silently drop a proposal or send part of a mixed audience.
const allowed = new Set(["message", "to", "refs", ...Object.keys(advice)]);
export function decisionTarget(input: { to?: string[]; request?: string }) {
  const { to = [], request = "" } = input;
  const names = [...to, request];
  const addressed = names.some((name) => /(?:^|\/)\s*@?decision:/i.test(name));
  if (!addressed && !Object.keys(advice).some((key) => Object.hasOwn(input, key))) return undefined;
  const match = /^decision:([1-9]\d*)$/.exec((to[0] ?? "").trim());
  const id = Number(match?.[1]);
  if (!Number.isSafeInteger(id) || to.length !== 1)
    throw new Error('Decision advice requires one local destination, e.g. to:["decision:42"].');
  const extra = Object.keys(input).find((key) => !allowed.has(key));
  if (extra !== undefined) throw new Error(`Decision advice does not accept ${extra}.`);
  return id;
}

export function contributeMail(
  store: Store,
  caller: Caller,
  id: number,
  { message, revision, refs, answer, path, replyTo }: Static<typeof sendParameters>,
  parse: (ref: string) => Reference,
) {
  const agent = caller.trajectory;
  if (!agent || agent.id === "workspace") throw new Error("Only an agent can send advice to a decision.");
  if (revision === undefined) throw new Error(`Provide the revision from elicit({get:${id}}).`);
  const author = { kind: "agent" as const, id: agent.id, name: agent.name };
  const contribution = store.rooms.contribute(id, revision, author, {
    body: message,
    refs: (refs ?? []).map((ref) => parse(ref).ref),
    ...(answer !== undefined && { answer }),
    ...(replyTo !== undefined && { replyTo }),
    ...(path !== undefined && { visual: loadDecisionVisual(caller.cwd, path) }),
  });
  return {
    ref: `decision:${id}`,
    contributionId: contribution.id,
    revision,
    text: `Published contribution ${contribution.id} on decision:${id} revision ${revision}. The decision is still open.`,
  };
}
