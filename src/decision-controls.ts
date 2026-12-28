import { Type } from "typebox";
import { validateElicitationAnswer } from "./core/elicitation.ts";
import type { DecisionAuthor } from "./core/decision-room.ts";
import { currentPerson } from "./people.ts";
import { decisionTarget } from "./decision-people.ts";
import { defineOperation, type Caller } from "./operations.ts";
import { expandReferences, parseReference } from "./references.ts";
import type { Store } from "./store.ts";

function author(caller: Caller): DecisionAuthor {
  const person = currentPerson();
  if (caller.trajectory || !person) throw new Error("Sign in to speak as a person.");
  return { kind: "person", id: person.id, name: person.name };
}
function recipient(store: Store, to: string): DecisionAuthor {
  if (to.startsWith("person:")) return { kind: "person", ...decisionTarget(store.people, to)! };
  const { id, name } = store.requireTrajectory(to);
  return { kind: "agent", id, name };
}

// Persist the invitation and its signed mail together. Activation and notifications
// happen after commit. Inviting a person does not transfer the right to answer.
function inviteAgent(store: Store, agent: string, id: number, revision: number, body: string) {
  const ref = `decision:${id}@${revision}`;
  store.acceptMessage(
    {
      send_id: null,
      sender_id: null,
      task_id: null,
      kind: "message",
      body: `Invitation to advise on ${ref} (not authorization to execute). Read elicit({get:${id}}), then publish with send to decision:${id} at revision ${revision}.\n\n${body}`,
      refs: JSON.stringify([ref]),
      is_request: false,
      responder_id: null,
      answers: null,
    },
    [{ trajectory_id: agent, reason: "to", wake: true }],
    [{ ...parseReference(ref), agent: null }],
  );
  store.taskExecution.defer(agent);
}

export function decisionControls(store: Store, changed: () => void, notify: (from: string, to: string) => void) {
  const number = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
  const common = { id: number, revision: number, body: Type.String({ minLength: 1, maxLength: 12000 }) };
  const strict = { additionalProperties: false };
  return [
    defineOperation({
      name: "decision_contribute",
      description: "Signed-in person: publish advice on an open decision, not an answer.",
      parameters: Type.Object(
        {
          ...common,
          refs: Type.Optional(Type.Array(Type.String(), { maxItems: 32 })),
          answer: Type.Optional(Type.Unknown()),
          replyTo: Type.Optional(number),
        },
        strict,
      ),
      run(caller, { id, revision, answer, body, refs, replyTo }) {
        const person = author(caller);
        if (answer !== undefined) validateElicitationAnswer(store.elicitations.get(id).spec, answer, true);
        const contribution = store.rooms.contribute(id, revision, person, {
          body,
          ...(refs && { refs: expandReferences(refs, store.referenceRules().rules) }),
          ...(answer !== undefined && { answer }),
          ...(replyTo && { replyTo }),
        });
        changed();
        return { text: `Published on decision:${id}.`, contribution };
      },
    }),
    defineOperation({
      name: "decision_invite",
      description: "Signed-in person: invite one local agent or person to advise on an open decision.",
      parameters: Type.Object({ ...common, to: Type.String() }, strict),
      run(caller, { id, revision, to, body }) {
        const person = author(caller);
        const target = recipient(store, to);
        const invitation = store.transaction(() => {
          const entry = store.rooms.invite(id, revision, person, target, body);
          if (target.kind === "agent") inviteAgent(store, target.id, id, revision, body);
          return entry;
        });
        if (target.kind === "person") notify(`person:${person.id}`, target.id);
        changed();
        return { text: `Invited ${target.name} to decision:${id}.`, invitation };
      },
    }),
  ];
}
