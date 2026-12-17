import { Type } from "typebox";
import type { DecisionUpdate } from "./browser-contract.ts";
import { defineOperation } from "./operations.ts";
import type { Reference } from "./references.ts";
import type { Store } from "./store.ts";

const decisionRef = Type.String({ pattern: "^(decision|elicitation|consultation):[1-9][0-9]*$" });

// An elicitation opened by a consultation isn't a second decision in history.
function disposition(store: Store, ref: string) {
  const id = Number(ref.split(":")[1]);
  if (!Number.isSafeInteger(id)) throw new Error("Invalid decision ID.");
  if (ref.startsWith("consultation:")) return store.consultations.get(id).phase;
  const parent = store.decisions.parent(id);
  if (parent) throw new Error(`Use consultation:${parent} instead of its linked form ${ref}.`);
  return store.elicitations.get(id).status;
}

export function decisionUpdateOperation(store: Store, changed: () => void, parse: (ref: string) => Reference) {
  return defineOperation({
    name: "decision_update",
    description:
      "Append an attributed observation to an answered elicitation or completed consultation (decision:3 or legacy consultation:2). Cite evidence in refs. Only revisited requires a successor decision ref. Does not change the decision or notify anyone.",
    parameters: Type.Object(
      {
        decision: decisionRef,
        kind: Type.Enum(["implementation", "concern", "outcome", "revisited"]),
        body: Type.String({ minLength: 1, maxLength: 12000 }),
        refs: Type.Array(Type.String({ minLength: 1, maxLength: 500 }), { minItems: 1, maxItems: 32 }),
        successor: Type.Optional(decisionRef),
      },
      { additionalProperties: false },
    ),
    run(caller, { decision, kind, body, refs, successor }) {
      decision = decision.replace(/^decision:/, "elicitation:");
      successor = successor?.replace(/^decision:/, "elicitation:");
      const author = caller.trajectory;
      if (!author) throw new Error("Only a trajectory can report a decision update.");
      if (!body.trim()) throw new Error("A decision update needs a nonempty body.");
      if ((kind === "revisited") !== !!successor) throw new Error("Provide a successor exactly for revisited updates.");
      const { entryId, callId } = caller.position();
      const id = store.transaction(() => {
        if (!["answered", "complete"].includes(disposition(store, decision)))
          throw new Error("Only answered elicitations and completed consultations accept updates.");
        if (successor && (successor === decision || disposition(store, successor) === "cancelled"))
          throw new Error("A successor must be a different, non-cancelled decision.");
        const cites = [...new Set([...refs, ...(successor ? [successor] : [])])].map(parse);
        const observation = store.addObservation(
          {
            body,
            subject: decision,
            refs: cites.map((c) => c.ref),
            author_id: author.id,
            source_entry_id: entryId,
            script_call_id: callId,
          },
          parse(decision),
          cites,
        );
        store.decisions.indexUpdate(observation, decision, kind as DecisionUpdate["kind"], successor);
        return observation;
      });
      changed();
      return { text: `Recorded ${kind} for ${decision} as observation:${id}.`, id, ref: `observation:${id}` };
    },
  });
}
