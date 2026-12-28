import { gitPatch } from "./git-patch.ts";
import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

const commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, "use a full commit ID");
const revision = z.string().min(1).max(256);
const selected = commit.nullish();
const picker =
  " Bind selected to a full commit ID; press carries that ID (null clears). In HTML, opens in a host panel and returns only a commit the human explicitly shares.";
export const git = {
  ...gitPatch,
  GitWorkspace: {
    props: z.strictObject({ commit: selected }),
    description:
      "Open the native Git workspace in a host dialog, optionally at one exact local commit. The human can explore history, compare, review, ask contributors, and operate on the repository with the usual Git controls. No command or mutation is supplied by the app.",
    example: { type: "GitWorkspace", props: {} },
  },
  GitHistory: {
    props: z.strictObject({ revision: revision.nullish(), selected }),
    events: ["press"],
    description:
      "Searchable native commit graph of the current project, optionally from a ref or commit. Inspect a commit or compare revisions." +
      picker,
    example: { type: "GitHistory", props: { revision: "HEAD", selected: { $bindState: "/commit" } } },
  },
  GitRefs: {
    props: z.strictObject({ selected }),
    events: ["press"],
    description: "Search branches and tags in the current project. Selecting a tip never checks it out." + picker,
    example: { type: "GitRefs", props: { selected: { $bindState: "/commit" } } },
  },
  GitCompare: {
    props: z
      .strictObject({
        source: z.enum(["unstaged", "staged", "untracked"]).optional(),
        base: revision.optional(),
        target: revision.nullish(),
        file: z.string().min(1).nullish(),
      })
      .refine(
        (p) => !(p.source && (p.base || p.target !== undefined)) && (!p.base || p.target !== undefined),
        "give source or a target with optional base",
      ),
    events: ["press"],
    description:
      "Review changed files in the current project. Compare base to target (Git revisions), target alone to its first parent, or choose source (default unstaged). A null target waits for selection. file highlights a repository-relative path; picking captures exact evidence for line review. Bind file or listen for press (path). In HTML the human can share a path from a host panel.",
    example: { type: "GitCompare", props: { base: "HEAD~3", target: "HEAD", file: { $bindState: "/file" } } },
  },
} satisfies Record<string, ComponentDef>;

export const gitRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("GitWorkspace"), props: git.GitWorkspace.props }),
  z.strictObject({ type: z.literal("GitHistory"), props: git.GitHistory.props }),
  z.strictObject({ type: z.literal("GitRefs"), props: git.GitRefs.props }),
  z.strictObject({ type: z.literal("GitCompare"), props: git.GitCompare.props }),
]);
export type GitRequest = z.infer<typeof gitRequest>;
