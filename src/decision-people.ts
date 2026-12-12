import type { DecisionPerson } from "./core/elicitation.ts";
import { currentPerson } from "./people.ts";

// Store only stable identity and the label at the time, not live authority or session data.
function snapshot({ id, name }: DecisionPerson): DecisionPerson {
  return { id, name };
}

export function decisionTarget(people: DecisionPerson[], to?: string) {
  if (to === undefined || to === "human") return undefined;
  const target = people.find((p) => `person:${p.id}` === to);
  if (!target) throw new Error(`Unknown decision recipient ${to}. Use human or person:<id>.`);
  return snapshot(target);
}

// Only call at a human operation boundary. Background rounds and requester cancellations
// may inherit a request's async context but are not authored by that person.
export function decisionActor({ targetPerson }: { targetPerson?: DecisionPerson | undefined }) {
  const person = currentPerson();
  if (targetPerson && targetPerson.id !== person?.id)
    throw new Error(`Only person:${targetPerson.id} can act on this decision.`);
  return person && snapshot(person);
}

export function attribution(person?: DecisionPerson) {
  return person ? ` (person:${person.id}, ${JSON.stringify(person.name)})` : "";
}
