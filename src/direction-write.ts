import { isDeepStrictEqual } from "node:util";
import { parseDirectionRef } from "./core/direction-path.ts";
import type {
  DirectionBody,
  DirectionEdition,
  DirectionPublish,
  DirectionReview,
  DirectionWrite,
} from "./core/tool-results.d.ts";
import type { DirectionDocument } from "./direction-ledger.ts";
import { appliesTo, directionScope } from "./direction-scope.ts";
import type { Caller } from "./operations.ts";
import { currentPerson } from "./people.ts";
import { expandReferences, parseReference } from "./references.ts";
import type { Store } from "./store.ts";

type Lane = NonNullable<ReturnType<typeof parseDirectionRef>>["lane"];
function author(caller: Caller) {
  if (caller.trajectory) return `agent:${caller.trajectory.name}`;
  const person = currentPerson();
  if (!person) throw Error("Sign in to change direction.");
  return `person:${person.id} (${person.name})`;
}
function conflict(...conflicts: string[]): DirectionWrite {
  return {
    text: `Not applied. Read current direction and compare: ${conflicts.join(", ")}.`,
    applied: false,
    conflicts,
  };
}
export function append(
  store: Store,
  caller: Caller | null,
  lane: Lane,
  doc: DirectionDocument,
  expected: number | null,
): DirectionWrite {
  const key = `direction/${lane}/${doc.slug}`;
  const refs = new Set(doc.body.reasons.flatMap((r) => r.refs ?? []));
  for (const ref of [doc.body.parent, doc.proposal, doc.plan]) if (ref) refs.add(ref);
  const mutation = {
    key,
    value: JSON.stringify(doc),
    refs: [...refs],
    expected,
  };
  const result = store.transactState("workspace", [mutation], {
    actor: caller?.trajectory?.id ?? null,
    ...(caller?.position() ?? { entryId: null, callId: null }),
  });
  if (!result.applied) return conflict(...result.conflicts);
  const { ref, revision } = result.records[0]!.current!;
  if (revision === expected) throw Error("Nothing changed.");
  store.direction.enroll(revision, doc.slug, lane);
  return { text: `Recorded ${ref}.`, applied: true, ref, conflicts: [] };
}
function source(store: Store, written: string) {
  const { ref } = parseReference(written);
  if (store.direction.resolve(ref) === undefined)
    throw Error(`Use an existing exact state or decision revision: ${ref}.`);
  if (parseDirectionRef(ref)) store.direction.find(ref);
  return ref;
}
function parentGoal(store: Store, ref: string, scope: string, slug: string) {
  const address = parseDirectionRef(ref);
  if (!address?.revision || address.lane !== "live") throw Error("Use an exact active goal as parent.");
  const parent = store.direction.find(ref);
  if (
    parent.kind !== "goal" ||
    parent.status !== "active" ||
    parent.project?.status === "missing" ||
    !appliesTo(parent.scope, [scope])
  )
    throw Error("The parent must be an active goal covering this scope.");
  checkChain(store, parent, slug);
}
function checkChain(store: Store, parent: DirectionEdition, slug: string) {
  // Ancestry pins decrease strictly in revision. Don't let an amended root
  // become its own descendant through the old edition.
  let ancestor = parent;
  while (ancestor.slug !== slug) {
    if (!ancestor.parent) return;
    ancestor = store.direction.find(ancestor.parent);
    if (ancestor.status !== "active" || ancestor.project?.status === "missing")
      throw Error("Review the changed parent chain before linking a child goal.");
  }
  throw Error("A goal cannot serve itself, even through an older edition.");
}
function governing(body: DirectionBody) {
  return new Set(body.reasons.flatMap((r) => r.refs ?? []).filter((ref) => parseDirectionRef(ref)?.lane === "live"));
}
function verifySources(store: Store, body: DirectionBody, slug: string, scope: string) {
  if (body.parent) parentGoal(store, body.parent, scope, slug);
  const rules = store.referenceRules().rules;
  const resolved = {
    ...body,
    reasons: body.reasons.map((r) =>
      r.refs ? { ...r, refs: expandReferences(r.refs, rules).map((ref) => source(store, ref)) } : r,
    ),
  };
  if (
    body.verdict &&
    ![...governing(resolved)].some((ref) => {
      const basis = store.direction.find(ref);
      return basis.status !== "retired" && basis.project?.status !== "missing" && appliesTo(basis.scope, [scope]);
    })
  )
    throw Error(
      "Cite the exact adopted principle or goal this verdict answers to in a reason, or record findings without a verdict.",
    );
  return resolved;
}
// An investigation can also be written up after the fact. Never describe a
// changed threshold as the one that was on record before a result arrived.
export function priorPlan(prior: DirectionEdition | undefined, body: DirectionBody) {
  if (!prior || !body.result) return;
  const fields = ["statement", "test", "threshold", "baseline", "target", "metric", "guardrail", "method"] as const;
  if (fields.every((key) => prior[key] === body[key]) && isDeepStrictEqual(governing(prior), governing(body)))
    return prior.result ? prior.plan : prior.ref;
  return;
}
function previous(store: Store, slug: string, lane: Lane) {
  const ref = store.direction.latest(slug, lane);
  return ref ? store.direction.find(ref) : undefined;
}
export function publishDirection(store: Store, caller: Caller, input: DirectionPublish) {
  const { slug, base, expected } = input;
  const lane = publicationLane(store, input);
  const prior = previous(store, slug, lane);
  if ((prior?.revision ?? null) !== expected) return conflict(prior?.ref ?? `direction/${lane}/${slug} absent`);
  const live = store.direction.latest(slug, "live");
  if (lane === "proposal" && base !== live) return conflict(live ?? `direction/live/${slug} absent`);

  return publishEdition(store, caller, input, lane, prior);
}
function publicationLane(store: Store, { slug, action }: DirectionPublish) {
  const lane = action === "investigate" ? "inquiry" : "proposal";
  if (
    store.direction.latest(slug, lane === "proposal" ? "inquiry" : "proposal") ||
    (lane === "inquiry" && store.direction.latest(slug, "live"))
  )
    throw Error("Choose a different slug; this one belongs to another kind of direction.");
  return lane;
}
function publishEdition(store: Store, caller: Caller, input: DirectionPublish, lane: Lane, prior?: DirectionEdition) {
  const { slug, base, change, expected } = input;
  const scope = directionScope(input.scope);
  const existing = prior ?? previous(store, slug, "live");
  if (existing && (existing.scope !== scope || existing.kind !== input.body.kind))
    throw Error("Use a new slug for a different scope or kind.");
  const body = verifySources(store, input.body, slug, scope);
  const plan = priorPlan(prior, body);
  return append(
    store,
    caller,
    lane,
    {
      body,
      scope,
      slug,
      author: author(caller),
      ...(base ? { base } : {}),
      ...(change ? { change } : {}),
      ...(plan ? { plan } : {}),
    },
    expected,
  );
}
function activate(store: Store, caller: Caller, proposal: DirectionEdition, input: DirectionReview) {
  const { slug, base, ref } = proposal;
  const live = previous(store, slug, "live");
  if ((live?.ref ?? null) !== (base ?? null)) return conflict(live?.ref ?? ref);
  return adopt(store, caller, proposal, input, live);
}
function adopt(
  store: Store,
  caller: Caller,
  proposal: DirectionEdition,
  input: DirectionReview,
  live?: DirectionEdition,
) {
  const { slug, scope, base, ref } = proposal;
  if (!isDeepStrictEqual(input.seen ?? [], proposal.changes))
    return conflict(ref, ...proposal.changes.map((x) => x.input));
  if (proposal.parent) parentGoal(store, proposal.parent, scope, slug);
  const { body } = JSON.parse(store.readStateRevision(ref).value) as DirectionDocument;
  return append(
    store,
    caller,
    "live",
    { slug, scope, body, proposal: ref, author: author(caller), change: input.reason, ...(base ? { base } : {}) },
    live?.revision ?? null,
  );
}
function retire(store: Store, caller: Caller, edition: DirectionEdition, reason: string) {
  if (edition.status !== "active") return conflict(edition.ref);
  const doc = JSON.parse(store.readStateRevision(edition.ref).value) as DirectionDocument;
  delete doc.origin;
  return append(
    store,
    caller,
    "live",
    { ...doc, author: author(caller), change: reason, base: edition.ref, retired: true },
    edition.revision,
  );
}
export function reviewDirection(store: Store, caller: Caller, input: DirectionReview): DirectionWrite {
  requireOwner(caller);
  const { action, ref, reason } = input;
  if (!parseDirectionRef(ref)?.revision) throw Error("Review an exact revision.");
  const edition = store.direction.find(ref);
  if (action === "retire") return retire(store, caller, edition, reason);
  if (edition.status !== "pending") return conflict(ref);
  return decide(store, caller, edition, input);
}
export function requireOwner(caller: Caller) {
  if (caller.trajectory || currentPerson()?.role !== "owner")
    throw Error("Only a signed-in host owner can review direction.");
}
function decide(store: Store, caller: Caller, edition: DirectionEdition, input: DirectionReview) {
  const { action, ref, reason } = input;
  const result =
    action === "adopt"
      ? activate(store, caller, edition, input)
      : { text: `Declined ${ref}.`, ref, applied: true, conflicts: [] };
  if (result.applied)
    store.direction.review(edition.revision, action === "adopt" ? "adopted" : "declined", author(caller), reason);
  return result;
}
