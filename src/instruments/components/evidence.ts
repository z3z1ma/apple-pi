import { parseStateRef } from "../../core/state-ref.ts";
import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";
import { filter, lineNote } from "./review.ts";

const target = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("state"),
    id: z.string().refine((id) => !!parseStateRef(`state:${id}`), "Expected scope/encoded-key[@revision]"),
  }),
  z.strictObject({ kind: z.literal("entry"), id: z.string().min(1) }),
  z.strictObject({ kind: z.literal("file"), path: z.string().min(1), revision: z.string().optional() }),
]);

export const evidence = {
  Preview: {
    props: z.strictObject({ path: z.string().min(1) }),
    description:
      "A file in the task directory (path relative to it): an image as an image, an HTML file as a live page in an isolated frame that runs its scripts and blocks external resource loads and direct fetches, any other file as text.",
    example: { type: "Preview", props: { path: "a.html" } },
  },
  Ref: {
    props: z.strictObject({ label: z.string(), target }),
    description:
      "A chip that opens exact evidence: an entry as <agent>/<entry id>, state as <scope>/<encoded-key>[@revision], or a file (path relative to the task directory) with an optional sha256:<hex> revision.",
    example: { type: "Ref", props: { label: "measurements", target: { kind: "file", path: "widths.txt" } } },
  },
  Code: {
    props: z.strictObject({
      path: z.string().min(1),
      annotations: z.array(lineNote).optional(),
      filter,
      follow: z.boolean().optional(),
    }),
    description:
      "A file in the task directory as numbered, colored lines, read again as it changes. The human finds, picks lines to comment on or attach. annotations are your notes: under line, or under the human's comment with re set to the exact reference it carried. filter, a regular expression, keeps matching lines with their true numbers. follow keeps a growing file's end in view: for a background command, redirect its output under instruments/ (cmd > instruments/logs/run.log 2>&1) and show that file.",
    example: {
      type: "Code",
      props: { path: "instruments/logs/run.log", filter: { $state: "/pattern" }, follow: true },
    },
  },
  Log: {
    props: z.strictObject({ lines: z.union([z.array(z.string()), z.string()]), follow: z.boolean().optional() }),
    description:
      'Lines of output with their terminal colours, numbered: a stream source\'s lines ({"run": cmd, "stream": true}) or a text. The human searches it, matches counted and marked; follow keeps the end in view while the human is at the end. Only the lines in view are drawn.',
    example: { type: "Log", props: { lines: { $state: "/data/tail" }, follow: true } },
  },
} satisfies Record<string, ComponentDef>;
