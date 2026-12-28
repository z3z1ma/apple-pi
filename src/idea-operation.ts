import { expandReferences } from "./references.ts";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { ideaRef, ideaSlug, parseIdeaRef, type IdeaPublication } from "./core/ideas.ts";
import { ideaReference, ideaRefs, paperFields } from "./idea-read.ts";
import { defineOperation, type Caller } from "./operations.ts";
import { ideaFieldError } from "./parameters.ts";
import type { Store } from "./store.ts";
const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const parameters = Type.Object(
  {
    action: Type.Enum(["list", "read", "publish", "archive", "restore"]),
    query: Type.Optional(Type.String({ maxLength: 256 })),
    archived: Type.Optional(Type.Boolean()),
    sort: Type.Optional(Type.Enum(["newest", "title"])),
    offset: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
    archiveRevision: Type.Optional(Type.Union([revision, Type.Null()])),
    task: Type.Optional(revision),
    ref: Type.Optional(ideaReference),
    slug: Type.Optional(Type.String({ pattern: ideaSlug.source })),
    ...Type.Partial(paperFields).properties,
    refs: Type.Optional(ideaRefs),
    expected: Type.Optional(Type.Union([revision, Type.Null()])),
  },
  { additionalProperties: false },
);
function base(store: Store, { slug, expected, parent }: IdeaPublication) {
  if (expected !== null) {
    const prior = store.ideas.find(ideaRef(slug, expected));
    if (!prior) throw Error("The base edition is not a paper at that address.");
    if (parent && prior.parent !== parent) throw Error("A revision cannot change the source edition.");
    return prior;
  }
  if (parent) {
    const source = parseIdeaRef(parent);
    if (!source?.revision || source.slug === slug || !store.ideas.find(parent))
      throw Error("Use an exact edition of another idea as parent.");
  }
  return { parent, refs: [] };
}
function sources(store: Store, input: IdeaPublication) {
  const { parent, refs: inherited } = base(store, input);
  const refs = new Set(
    (input.refs ? expandReferences(input.refs, store.referenceRules().rules) : inherited).map((ref) => ref.trim()),
  );
  if (parent) refs.add(parent);
  if (!Value.Check(ideaRefs, [...refs])) throw Error("Use at most 128 references, including the parent.");
  return { parent, refs: [...refs] };
}
function document(store: Store, input: IdeaPublication) {
  const { slug, expected, title, markdown, questions = [], summary = "", change = "" } = input;
  if (!markdown.trim()) throw Error("A paper needs some content.");
  const { parent, refs } = sources(store, input);
  const value = JSON.stringify({ format: "idea/2", title, summary, change, markdown, questions, parent });
  if (Buffer.byteLength(value) > 262144) throw Error("A paper must fit within 256 KiB of JSON.");
  return { key: `ideas/${slug}`, expected, value, refs };
}
function marker(store: Store, slug: string) {
  const key = `idea-archive/${slug}`;
  const row = store.readState("workspace", key)[0];
  if (row && row.value !== "true" && row.value !== "false")
    throw Error(`Inspect workspace state ${key} before changing this paper: expected a boolean.`);
  return { key, archived: row?.value === "true", archiveRevision: row?.revision ?? null, row: row ?? null };
}
function shelve(store: Store, caller: Caller, data: Static<typeof parameters>, changed: () => void) {
  const { slug, expected, archiveRevision, action } = data;
  if (!slug || !expected || archiveRevision === undefined || !store.ideas.find(ideaRef(slug, expected)))
    throw Error("Use the current paper revision as expected.");
  const prior = marker(store, slug);
  if (prior.archiveRevision !== archiveRevision) return archiveResult(false, prior.row);
  const target = action === "archive";
  // Keep a false marker on restore, not absence: an old archive request must
  // still fail after a complete archive/restore cycle on the same edition.
  const write = target === prior.archived ? {} : { value: JSON.stringify(target), refs: [ideaRef(slug, expected)] };
  const { applied, records } = store.transactState(
    "workspace",
    [
      { key: `ideas/${slug}`, expected },
      { key: prior.key, expected: archiveRevision, ...write },
    ],
    { actor: caller.trajectory?.id ?? null, ...caller.position() },
  );
  if (applied) changed();
  return archiveResult(applied, records[1]!.current);
}
function archiveResult(applied: boolean, current: { revision: number; value: string } | null) {
  const result = { applied, archived: current?.value === "true", archiveRevision: current?.revision ?? null };
  return {
    text: applied ? JSON.stringify(result) : "Not applied. Read the current paper and archive status before retrying.",
    ...result,
  };
}
function publish(store: Store, caller: Caller, input: IdeaPublication, changed: () => void) {
  const mutation = document(store, input);
  const status = marker(store, input.slug);
  if (status.archived)
    return {
      text: "Not published. Restore the archived paper first.",
      applied: false,
      edition: store.ideas.find(ideaRef(input.slug)),
    };
  const { applied, records } = store.transactState(
    "workspace",
    [mutation, { key: status.key, expected: status.archiveRevision }],
    {
      actor: caller.trajectory?.id ?? null,
      ...caller.position(),
    },
  );
  const ref = records[0]!.current?.ref;
  const edition = ref ? store.ideas.find(ref) : null;
  if (!applied)
    return {
      text:
        ref && !edition
          ? `Not published. ${ref} contains non-paper state. Inspect it with state or choose another slug.`
          : `Not published. The address has changed. Read ${ref ?? "the current idea list"} before revising.`,
      applied,
      edition,
    };
  changed();
  return { text: `Published ${ref}.`, applied, edition, ref: ref! };
}
export function ideaOperation(store: Store, changed: () => void) {
  function run(caller: Caller, { action, ...data }: Static<typeof parameters>) {
    const error = ideaFieldError(data, action);
    if (error) throw Error(error);
    if (Object.values(data).some((value) => value === undefined))
      throw Error("Omit undefined fields. Use expected:null for a new idea.");
    if (action === "list") {
      const page = store.ideas.list(data);
      return { text: JSON.stringify(page), ...page };
    }
    if (action === "read") {
      const result = store.ideas.read(data.ref!);
      return { text: JSON.stringify(result), ...result };
    }
    if (action === "archive" || action === "restore") return shelve(store, caller, { action, ...data }, changed);
    return publish(store, caller, data as IdeaPublication, changed);
  }
  return defineOperation({
    name: "idea",
    description:
      "List active ideas (task, query, archived:true for archive; offset from nextOffset). Read ref state:workspace/ideas/<slug>[@N]. Publish slug, title, markdown, expected (null for new, head revision to revise); exact parent for a companion. Archive/restore with slug, expected head revision and archiveRevision from read. Use record with exact subject for notes.",
    parameters,
    prepareArguments(input) {
      if (!Value.Check(parameters, input))
        throw Error(
          "Check idea fields, including expected (a positive revision or null), slug and single-line title, refs and questions.",
        );
      return input;
    },
    run,
  });
}
