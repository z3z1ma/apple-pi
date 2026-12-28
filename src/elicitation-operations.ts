import { expandReferences } from "./references.ts";
import { omitDecisionSource } from "./decision-room.ts";
import { Type, type Static } from "typebox";
import { currentPerson } from "./people.ts";
import { consultationAwaitingHuman } from "./core/consultation.ts";
import {
  decisionFeedbackSchema,
  elicitationSpecSchema,
  validateElicitationSpec,
  type Elicitation,
} from "./core/elicitation.ts";
import { defineOperation, type Caller } from "./operations.ts";
import { decisionActor, decisionTarget } from "./decision-people.ts";
import { loadDecisionSpec } from "./decision-artifacts.ts";
import type { Store, Trajectory } from "./store.ts";

const strict = { additionalProperties: false };
const number = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const text = Type.Optional(Type.String());
const revision = Type.Optional(number);
const inline = Type.Object({
  title: Type.Optional(elicitationSpecSchema.properties.title),
  description: elicitationSpecSchema.properties.description,
  options: Type.Optional(Type.Array(Type.String())),
  path: text,
  refs: Type.Optional(Type.Array(Type.String())),
  fields: Type.Optional(Type.Array(Type.Object({}, { additionalProperties: true }))),
  visual: Type.Optional(
    Type.Object(
      { title: Type.String(), html: Type.String() },
      { ...strict, description: "Preview only. Use path for interactive proposals." },
    ),
  ),
});
const request = Type.Object(
  {
    ...inline.properties,
    notice: text,
    to: text,
    task: Type.Optional(number),
    revise: Type.Optional(number),
    revision,
    reason: text,
  },
  strict,
);

function question(store: Store, cwd: string, input: Static<typeof inline>) {
  const spec = readQuestion(cwd, input);
  return spec.refs ? { ...spec, refs: expandReferences(spec.refs, store.referenceRules().rules) } : spec;
}

function readQuestion(cwd: string, { path, options, fields, ...rest }: Static<typeof inline>) {
  if (path !== undefined) {
    if (options !== undefined || fields !== undefined || Object.keys(rest).length)
      throw new Error("Use path instead of inline question properties.");
    return loadDecisionSpec(cwd, path);
  }
  if (options && fields) throw new Error("Use options or fields, not both.");
  const shortcut = options
    ? { id: "choice", kind: "choice", label: "Choose one", options: options.map((value) => ({ value, label: value })) }
    : { id: "answer", kind: "text", label: "Your answer" };
  const spec: unknown = { ...rest, fields: fields ?? [shortcut] };
  validateElicitationSpec(spec);
  return spec;
}

function reviseQuestion(
  store: Store,
  owner: Trajectory,
  cwd: string,
  { task, to, revise, revision, reason, ...input }: Static<typeof request>,
) {
  if (revise === undefined || revision === undefined || !reason?.trim())
    throw new Error("Supply revise (decision ID), current revision and a reason.");
  if (task !== undefined || to !== undefined)
    throw new Error("A revision cannot reassign a decision. Omit task and to.");
  if (store.elicitations.owner(revise) !== owner.id) throw new Error("Only the requester may revise a decision.");
  store.rooms.revise(
    revise,
    revision,
    { kind: "agent", id: owner.id, name: owner.name },
    question(store, cwd, input),
    reason,
  );
  return store.elicitations.get(revise);
}

function result(record: Elicitation) {
  const ref = `decision:${record.id}`;
  return { ref, text: JSON.stringify({ ...record, ref }, omitDecisionSource), elicitation: record };
}

function questionTask(store: Store, owner: Trajectory, task?: number) {
  return task ?? store.focusedTask(owner.id)?.id ?? null;
}

function noticeOptions({ task, to, refs, notice, ...extra }: Static<typeof request>) {
  if (notice === undefined || Object.keys(extra).length)
    throw new Error("A notice accepts only notice, to, task and refs. Use title to ask a question instead.");
  return { notice, ...(task !== undefined && { task }), ...(to !== undefined && { to }), ...(refs && { refs }) };
}

