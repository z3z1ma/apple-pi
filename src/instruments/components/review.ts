import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

const path = z.string().min(1);
const note = { line: z.number().int().min(1), text: z.string().min(1), author: z.string().min(1).optional() };
export const lineNote = z.strictObject(note);
const diffNote = z.strictObject({ path: path.optional(), side: z.enum(["old", "new"]).optional(), ...note });
const evidence = z.string().regex(/^(entry|file):\S+$/, "an exact reference: entry:... or file:...");
const text = z.string().regex(/^(entry:\S+\/[^/#\s]+|(?!\w+:)\S.*)$/, "a file path, or entry:<agent>/<entry id>");
const testCase = z.strictObject({ name: z.string(), status: z.enum(["pass", "fail", "skip"]), ms: z.number().optional(), failure: z.string().optional(), ref: evidence.optional() });
export const filter = z.string().optional();

export const review = {
  Diff: {
    props: z
      .strictObject({ path: path.optional(), before: text.optional(), after: text.optional(), file: z.string().nullable().optional(), layout: z.enum(["unified", "split"]).optional(), annotations: z.array(diffNote).optional() })
      .refine((p) => (p.path ? !p.before && !p.after : p.before && p.after), "give path (a patch), or before and after"),
    description:
      "Two versions compared for review. path: a unified patch (git diff output) in the task directory, a section per file with real line numbers; file shows one file (bind it with the FileTree's selected; null shows all). Or before and after: two files, or two entries as entry:<agent>/<entry id>, compared by line, and by word for prose (.md, .txt, entries). The human picks lines on either side, comments and attaches them as exact references, marks files viewed and switches to split when the frame is wide. annotations are your notes under a line: path as the patch names the file (none for before and after), side \"new\" (default) or \"old\".",
    example: { type: "Diff", props: { before: "entry:Kit/9c1e", after: "entry:Ada/41b7", annotations: [{ line: 3, text: "Ada keeps the retry; Kit drops it." }] } },
  },
  FileTree: {
    props: z.strictObject({ patch: path.optional(), files: z.array(z.strictObject({ path, added: z.number().int().optional(), removed: z.number().int().optional() })).optional(), selected: z.string().nullable().optional() }).refine((p) => p.patch || p.files, "give patch or files"),
    description:
      "The files of a patch (patch: its path, as Diff takes it) or the files you list, by folder, with lines added and removed, the human's comments and the files they marked viewed. Bind selected with $bindState; the human's pick sets it to a path, or null for all files.",
    example: { type: "FileTree", props: { patch: "review/change.patch", selected: { $bindState: "/file" } } },
  },
  Review: {
    props: z.strictObject({}),
    description:
      "The human's review: their draft comments on any Diff, Code, Output or Image in this view, a jump to each, and one control that puts them in the composer as one message with each place as an exact reference. After Send, each comment shows at its place as sent, with its message. Put one in every view where the human reviews.",
    example: { type: "Review", props: {} },
  },
  Output: {
    props: z.strictObject({ agent: z.string().min(1), command: z.number().int().min(1), filter }),
    description:
      "A foreground command's stdout and stderr as the host recorded them (command: the N of \"Command N exited with code …\"), with numbered lines and its exit. filter (a regular expression; bind it to a TextInput's state) shows only matching lines with their true numbers and prints how many are hidden. The human picks lines to comment on or attach as entry:<agent>/<id>#stdout:L<a>-L<b>.",
    example: { type: "Output", props: { agent: "Mira", command: 12, filter: { $state: "/pattern" } } },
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
  Image: {
    props: z.strictObject({ path }),
    description:
      "An image in the task directory in a fixed frame the human fits or zooms. The human drags a region to comment on or attach it as file:<path>@sha256:<hex>#rect=x,y,w,h in image pixels; the comments join the Review.",
    example: { type: "Image", props: { path: "shots/after.png" } },
  },
  ImageCompare: {
    props: z.strictObject({ before: path, after: path, layout: z.enum(["side", "slider"]).optional() }),
    description: "Two images, before and after, in one fixed frame: side by side, where the human picks regions on either as on an Image, or one over the other with a slider. The human switches.",
    example: { type: "ImageCompare", props: { before: "shots/before.png", after: "shots/after.png", layout: "slider" } },
  },
} satisfies Record<string, ComponentDef>;
