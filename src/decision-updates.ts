import { maxReferenceLength } from "./core/revision.ts";
import type { Static } from "typebox";
import type { DecisionUpdate } from "./browser-contract.ts";
import type { Caller } from "./operations.ts";
import type { Reference } from "./references.ts";
import type { Store } from "./store.ts";
import type { parameters } from "./parameters.ts";

// An elicitation opened by a consultation isn't a second decision in history.
function disposition(store: Store, ref: string) {
  const id = Number(ref.split(":")[1]);
  if (!Number.isSafeInteger(id)) throw new Error("Invalid decision ID.");
  if (ref.startsWith("consultation:")) return store.consultations.get(id).phase;
  const parent = store.decisions.parent(id);
  if (parent) throw new Error(`Use consultation:${parent} instead of its linked form ${ref}.`);
  return store.elicitations.get(id).status;
}

export function recordDecisionUpdate(
  store: Store,
  changed: () => void,
  parse: (ref: string) => Reference,
  caller: Caller,
  input: Static<typeof parameters.record>,
) {
  const { kind, successor: next } = input;
  const body = input.body!;
  const refs = input.refs!;
  if (
    body.length > 12000 ||
    !refs.length ||
    refs.length > 32 ||
    refs.some((ref) => !ref.length || ref.length > maxReferenceLength)
  )
    throw new Error(
      `A decision update needs a body of up to 12000 characters and 1–32 refs of 1–${maxReferenceLength} characters each.`,
    );
  const decision = input.decision!.replace(/^decision:/, "elicitation:");
  const successor = next?.replace(/^decision:/, "elicitation:");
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
}