export function elicitationOperation(
  store: Store,
  changed: () => void,
  humanNeed: (requester: string, personId?: string) => void,
  sendNotice: (
    owner: Trajectory,
    options: { notice: string; task?: number; refs?: string[]; to?: string },
  ) => Promise<{ text: string; ref: string; id: number }>,
) {
  function ask(caller: Caller, input: Static<typeof request>) {
    const owner = caller.trajectory;
    if (!owner) throw new Error("Only a trajectory can request a human elicitation.");
    const { task, to, notice, revise, revision, reason, ...spec } = input;
    if (notice !== undefined) return sendNotice(owner, noticeOptions(input));
    if (revise === undefined && (revision !== undefined || reason !== undefined))
      throw new Error("Only revisions accept revision and reason.");
    const record =
      revise !== undefined
        ? reviseQuestion(store, owner, caller.cwd, input)
        : store.elicitations.create(
            owner.id,
            questionTask(store, owner, task),
            question(store, caller.cwd, spec),
            caller.position(),
            decisionTarget(store.people, to),
          );
    humanNeed(owner.name, record.targetPerson?.id);
    changed();
    return result(record);
  }
  function cancelQuestion(caller: Caller, id: number, revision?: number) {
    if (caller.trajectory && store.elicitations.owner(id) !== caller.trajectory.id)
      throw new Error("Only the requester or human may cancel an elicitation.");
    const linked = store.elicitations.get(id).consultationId;
    if (
      !caller.trajectory &&
      linked &&
      currentPerson()?.role === "member" &&
      !consultationAwaitingHuman(store.consultations.get(linked).phase)
    )
      throw new Error("Members may cancel only an open human decision.");
    const record = store.elicitations.cancel(
      id,
      caller.trajectory ? undefined : decisionActor(store.elicitations.get(id)),
      revision,
    );
    changed();
    return result(record);
  }
  return defineOperation({
    name: "elicit",
    description:
      "Ask a human with title (free text), plus options for a choice, or path to decision.json. Use exact state refs in questions. Shared unless to=person:<id>. Revise with revise:ID, revision and reason. Alternatively notice (one-way, optional to/task/refs), get:ID for history and answer, or cancel:ID for your pending question (revision defaults to 1).",
    parameters: Type.Object(
      { ...request.properties, get: Type.Optional(number), cancel: Type.Optional(number) },
      strict,
    ),
    run(caller, { get, cancel, ...input }) {
      if (get !== undefined) {
        if (cancel !== undefined || Object.keys(input).length) throw new Error("Use get alone.");
        if (!caller.trajectory && currentPerson()?.role === "member")
          throw new Error("Members may use elicit only to cancel.");
        return result({ ...store.elicitations.get(get), room: store.rooms.get(get) });
      }
      if (cancel !== undefined) {
        if (Object.keys(input).some((key) => key !== "revision"))
          throw new Error("Use cancel with optional revision only.");
        return cancelQuestion(caller, cancel, input.revision);
      }
      return ask(caller, input);
    },
  });
}

export function elicitationAnswerOperation(store: Store, changed: () => void) {
  return defineOperation({
    name: "elicitation_answer",
    description: "Human only: submit a complete structured answer to a pending elicitation.",
    parameters: Type.Object(
      { id: number, revision, answer: Type.Unknown(), feedback: Type.Optional(decisionFeedbackSchema) },
      strict,
    ),
    run(caller, { id, answer, feedback, revision }) {
      if (caller.trajectory) throw new Error("Only the human may answer an elicitation.");
      const record = store.elicitations.answer(
        id,
        answer,
        feedback,
        decisionActor(store.elicitations.get(id)),
        revision,
      );
      changed();
      return result(record);
    },
  });
}
