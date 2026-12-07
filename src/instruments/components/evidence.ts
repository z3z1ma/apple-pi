import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";
import { filter, lineNote } from "./review.ts";

const target = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("entry"), id: z.string().min(1) }),
  z.strictObject({ kind: z.literal("file"), path: z.string().min(1), revision: z.string().optional() }),
]);

export const evidence = {
  Preview: {
    props: z.strictObject({ path: z.string().min(1) }),
    description:
      "A file in the task directory (path relative to it): an image as an image, an HTML file as a live page in an isolated frame that runs its scripts and cannot load other files or reach the network, any other file as text.",
    example: { type: "Preview", props: { path: "a.html" } },
  },
  Ref: {
    props: z.strictObject({ label: z.string(), target }),
    description: "A chip that opens exact evidence: an entry as <agent>/<entry id>, or a file (path relative to the task directory) with an optional sha256:<hex> revision.",
    example: { type: "Ref", props: { label: "measurements", target: { kind: "file", path: "widths.txt" } } },
  },
  Code: {
    props: z.strictObject({ path: z.string().min(1), annotations: z.array(lineNote).optional(), filter, follow: z.boolean().optional() }),
    description:
      "A file in the task directory as numbered, colored lines with its revision, read again at every host change. The human finds, picks lines, comments (the Review collects comments) and attaches them as file:<path>@sha256:<hex>#L<a>-L<b>. annotations are your notes under their line. filter (a regular expression, bindable to state) shows only matching lines with their true numbers and the count hidden. follow keeps a growing file's end in view in a fixed frame: for a background command, redirect its output under instruments/, which the host watches (cmd > instruments/logs/run.log 2>&1), and show that file.",
    example: { type: "Code", props: { path: "instruments/logs/run.log", filter: { $state: "/pattern" }, follow: true } },
  },
} satisfies Record<string, ComponentDef>;
