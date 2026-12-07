import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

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
    props: z.strictObject({ path: z.string().min(1) }),
    description: "A file in the task directory as numbered lines, live as it changes. The human can pick lines and attach them to a message as file:<path>@sha256:<hex>#L<a>-L<b>.",
    example: { type: "Code", props: { path: "src/scan.ts" } },
  },
} satisfies Record<string, ComponentDef>;
