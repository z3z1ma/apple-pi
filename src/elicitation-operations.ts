import { currentPerson } from "./people.ts";
import { consultationAwaitingHuman } from "./core/consultation.ts";
import { Type } from "typebox";
import {
  decisionFeedbackSchema,
  elicitationSpecSchema,
  type Elicitation,
  type ElicitationSpec,
} from "./core/elicitation.ts";
import { defineOperation } from "./operations.ts";
import { decisionActor, decisionTarget } from "./decision-people.ts";
import type { createConsultations } from "./consultation.ts";
import type { Store } from "./store.ts";

// Only spend automatic rounds on a small, relevant team considering a concrete trade-off.
// Explicit requests use the normal consultation limits and fail closed, never silently downgrade.
function teamDecision(spec: ElicitationSpec) {
  return Boolean(
    spec.visual ||
    spec.fields.some(
      (field) =>
        field.kind === "ranked_choice" ||
        ("options" in field &&
          (field.recommended !== undefined || field.options.some((option) => option.description || option.visual))),
    ),
  );
}
function automaticReview(store: Store, task: number | null, id: string, spec: ElicitationSpec) {
  if (task === null || !teamDecision(spec) || store.taskExecution.mode(task) !== "enabled") return false;
  const people = store.participants(task);
  return people.length >= 2 && people.length <= 4 && people.some((p) => p.id === id);
}

export function elicitationOperations(
  store: Store,
  start: ReturnType<typeof createConsultations>["start"],
  changed: () => void,
  humanNeed: (requester: string, personId?: string) => void,
) {
  const idParameters = Type.Object({ id: Type.Integer() }, { additionalProperties: false });
  const result = (record: Elicitation) => ({ text: JSON.stringify(record), elicitation: record });
  return [
    defineOperation({
      name: "elicit",
      description:
        "Ask for a human decision. Use visual:{title,html} for interactive, sandboxed previews on the question or options. Substantive team choices automatically get independent advice and peer review (2–4 task participants). Set deliberate:true for consequential task decisions, false for routine preferences. Use `to`: person:<id> for one recipient (default shared). Fields are required unless required:false; defaults and recommendations are suggestions, not answers. Use select {elicitation:{id}} to wait for answer or cancellation, or elicitation_get to inspect the record.",
      parameters: Type.Object(
        {
          ...elicitationSpecSchema.properties,
          deliberate: Type.Optional(Type.Boolean()),
          to: Type.Optional(Type.String()),
          task: Type.Optional(Type.Integer()),
        },
        { additionalProperties: false },
      ),
      run(caller, { task, to, deliberate, ...spec }) {
        if (!caller.trajectory) throw new Error("Only a trajectory can request a human elicitation.");
        const owner = caller.trajectory;
        const scope = task ?? store.focusedTask(owner.id)?.id ?? null;
        const review = deliberate ?? automaticReview(store, scope, owner.id, spec);
        const record = store.transaction(() => {
          const form = store.elicitations.create(
            owner.id,
            scope,
            spec,
            caller.position(),
            decisionTarget(store.people, to),
          );
          if (!review) return form;
          if (scope === null) throw new Error("Deliberation requires a task. Join a relevant task before asking.");
          start(
            caller,
            {
              task: scope,
              title: spec.title,
              ...(spec.description && { description: spec.description }),
              ...(to !== undefined && { to }),
              elicitation: spec,
            },
            form.id,
          );
          return store.elicitations.get(form.id);
        });
        if (!review) humanNeed(owner.name, record.targetPerson?.id);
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
