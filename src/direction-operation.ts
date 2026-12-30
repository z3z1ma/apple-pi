import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { directionSlug, parseDirectionRef } from "./core/direction-path.ts";
import { maxReferenceLength } from "./core/revision.ts";
import type { DirectionEdition, DirectionPublish } from "./core/tool-results.d.ts";
import { defineOperation } from "./operations.ts";
import { directionFieldError } from "./parameters.ts";
import type { Store } from "./store.ts";
import { refreshProjects } from "./direction-project.ts";
import { publishDirection, reviewDirection, requireOwner } from "./direction-write.ts";
import { body, kind, validate } from "./direction-validation.ts";
const strict = { additionalProperties: false };
const text = (maxLength: number) => Type.String({ maxLength, minLength: 1, pattern: "\\S" });
const reference = text(maxReferenceLength);
const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const params = Type.Object(
  {
    action: Type.Enum(["list", "read", "propose", "investigate"]),
    ...Type.Partial(
      Type.Object({
        slug: Type.String({ pattern: directionSlug.source }),
        scope: text(4096),
        body,
        base: Type.Union([reference, Type.Null()]),
        expected: Type.Union([revision, Type.Null()]),
        change: text(1000),
        ref: reference,
        task: revision,
        input: reference,
        kind,
        query: Type.String({ maxLength: 256 }),
        status: Type.Enum(["active", "retired", "pending", "declined", "inquiry"]),
        limit: Type.Integer({ minimum: 1, maximum: 100 }),
        offset: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
      }),
    ).properties,
  },
  strict,
);
const isPublication = (action: string): action is DirectionPublish["action"] =>
  action === "propose" || action === "investigate";
function publication({ action, slug, scope, body, expected, base, change }: Static<typeof params>): DirectionPublish {
  if (!slug || !scope || !body || expected === undefined || !isPublication(action))
    throw Error("Supply slug, scope, body and expected.");
  if (expected !== null && !change) throw Error("Explain what changed and why.");
  validate(body, action === "investigate");
  return {
    action,
    slug,
    scope,
    body,
    expected,
    ...(base !== undefined ? { base } : {}),
    ...(change ? { change } : {}),
  };
}
// Keep the model preview navigable even when one investigation has years of
// history. Scripts and the reader receive the complete structured result.
function pointer({ ref, kind, title, scope, status, changes, verdict, priority, project, origin }: DirectionEdition) {
  return {
    ref,
    kind,
    title,
    scope,
    status,
    priority,
    verdict,
    project,
    origin,
    ...(changes.length && { changedInputs: changes.length }),
  };
}
function preview(result: ReturnType<Store["direction"]["read"]>) {
  const { history, related, notes, ...rest } = result;
  return JSON.stringify({
    ...rest,
    history: history.slice(0, 12).map(pointer),
    related: related.slice(0, 20).map(pointer),
    notes: notes.slice(0, 5).map(({ id, body }) => ({ id, body: body.length > 500 ? body.slice(0, 500) + "…" : body })),
    totals: { history: history.length, related: related.length, notes: notes.length },
    more: "Use apple-pi direction with the same JSON for full history, related editions and notes.",
  });
}
function knownScope(store: Store, ref?: string) {
  if (!ref) return;
  const key = parseDirectionRef(ref);
  if (!key) return;
  const head = store.direction.latest(key.slug, key.lane);
  return head ? store.direction.find(head).scope : undefined;
}
export function directionOperation(store: Store, changed: () => void) {
  return defineOperation({
    name: "direction",
    description:
      "Principles, goals and empirical research. List applicable heads (scope: all for all projects); read exact state:workspace/direction/<live|proposal|inquiry>/<slug>[@N]. Propose priority plus example (principle) or metric, baseline, target, milestone, guardrail, method (goal). Only owners adopt. Investigate with test + threshold before spending; add result and guardrailResult for measurements. Verdict requires next + exact live principle or goal among reason refs; findings alone allowed. Writes require scope (absolute directory or workspace), expected (same lane revision or null), change on revision; propose also base (live ref or null).",
    parameters: params,
    prepareArguments(input) {
      if (!Value.Check(params, input))
        throw Error("Check direction fields and types. Use exact references; expected is a positive revision or null.");
      return input;
    },
    run(caller, { action, ...rest }) {
      const error = directionFieldError(rest, action);
      if (error) throw Error(error);
      const warnings = refreshProjects(
        store,
        caller.cwd,
        changed,
        caller.trajectory?.id,
        rest.scope ?? knownScope(store, rest.ref),
      );
      if (action === "read") {
        const result = store.direction.read(rest.ref!, warnings);
        return { text: preview(result), ...result };
      }
      if (action === "list") {
        const result = store.direction.list(rest, caller.cwd, caller.trajectory?.id, warnings);
        return { text: JSON.stringify({ ...result, entries: result.entries.map(pointer) }), ...result };
      }
      const input = publication({ action, ...rest });
      const result = store.transaction(() => publishDirection(store, caller, input));
      if (result.applied) changed();
      return result;
    },
  });
}
const review = Type.Object(
  {
    action: Type.Enum(["adopt", "decline", "retire"]),
    ref: reference,
    reason: text(1000),
    seen: Type.Optional(
      Type.Array(Type.Object({ input: reference, current: Type.Union([reference, Type.Null()]) }, strict), {
        maxItems: 128,
      }),
    ),
  },
  strict,
);
export function directionReview(store: Store, changed: () => void) {
  return defineOperation({
    name: "direction_review",
    description:
      "Owner only. Adopt or decline an exact proposal, or retire an exact active revision. Include reason and on adoption acknowledge any changed inputs with seen.",
    parameters: review,
    run(caller, input) {
      requireOwner(caller);
      refreshProjects(store, store.direction.find(input.ref).scope, changed);
      const result = store.transaction(() => reviewDirection(store, caller, input));
      if (result.applied) changed();
      return result;
    },
  });
}
