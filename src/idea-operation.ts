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
    action: Type.Enum(["list", "read", "publish"]),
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
  const refs = new Set((input.refs ?? inherited).map((ref) => ref.trim()));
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
function publish(store: Store, caller: Caller, input: IdeaPublication, changed: () => void) {
  const mutation = document(store, input);
  const { applied, records } = store.transactState("workspace", [mutation], {
    actor: caller.trajectory?.id ?? null,
    ...caller.position(),
  });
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
      const ideas = store.ideas.list(data.task);
      return { text: JSON.stringify(ideas), ideas };
    }
    if (action === "read") {
      const result = store.ideas.read(data.ref!);
      return { text: JSON.stringify(result), ...result };
    }
    return publish(store, caller, data as IdeaPublication, changed);
  }
  return defineOperation({
    name: "idea",
    description:
      "List workspace ideas (optional task), read ref state:workspace/ideas/<slug>[@N], or publish a Markdown paper with slug, title, markdown and expected (null for new, revision number to revise). Use a new slug and exact parent to contribute independently. Write for a reader outside the conversation: introduce the problem, show the evidence, distinguish interpretation from decisions. Use refs for sources, questions for open problems, record with exact subject for a note.",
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
