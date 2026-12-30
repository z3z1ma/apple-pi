import { relative } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import type { DirectionEdition } from "./core/tool-results.d.ts";
import type { Binding } from "./direction-bindings.ts";
import { projectFiles, projectRoot, type ProjectFile } from "./direction-files.ts";
import { parseMarkdown, type Portable } from "./direction-markdown.ts";
import { mergeDirection } from "./direction-merge.ts";
import { checkPortable, digest, localize, portable, portablePin } from "./direction-portable.ts";
import { append, priorPlan } from "./direction-write.ts";
import type { Store } from "./store.ts";

type Entry = { file: ProjectFile; item: Portable };
export function checkout(root: string, files = projectFiles(root)) {
  const entries = new Map<string, Entry>();
  for (const file of files) collect(root, file, entries);
  return { files, entries };
}
function collect(root: string, file: ProjectFile, entries: Map<string, Entry>) {
  try {
    for (const item of parseMarkdown(file.text, file.kind)) {
      checkPortable(item);
      if (entries.has(item.slug)) throw Error(`Duplicate project identity: ${item.slug}.`);
      entries.set(item.slug, { file, item });
    }
  } catch (error) {
    throw Error(`${relative(root, file.path)}: ${(error as Error).message}`);
  }
}
function latest(store: Store, slug: string) {
  const d = store.direction;
  const ref = d.latest(slug, "live") ?? d.latest(slug, "inquiry");
  return ref ? d.find(ref) : undefined;
}
function reserved(store: Store, slug: string) {
  const proposal = store.direction.latest(slug, "proposal");
  return latest(store, slug) ?? (proposal ? store.direction.find(proposal) : undefined);
}
function available(store: Store, root: string, item: Portable) {
  const { slug } = item;
  const prior = reserved(store, slug);
  if (!prior) return slug;
  if (prior.scope === root && prior.kind === item.body.kind && !store.direction.projects.get(slug)) return slug;
  const id = `${slug.slice(0, 49)}-${digest([root, slug]).slice(0, 14)}`;
  if (reserved(store, id)) throw Error(`Local identity collision: ${id}.`);
  return id;
}
export function imported(
  store: Store,
  root: string,
  local: string,
  path: string,
  item: Portable,
  prior: DirectionEdition | undefined,
  resolve: (r: string) => string,
) {
  const body = localize(store, item, prior, resolve);
  const plan = priorPlan(prior, body);
  const result = append(
    store,
    null,
    body.kind === "inquiry" ? "inquiry" : "live",
    {
      body,
      slug: local,
      scope: root,
      origin: path,
      author: "Project checkout",
      change: `Read from ${path}.`,
      ...(item.retired && { retired: true }),
      ...(plan && { plan }),
      ...(prior && { base: prior.ref }),
    },
    prior?.revision ?? null,
  );
  if (!result.applied || !result.ref) throw Error(`Could not reconcile ${item.slug}.`);
  return result.ref;
}
function merge(store: Store, prior: DirectionEdition | undefined, old: Binding | undefined, item: Portable) {
  if (prior && prior.kind !== item.body.kind) throw Error(`Cannot change the kind of ${item.slug}.`);
  if (!prior) return { here: undefined, merged: item, conflicts: [] };
  try {
    const here = portable(store, prior, item.slug).item;
    const result = mergeDirection(old?.base ?? null, here, item);
    if (result.merged) checkPortable(result.merged);
    return { here, ...result };
  } catch (error) {
    // A native change can depend on an unshared parent or verdict basis.
    // It must not prevent unrelated changes in this checkout from arriving.
    return { here: undefined, merged: undefined, conflicts: [label(error)] };
  }
}
function unchanged(store: Store, old: Binding, prior: DirectionEdition, path: string): Binding {
  const shared = store.direction.projects.exported(old.root, prior.ref);
  return {
    ...old,
    path,
    ref: prior.ref,
    status: shared && same(old.base, shared.item) ? "synced" : "local",
    conflicts: [],
  };
}
function identityFor(store: Store, root: string, entry: Entry, old?: Binding) {
  const { item, file } = entry;
  const { slug } = item;
  const local = old?.local ?? available(store, root, item);
  return { root, slug, local, path: relative(root, file.path) };
}
function reconcile(
  store: Store,
  root: string,
  entry: Entry,
  old: Binding | undefined,
  resolve: (r: string) => string,
): Binding {
  const { item } = entry;
  const identity = identityFor(store, root, entry, old);
  const { local, path } = identity;
  const prior = latest(store, local);
  if (prior && old && same(old.base, item)) return unchanged(store, old, prior, path);
  const { here, merged, conflicts } = merge(store, prior, old, item);
  if (!merged) return { ...identity, ref: prior!.ref, base: old?.base ?? null, status: "conflict", conflicts };
  const ref = same(here, merged) ? prior!.ref : imported(store, root, local, path, merged, prior, resolve);
  const synced = same(merged, item);
  if (synced) store.direction.projects.remember(root, item, digest(item), ref);
  return { ...identity, ref, base: item, status: synced ? "synced" : "local", conflicts: [] };
}
function label(error: unknown) {
  return error instanceof Error ? error.message : "Could not read project direction.";
}
function dependencies(item: Portable) {
  return [item.body.parent, ...item.body.reasons.flatMap((r) => r.refs ?? [])].filter(
    (r): r is string => !!r && portablePin.test(r),
  );
}
function sorted(entries: Map<string, Entry>) {
  const result: Entry[] = [];
  const seen = new Set<string>();
  const visiting = new Set<string>();
  function visit(slug: string) {
    if (seen.has(slug)) return;
    const e = entries.get(slug);
    if (!e) return;
    if (visiting.has(slug)) throw Error(`Circular project sources at ${slug}.`);
    visiting.add(slug);
    for (const ref of dependencies(e.item)) {
      const [, id, hash] = portablePin.exec(ref)!;
      const other = entries.get(id!);
      if (other && (!hash || digest(other.item) === hash)) visit(id!);
    }
    visiting.delete(slug);
    seen.add(slug);
    result.push(e);
  }
  for (const slug of entries.keys()) visit(slug);
  return result;
}
export function projectResolver(store: Store, root: string, bindings: Map<string, Binding>, warnings: string[]) {
  return (ref: string) => {
    const match = portablePin.exec(ref);
    if (!match) return ref;
    const [, slug, hash] = match;
    const b = bindings.get(slug!);
    const pin = hash ? store.direction.projects.resolve(root, slug!, hash) : b?.status === "synced" ? b.ref : undefined;
    if (pin) return pin;
    warnings.push(`Unavailable project citation ${ref}. Kept the original reference.`);
    return ref;
  };
}
function checkRelationships(item: Portable, entries: Map<string, Entry>) {
  const parent = item.body.parent;
  if (parent) {
    const other = entries.get(portablePin.exec(parent)![1]!);
    if (other && other.item.body.kind !== "goal") throw Error(`Expected a goal as parent of ${item.slug}.`);
  }
  if (
    item.body.verdict &&
    !dependencies(item).some((r) => {
      const match = portablePin.exec(r)!;
      const target = entries.get(match[1]!);
      return target ? target.item.body.kind !== "inquiry" : !!match[2];
    })
  )
    throw Error(`No governing principle or goal for ${item.slug}.`);
}
export function validateCheckout(entries: Map<string, Entry>) {
  const order = sorted(entries);
  for (const e of order) checkRelationships(e.item, entries);
  return order;
}
function syncEntries(store: Store, root: string, entries: Map<string, Entry>, warnings: string[]) {
  const projects = store.direction.projects;
  const bindings = new Map(projects.list(root).map((b) => [b.slug, b]));
  const resolve = projectResolver(store, root, bindings, warnings);
  let changed = false;
  function update(next: Binding) {
    if (same(next, bindings.get(next.slug))) return;
    bindings.set(next.slug, next);
    projects.save(next);
    changed = true;
  }
  for (const b of bindings.values()) if (!entries.has(b.slug)) update({ ...b, status: "missing", conflicts: [] });
  for (const e of validateCheckout(entries)) {
    const b = reconcile(store, root, e, bindings.get(e.item.slug), resolve);
    if (b.status === "conflict")
      warnings.push(`${b.slug}: conflicting edits to ${b.conflicts.join(", ")}. Local revision retained.`);
    update(b);
  }
  return changed;
}
// Keep only the last few fingerprints, never file bodies or guessed mtimes.
// Every native edition, including a proposal, invalidates the fast path.
const recent = new WeakMap<Store, Map<string, string>>();
export function forgetCheckout(store: Store, root: string) {
  recent.get(store)?.delete(root);
}
function refresh(store: Store, root: string, changed: () => void, warnings: string[]) {
  const cache = recent.get(store) ?? new Map<string, string>();
  recent.set(store, cache);
  const files = projectFiles(root);
  const fingerprint = digest(files);
  const version = () => fingerprint + ":" + store.direction.projects.cursor();
  if (cache.get(root) === version()) return;
  cache.delete(root);
  const { entries } = checkout(root, files);
  if (entries.size || store.direction.projects.list(root).length) {
    if (store.transaction(() => syncEntries(store, root, entries, warnings))) changed();
  }
  if (warnings.length) return;
  if (cache.size >= 32) cache.clear();
  cache.set(root, version());
}
// Read at the boundaries where a new checkout matters, never while replaying
// history. A bad file must neither partially install a set nor stop an agent.
export function refreshProjects(store: Store, cwd: string, changed: () => void, trajectory?: string, scope?: string) {
  const { dirs, known } = store.direction.projects.roots(cwd, trajectory, scope);
  const warnings: string[] = [];
  for (const root of new Set([...known, ...dirs.map(projectRoot)])) {
    if (!root) continue;
    try {
      refresh(store, root, changed, warnings);
    } catch (error) {
      warnings.push(`Project direction not refreshed; keeping previous records. ${label(error)}`);
    }
  }
  return warnings;
}

export function projectContext(store: Store, cwd: string, id: string, changed: () => void) {
  const warnings = refreshProjects(store, cwd, changed, id);
  return [
    store.direction.ambient(cwd, id),
    warnings.length ? "Checkout reconciliation needs attention. Use direction list to inspect warnings." : undefined,
  ]
    .filter(Boolean)
    .join("\n");
}
