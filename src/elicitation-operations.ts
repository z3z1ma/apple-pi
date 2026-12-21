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
import { defineOperation } from "./operations.ts";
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

function question(cwd: string, { path, options, fields, ...rest }: Static<typeof inline>) {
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
  store.rooms.revise(revise, revision, { kind: "agent", id: owner.id, name: owner.name }, question(cwd, input), reason);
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

export function elicitationOperations(
  store: Store,
  changed: () => void,
  humanNeed: (requester: string, personId?: string) => void,
  sendNotice: (
    owner: Trajectory,
    options: { notice: string; task?: number; refs?: string[]; to?: string },
  ) => Promise<{ text: string; ref: string }>,
) {
  return [
    defineOperation({
      name: "elicit",
      description:
        "Contact people: a short title alone asks for freeform text. Put context in description. Add options for a choice or use path to a decision.json artifact. For a one-way notification instead, use notice with optional to, task, refs (no question or wait). See reference/decisions.md for fields, interactive presentations and revisions. Use to: person:<id> for one decider (default shared). To replace your open question supply revise: ID, revision and reason. Wait with select {elicitation:{id}}.",
      parameters: request,
      run(caller, input) {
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
                question(caller.cwd, spec),
                caller.position(),
                decisionTarget(store.people, to),
              );
        humanNeed(owner.name, record.targetPerson?.id);
        changed();
        return result(record);
      },
    }),
    defineOperation({
      name: "elicitation_get",
      description:
        "Read decision:<id>, its revisions, contributions, invitations and human answer. Structured HTTP results include presentation source.",
      parameters: Type.Object({ id: number }, strict),
      run(_caller, { id }) {
        return result({ ...store.elicitations.get(id), room: store.rooms.get(id) });
      },
    }),
    defineOperation({
      name: "elicitation_cancel",
      description: "Cancel a pending decision (decider or requester only; revision defaults to 1).",
      parameters: Type.Object({ id: number, revision }, strict),
      run(caller, { id, revision }) {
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
      },
    }),
  ];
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
