import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";
import { review } from "./review.ts";

const path = z.string().min(1);
const count = z.number().int().nonnegative();
const file = z.strictObject({
  path,
  previousPath: path.nullish(),
  status: z.string(),
  additions: count,
  deletions: count,
  patch: z.string().nullable(),
});
const { annotations, layout } = review.Diff.props.shape;

export const suppliedPatch = z.strictObject({
  files: z
    .array(file)
    .refine((files) => new Set(files.map((f) => f.path)).size === files.length, "duplicate file path"),
  file: path.nullish(),
  line: z.number().int().positive().nullish(),
  side: z.enum(["old", "new"]).optional(),
  annotations,
  layout,
});

export const gitPatch = {
  GitPatch: {
    props: suppliedPatch
      .partial({ files: true })
      .extend({ path: path.optional() })
      .refine((p) => !!p.path !== !!p.files, "give path or files, not both"),
    events: ["press", "select"],
    description:
      "Git diff with a file navigator. Give path to a unified patch file for comments and exact references, or files (path, previousPath?, status, additions, deletions, patch: raw @@ hunks or null) for a read-only review. Bind file with $bindState (null starts at the first supplied file, or shows all for path); press carries {file}. For files, bind select for a Review selection button carrying {file, side, start, end} (one hunk, 1-based inclusive). Reveal line in file on side (default new). layout and annotations as in Diff.",
    example: { type: "GitPatch", props: { path: "review/change.patch", file: { $bindState: "/file" } } },
  },
} satisfies Record<string, ComponentDef>;
