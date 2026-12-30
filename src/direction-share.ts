import { join, relative } from "node:path";
import { Type } from "typebox";
import type { DirectionEdition, DirectionShare } from "./core/tool-results.d.ts";
import { parseDirectionRef } from "./core/direction-path.ts";
import { defineOperation } from "./operations.ts";
import { projectRoot, replaceProjectFile } from "./direction-files.ts";
import { writeMarkdown, type Portable } from "./direction-markdown.ts";
import { requireOwner } from "./direction-write.ts";
import { checkPortable, digest, portable } from "./direction-portable.ts";
import {
  checkout,
  imported,
  projectResolver,
  refreshProjects,
  validateCheckout,
  forgetCheckout,
} from "./direction-project.ts";
import type { Store } from "./store.ts";

function current(store: Store, ref: string) {
  const pin = parseDirectionRef(ref);
  if (!pin?.revision || pin.lane === "proposal" || store.direction.latest(pin.slug, pin.lane) !== ref)
    throw Error("Share the latest live or research revision.");
  const e = store.direction.find(ref);
  if (projectRoot(e.scope) !== e.scope) throw Error("Only direction scoped to a project root can be shared.");
  return e;
}
function target(e: DirectionEdition, slug: string) {
  if (e.kind === "inquiry") return `docs/research/${slug}.md`;
  return e.kind === "goal" ? "GOALS.md" : "PRINCIPLES.md";
}
type Request = { ref: string; expected?: string; choice?: "local" | "project" };
function destination(root: string, e: DirectionEdition, slug: string) {
  const { files, entries } = checkout(root);
  const entry = entries.get(slug);
  const path = entry?.file.path ?? join(root, target(e, slug));
  const before = files.find((f) => f.path === path)?.text ?? null;
  if (!entry && before !== null && e.kind === "inquiry")
    throw Error("Research path already in use. Choose a different file.");
  return { path, before, entry, entries };
}
function useProject(input: Request, binding?: { conflicts: string[] }) {
  return input.choice === "project" || (!input.choice && !!binding?.conflicts.length);
}
function preview(store: Store, input: Request) {
  const e = current(store, input.ref);
  const root = e.scope;
  const binding = store.direction.projects.get(e.slug);
  const slug = binding?.slug ?? e.slug;
  if (store.direction.projects.list(root).some((b) => b.slug === slug && b.local !== e.slug))
    throw Error("Project identity belongs to another local record.");
  const { path, before, entry, entries } = destination(root, e, slug);
  const fromFile = useProject(input, binding);

  const { item, omitted } = fromFile ? fromProject(entry?.item, binding) : portable(store, e, slug);
  checkPortable(item);
  const conflicts = binding?.conflicts ?? [];
  const after = writeMarkdown(before ?? "", e.kind, [item]);
  entries.set(slug, { item, file: { path, kind: e.kind, text: after } });
  validateCheckout(entries);
  const expected = digest({ ref: e.ref, path, before, after, choice: input.choice, conflicts });
  const result: DirectionShare = {
    text: "Preview only. No file changed.",
    path,
    before,
    after,
    conflicts,
    expected,
    applied: false,
    ref: e.ref,
    omitted,
  };
  return { e, item, result };
}
function fromProject(item?: Portable, binding?: { conflicts: string[] }) {
  if (!binding?.conflicts.length) throw Error("No conflicting checkout revision to import.");
  if (!item) throw Error("No checkout version to use.");
  return { item, omitted: 0 };
}
function apply(store: Store, input: Request) {
  const { e, item, result } = preview(store, input);
  if (!input.expected) return result;
  if (result.expected !== input.expected) throw Error("The preview changed. Review it again.");
  if (result.conflicts.length && !input.choice) throw Error("Choose which version to keep first.");
  const { path, before, after } = result;
  const root = e.scope;
  const projects = store.direction.projects;
  const name = relative(root, path);
  let ref = e.ref;
  if (input.choice === "project") {
    const bindings = new Map(projects.list(root).map((b) => [b.slug, b]));
    ref = imported(store, root, e.slug, name, item, e, projectResolver(store, root, bindings, []));
  }
  // A crash after rename but before commit recovers by matching the now-equal
  // content on the next scan. Never mark a failed write as shared.
  forgetCheckout(store, root);
  projects.remember(root, item, digest(item), ref);
  projects.save({ root, path: name, slug: item.slug, local: e.slug, ref, base: item, status: "synced", conflicts: [] });
  if (input.choice !== "project" && before !== after) replaceProjectFile(root, path, before, after);
  return { ...result, ref, text: `Reconciled ${name}.`, applied: true };
}
export function directionShare(store: Store, changed: () => void) {
  return defineOperation({
    name: "direction_share",
    description:
      "Owner only. Preview an exact edition in project Markdown. Apply with the returned expected digest and same choice. Never commits or pushes.",
    parameters: Type.Object(
      {
        ref: Type.String(),
        choice: Type.Optional(Type.Enum(["project", "local"])),
        expected: Type.Optional(Type.String({ pattern: "^[a-f0-9]{64}$" })),
      },
      { additionalProperties: false },
    ),
    run(caller, input) {
      requireOwner(caller);
      const e = current(store, input.ref);
      refreshProjects(store, e.scope, changed);
      const result = store.transaction(() => apply(store, input));
      if (result.applied) changed();
      return result;
    },
  });
}
