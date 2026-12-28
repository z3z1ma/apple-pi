import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";
import { selecting } from "./display.ts";

const path = z.string().min(1);
const evidence = z.string().regex(/^(entry|file):\S+$/, "an exact reference: entry:... or file:...");
const note = {
  line: z.number().int().min(1).optional(),
  re: evidence.optional(),
  text: z.string().min(1),
  author: z.string().min(1).optional(),
};
const placed = (n: { line?: number | undefined; re?: string | undefined }) =>
  n.line !== undefined || n.re !== undefined;
const where = "give line, or re";
export const lineNote = z.strictObject(note).refine(placed, where);
const diffNote = z
  .strictObject({ path: path.optional(), side: z.enum(["old", "new"]).optional(), ...note })
  .refine(placed, where);
const text = z.string().regex(/^(entry:\S+\/[^/#\s]+|(?!\w+:)\S.*)$/, "a file path, or entry:<agent>/<entry id>");
const testCase = z.strictObject({
  name: z.string(),
  status: z.enum(["pass", "fail", "skip"]),
  ms: z.number().optional(),
  failure: z.string().optional(),
  ref: evidence.optional(),
});
export const filter = z.string().optional();

export const review = {
  Diff: {
    props: z
      .strictObject({
        path: path.optional(),
        before: text.optional(),
        after: text.optional(),
        file: z.string().nullable().optional(),
        layout: z.enum(["unified", "split"]).optional(),
        annotations: z.array(diffNote).optional(),
      })
      .refine(
        (p) => (p.path ? !p.before && !p.after : p.before && p.after),
        "give path (a patch), or before and after",
      ),
    description:
      'Two versions compared. path: a unified patch (git diff output) in the task directory, one section per file; file shows one file (bind it to FileTree\'s selected; null shows all). Or before and after: two files, or two entries as entry:<agent>/<entry id>, compared by line, and by word for prose. The human picks lines to comment on or attach, marks files viewed and opens unchanged lines when the patched file is at its path. annotations are your notes: under line (path as the patch names it; side "new" by default or "old"), or under the human\'s comment, with re set to the exact reference that comment carried.',
    example: {
      type: "Diff",
      props: {
        before: "entry:Kit/9c1e",
        after: "entry:Ada/41b7",
        annotations: [
          { line: 3, text: "Ada keeps the retry; Kit drops it." },
          { re: "entry:Ada/41b7#L3-L3", text: "Kept on purpose: the socket drops under load." },
        ],
      },
    },
  },
  FileTree: {
    props: z
      .strictObject({
        patch: path.optional(),
        files: z
          .array(z.strictObject({ path, added: z.number().int().optional(), removed: z.number().int().optional() }))
          .optional(),
        selected: z.string().nullable().optional(),
      })
      .refine((p) => p.patch || p.files, "give patch or files"),
    description:
      "The files of a patch (its path, as Diff takes it) or the files you list, by folder, with lines added and removed, comments and viewed marks. Bind selected with $bindState: a pick sets a path, or null for all.",
    example: { type: "FileTree", props: { patch: "review/change.patch", selected: { $bindState: "/file" } } },
  },
  Review: {
    props: z.strictObject({}),
    description:
      "The human's draft comments on every Diff, Code, Output or Image in this view, a jump to each, and one control that puts them in the composer as one message with exact references. After Send each shows at its place with its message. Put one in every view where the human reviews.",
    example: { type: "Review", props: {} },
  },
  Output: {
    props: z.strictObject({ agent: z.string().min(1), command: z.number().int().min(1), filter }),
    description:
      'A foreground command\'s stdout and stderr as recorded (command: the N of "Command N exited with code …"), numbered, with its exit. filter, a regular expression (bind it to a TextInput), keeps matching lines with their true numbers. The human picks lines to comment on or attach.',
    example: { type: "Output", props: { agent: "Mira", command: 12, filter: { $state: "/pattern" } } },
  },
  TestResults: {
    props: z.strictObject({ suites: z.array(z.strictObject({ name: z.string(), cases: z.array(testCase) })) }),
    description:
      "Test suites and cases as you report them: status, ms, failure text and ref to the output lines that show it. Failures open; passes fold to a count. Usually bound to a .json source you write from the runner's report.",
    example: {
      type: "TestResults",
      props: {
        suites: [
          {
            name: "scan",
            cases: [
              { name: "reads to EOF", status: "pass", ms: 3 },
              {
                name: "fixture 117",
                status: "fail",
                ms: 12,
                failure: "expected 4, got 3",
                ref: "entry:Mira/4f2a#stdout:L2-L3",
              },
            ],
          },
        ],
      },
    },
  },
  Image: {
    props: z.strictObject({ path }),
    description:
      "An image in the task directory in a fixed frame. The human fits or zooms it, and drags a region to comment on or attach.",
    example: { type: "Image", props: { path: "shots/after.png" } },
  },
  ImageCompare: {
    props: z.strictObject({ before: path, after: path, layout: z.enum(["side", "slider"]).optional() }),
    description: "Two images in one frame: side by side, each picked as an Image, or one over the other with a slider.",
    example: {
      type: "ImageCompare",
      props: { before: "shots/before.png", after: "shots/after.png", layout: "slider" },
    },
  },
  Gallery: {
    props: z.strictObject({
      images: z.array(z.strictObject({ path, label: z.string().nullish() })),
      selected: z.unknown().optional(),
    }),
    events: ["press"],
    description: `Images in the task directory as a grid of fixed frames; the human marks two to compare them in one frame. ${selecting("image")}`,
    example: {
      type: "Gallery",
      props: {
        images: [
          { path: "shots/before.png", label: "before" },
          { path: "shots/after.png", label: "after" },
        ],
        selected: { $bindState: "/shot" },
      },
    },
  },
} satisfies Record<string, ComponentDef>;
