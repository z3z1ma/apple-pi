import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";
import { lineNote } from "./review.ts";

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
    props: z.strictObject({ path: z.string().min(1), annotations: z.array(lineNote).optional() }),
    description:
      "A file in the task directory as numbered, colored lines with its revision, live as it changes. The human searches it, jumps to a line, picks lines, comments on them (the Review strip collects comments) and attaches them as file:<path>@sha256:<hex>#L<a>-L<b>. annotations are your notes, drawn under their line as yours.",
    example: { type: "Code", props: { path: "src/scan.ts", annotations: [{ line: 3, text: "Reads past the last byte when the input ends in a quote." }] } },
  },
} satisfies Record<string, ComponentDef>;
