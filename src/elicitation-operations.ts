import { Type } from "typebox";
import { decisionFeedbackSchema, elicitationSpecSchema, type Elicitation } from "./core/elicitation.ts";
import { defineOperation } from "./operations.ts";
import { decisionActor, decisionTarget } from "./decision-people.ts";
import type { Store } from "./store.ts";

export function elicitationOperations(
  store: Store,
  changed: () => void,
  humanNeed: (requester: string, personId?: string) => void,
) {
  const idParameters = Type.Object({ id: Type.Integer() }, { additionalProperties: false });
  const result = (record: Elicitation) => ({ text: JSON.stringify(record), elicitation: record });
  return [
    defineOperation({
      name: "elicit",
      description:
        "Ask the human to answer a durable typed form. Use `to`: person:<id> for one recipient (default shared). Fields are required unless required:false; defaults and recommendations are suggestions, not answers. Use select {elicitation:{id}} to wait for answer or cancellation, or elicitation_get to inspect the record.",
      parameters: Type.Object(
        { ...elicitationSpecSchema.properties, to: Type.Optional(Type.String()), task: Type.Optional(Type.Integer()) },
        { additionalProperties: false },
      ),
      run(caller, { task, to, ...spec }) {
        if (!caller.trajectory) throw new Error("Only a trajectory can request a human elicitation.");
        const record = store.elicitations.create(
          caller.trajectory.id,
          task ?? store.focusedTask(caller.trajectory.id)?.id ?? null,
          spec,
          caller.position(),
          decisionTarget(store.people, to),
        );
        humanNeed(caller.trajectory.name, record.targetPerson?.id);
        changed();
        return result(record);
      },
    }),
    defineOperation({
      name: "elicitation_get",
      description: "Read a durable elicitation and its current disposition and structured answer.",
      parameters: idParameters,
      run(_caller, { id }) {
        return result(store.elicitations.get(id));
      },
    }),
    defineOperation({
      name: "elicitation_cancel",
      description: "Cancel a pending elicitation (human or requester only).",
      parameters: idParameters,
      run(caller, { id }) {
        if (caller.trajectory && store.elicitations.owner(id) !== caller.trajectory.id)
          throw new Error("Only the requester or human may cancel an elicitation.");
        const record = store.elicitations.cancel(
          id,
          caller.trajectory ? undefined : decisionActor(store.elicitations.get(id)),
        );
        changed();
        return result(record);
      },
    }),
  ];
}

export function elicitationAnswerOperation(store: Store, changed: () => void) {
  const result = (record: Elicitation) => ({ text: JSON.stringify(record), elicitation: record });
  return defineOperation({
    name: "elicitation_answer",
    description: "Human only: submit a complete structured answer to a pending elicitation.",
    parameters: Type.Object(
      { id: Type.Integer(), answer: Type.Unknown(), feedback: Type.Optional(decisionFeedbackSchema) },
      { additionalProperties: false },
    ),
    run(caller, { id, answer, feedback }) {
      if (caller.trajectory) throw new Error("Only the human may answer an elicitation.");
      const record = store.elicitations.answer(id, answer, feedback, decisionActor(store.elicitations.get(id)));
      changed();
      return result(record);
    },
  });
}
