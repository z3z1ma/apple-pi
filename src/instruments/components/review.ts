import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

const path = z.string().min(1);
const note = { line: z.number().int().min(1), text: z.string().min(1), author: z.string().min(1).optional() };
export const lineNote = z.strictObject(note);
const diffNote = z.strictObject({ path, side: z.enum(["old", "new"]).optional(), ...note });
const evidence = z.string().regex(/^(entry|file):\S+$/, "an exact reference: entry:... or file:...");
const testCase = z.strictObject({ name: z.string(), status: z.enum(["pass", "fail", "skip"]), ms: z.number().optional(), failure: z.string().optional(), ref: evidence.optional() });

export const review = {
  Diff: {
    props: z.strictObject({ path, file: z.string().nullable().optional(), layout: z.enum(["unified", "split"]).optional(), annotations: z.array(diffNote).optional() }),
    description:
      "A unified patch file in the task directory (git diff output, path relative to the task directory) as a review surface: a section per file with real old and new line numbers, live as the file changes. The human switches unified and split, picks lines, comments on them and attaches them as exact references to the patch file's lines. file shows only that file (bind it with $bindState to the FileTree's selected; null shows all). annotations are your notes, drawn under the line as yours: path as the patch names the file, line on side \"new\" (default) or \"old\".",
    example: {
      type: "Diff",
      props: { path: "review/change.patch", file: { $bindState: "/file" }, annotations: [{ path: "src/scan.ts", line: 42, text: "Scans to `buf.length` now, so the last byte is examined." }] },
    },
  },
  FileTree: {
    props: z.strictObject({ patch: path.optional(), files: z.array(z.strictObject({ path, added: z.number().int().optional(), removed: z.number().int().optional() })).optional(), selected: z.string().nullable().optional() }).refine((p) => p.patch || p.files, "give patch or files"),
    description:
      "The files of a patch (patch: its path, as Diff takes it) or the files you list, by folder, with lines added and removed and the human's comments on each. Bind selected with $bindState; the human's pick sets it to a path, or null for all files.",
    example: { type: "FileTree", props: { patch: "review/change.patch", selected: { $bindState: "/file" } } },
  },
  Review: {
    props: z.strictObject({}),
    description:
      "The human's review strip: their comments on lines of any Diff, Code or Output in this view, each with its place and a jump to it, and one control that offers them to the composer as one message, each comment with its exact reference and the lines it quotes. Nothing is recorded until the human sends. Put one in every view with a Diff.",
    example: { type: "Review", props: {} },
  },
  Output: {
    props: z.strictObject({ agent: z.string().min(1), command: z.number().int().min(1) }),
    description:
      "A foreground command's stdout and stderr as the host recorded them (command: the N of the host's \"Command N exited with code …\"), drawn as the record draws output, with its exit. The human picks lines to attach or comment on as entry:<agent>/<id>#stdout:L<a>-L<b>.",
    example: { type: "Output", props: { agent: "Mira", command: 12 } },
  },
  TestResults: {
    props: z.strictObject({ suites: z.array(z.strictObject({ name: z.string(), cases: z.array(testCase) })) }),
    description:
      "Test suites and their cases as you report them: pass, fail or skip, ms, the failure text on a rail, and ref to the output lines that show it. Failures open; passing cases fold to a count. Usually bound to a .json file source you write from the runner's report.",
    example: {
      type: "TestResults",
      props: { suites: [{ name: "scan", cases: [{ name: "reads to EOF", status: "pass", ms: 3 }, { name: "fixture 117", status: "fail", ms: 12, failure: "expected 4, got 3", ref: "entry:Mira/4f2a#stdout:L2-L3" }] }] },
    },
  },
  ImageCompare: {
    props: z.strictObject({ before: path, after: path, layout: z.enum(["side", "slider"]).optional() }),
    description: "Two images in the task directory, before and after, in one fixed frame: side by side or one over the other with a slider. The human switches. A single image is a Preview.",
    example: { type: "ImageCompare", props: { before: "shots/before.png", after: "shots/after.png", layout: "slider" } },
  },
} satisfies Record<string, ComponentDef>;
