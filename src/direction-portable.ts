import { createHash } from "node:crypto";
import type { DirectionBody, DirectionEdition, DirectionReason } from "./core/tool-results.d.ts";
import { directionSlug } from "./core/direction-path.ts";
import type { Store } from "./store.ts";
import type { Portable } from "./direction-markdown.ts";
import type { DirectionDocument } from "./direction-ledger.ts";
import { validate } from "./direction-validation.ts";

// Hash content, not database identity, absolute paths, object key order or
// Markdown formatting. A citation must not silently follow the next edition.
export function digest(value: unknown) {
  const json = JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  return createHash("sha256").update(json).digest("hex");
}
export const portablePin = /^direction:([a-z0-9][a-z0-9-]{0,63})(?:@([a-f0-9]{64}))?$/;
function web(ref: string) {
  if (!ref.startsWith("https://") || /[\s\p{Cc}]/u.test(ref) || !URL.canParse(ref)) return false;
  const url = new URL(ref);
  return (
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    url.hostname.includes(".") &&
    !/(?:\.local|\.localhost|\.internal|\.\d+)$/i.test(url.hostname)
  );
}
export function checkPortable(item: Portable) {
  const { slug, body: b } = item;
  if (!directionSlug.test(slug)) throw Error("Invalid project slug.");
  validate(b, b.kind === "inquiry");
  if (item.retired && b.kind === "inquiry") throw Error("Research cannot be retired.");
  if (b.parent && !portablePin.test(b.parent)) throw Error("Use a direction:slug reference for a parent goal.");
  const refs = b.reasons.flatMap((r) => r.refs ?? []);
  if (refs.some((r) => !web(r) && !portablePin.test(r)))
    throw Error("Use direction:slug or HTTPS sources without credentials or query parameters.");
  if (b.verdict && !refs.some((r) => portablePin.test(r)))
    throw Error("Share a governing principle or goal before sharing a verdict.");
}
function privateRefs(store: Store, prior: DirectionEdition, r: DirectionReason) {
  return (r.refs ?? []).filter(
    (ref) => !web(ref) && !portablePin.test(ref) && !store.direction.projects.exported(prior.scope, ref),
  );
}
function reason(r: DirectionReason, refs: string[]): DirectionReason {
  return { why: r.why, revisit: r.revisit, ...(refs.length ? { refs } : {}) };
}
export function portable(store: Store, e: DirectionEdition, slug: string) {
  const root = e.scope;
  const projects = store.direction.projects;
  const doc = JSON.parse(store.readStateRevision(e.ref).value) as DirectionDocument;
  let omitted = 0;
  function source(ref: string) {
    if (web(ref) || portablePin.test(ref)) return ref;
    const pin = projects.exported(root, ref);
    return pin ? `direction:${pin.slug}@${pin.digest}` : undefined;
  }
  function projectReason(r: DirectionReason) {
    const refs = (r.refs ?? []).flatMap((ref) => source(ref) ?? []);
    omitted += (r.refs?.length ?? 0) - refs.length;
    return reason(r, refs);
  }
  const body = { ...doc.body, reasons: doc.body.reasons.map(projectReason) };
  if (body.parent) {
    const parent = source(body.parent);
    if (!parent) throw Error("Share the parent goal first.");
    body.parent = parent;
  }
  const item = projects.exported(root, e.ref)?.item ?? { slug, body, ...(doc.retired && { retired: true }) };
  return { item, omitted };
}

// Preserve host-only evidence on an unchanged premise, never attach it to a
// different argument. Even removed evidence remains in the prior edition.
export function localize(
  store: Store,
  item: Portable,
  prior: DirectionEdition | undefined,
  resolve: (ref: string) => string,
) {
  const body: DirectionBody = { ...item.body };
  if (body.parent) body.parent = resolve(body.parent);
  body.reasons = body.reasons.map((r) => {
    const links = (r.refs ?? []).map(resolve);
    const matches = prior?.reasons.filter((p) => p.why === r.why && p.revisit === r.revisit);
    if (prior && matches?.length === 1) {
      links.push(...privateRefs(store, prior, matches[0]!));
    }
    return reason(r, [...new Set(links)]);
  });
  validate(body, body.kind === "inquiry");
  return body;
}
