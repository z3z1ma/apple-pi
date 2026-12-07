import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";
import { cell } from "./data.ts";

const fill = z.boolean().optional();
const facts = z.array(z.strictObject({ label: z.string(), value: cell }));

export const layout = {
  Stack: {
    props: z.strictObject({ fill }),
    children: true,
    description:
      'Children one below another. A full-height tool: a root with fill takes the height of the frame it is shown in and nothing scrolls the page; in it, a Scroll without height or a fill child takes the rest of the height and scrolls inside, and the other children keep theirs, so the first child is a bar pinned at the top and the last one a bar pinned at the bottom. fill works on the root, on a child of a fill Stack, and on the child of a pane, cell or panel of a fill Split, Grid or Tabs. A list left, a detail right, a bar on top: {"root": "app", "elements": {"app": {"type": "Stack", "props": {"fill": true}, "children": ["bar", "split"]}, "split": {"type": "Split", "props": {"sizes": [30, 70], "fill": true}, "children": ["list", "detail"]}, ...}}',
    example: { type: "Stack", props: {}, children: ["intro", "table"] },
  },
  Inline: {
    props: z.strictObject({}),
    children: true,
    description: "Children in a line that wraps, such as buttons, keys or short facts.",
    example: { type: "Inline", props: {}, children: ["draft", "open"] },
  },
  Columns: {
    props: z.strictObject({ title: z.string().optional() }),
    children: true,
    description: "Children side by side in hairline frames, for comparison. In a narrow frame: one below another.",
    example: { type: "Columns", props: { title: "A and B" }, children: ["a", "b"] },
  },
  Grid: {
    props: z.strictObject({
      columns: z.union([z.number().int().min(2).max(6), z.array(z.number().positive()).min(2).max(6)]),
      span: z.record(z.string(), z.strictObject({ columns: z.number().int().min(1).max(6).optional(), rows: z.number().int().min(1).optional() })).optional(),
      fill,
    }),
    children: true,
    description:
      'Children in columns: columns is a count of equal columns or relative widths such as [2, 1, 1]. span names a child by its key and how many columns and rows it covers. With fill the rows share the height the Grid is given, each cell scrolls inside, and a row is never taller than its content needs. A medium frame has at most two columns; a narrow one, one. A dashboard of panels on one screen: {"type": "Grid", "props": {"columns": [2, 1, 1], "fill": true, "span": {"failures": {"columns": 2, "rows": 2}}}, "children": ["failures", "running", "spend", "queue", "tokens"]}',
    example: { type: "Grid", props: { columns: 3 }, children: ["a", "b", "c"] },
  },
  Split: {
    props: z.strictObject({ sizes: z.array(z.number().positive()).min(2).max(3), collapsible: z.boolean().optional(), fill }),
    children: true,
    description:
      'An application screen in two or three panes, one per child, sized by sizes (relative, such as [30, 70]); the human drags the hairline between panes or focuses it and uses arrow keys. Bind sizes with $bindState to keep them in view state. collapsible lets the human fold the first pane. With fill each pane scrolls inside. When the frame is too narrow for every pane, they stack. Master-detail: a SelectList bound to /selected in the first pane; in the second, an element with repeat over the same rows whose child has "visible": {"$item": "id", "eq": {"$state": "/selected"}}.',
    example: { type: "Split", props: { sizes: [30, 70], collapsible: true }, children: ["list", "detail"] },
  },
  Tabs: {
    props: z.strictObject({ tabs: z.array(z.string().min(1)).min(2), selected: z.string().optional(), fill }),
    children: true,
    description: "One child at a time, the nth child under the nth tab label. Arrow keys move between tabs. Bind selected (a label) with $bindState to read or set it. With fill the tab row stays and the panel scrolls inside.",
    example: { type: "Tabs", props: { tabs: ["Overview", "Checks"], selected: { $bindState: "/tab" } }, children: ["overview", "checks"] },
  },
  Section: {
    props: z.strictObject({ title: z.string(), facts: facts.optional(), collapsed: z.boolean().optional() }),
    children: true,
    description: "A headed part of a screen with optional facts on the right of its heading; the human can fold it, and collapsed starts it folded. In a narrow frame the facts go under the heading.",
    example: { type: "Section", props: { title: "Checks", facts: [{ label: "failing", value: 1 }] }, children: ["table"] },
  },
  Disclosure: {
    props: z.strictObject({ label: z.string() }),
    children: true,
    description: "Children hidden behind one line the human opens, for detail most readers skip.",
    example: { type: "Disclosure", props: { label: "Show the raw output" }, children: ["raw"] },
  },
  Scroll: {
    props: z.strictObject({ height: z.number().positive().optional() }),
    children: true,
    description: "Children in a region that scrolls: at most height pixels tall, or without height the rest of the height of a fill parent. A Sticky inside it sticks to its edge.",
    example: { type: "Scroll", props: { height: 320 }, children: ["log"] },
  },
  Sticky: {
    props: z.strictObject({ edge: z.enum(["top", "bottom"]) }),
    children: true,
    description: "Children that stay at the top or bottom edge of the nearest Scroll, or of the view, while the rest scrolls.",
    example: { type: "Sticky", props: { edge: "top" }, children: ["heading"] },
  },
  Divider: { props: z.strictObject({}), description: "A hairline between parts.", example: { type: "Divider", props: {} } },
  Heading: {
    props: z.strictObject({ text: z.string(), level: z.union([z.literal(1), z.literal(2), z.literal(3)]) }),
    description: "A heading: level 1 for the screen's title, 2 for a part, 3 for a group.",
    example: { type: "Heading", props: { text: "Fixture triage", level: 1 } },
  },
  Text: { props: z.strictObject({ text: z.string() }), description: "A paragraph.", example: { type: "Text", props: { text: "Two layouts for the task board." } } },
  Markdown: {
    props: z.strictObject({ text: z.string() }),
    description: "Words in Markdown (lists, tables, code). An exact reference in it (entry:..., file:...@sha256:...) is a chip that opens its target.",
    example: { type: "Markdown", props: { text: "**117 and 204** fail at their last byte: entry:Mira/4f2a#stdout:L2-L3" } },
  },
  Note: {
    props: z.strictObject({ kind: z.enum(["info", "warning", "failed", "ok"]), text: z.string() }),
    description: "A short remark of a kind, told apart by its mark: info, warning, failed or ok. Exact references in it are chips.",
    example: { type: "Note", props: { kind: "warning", text: "Fixture 204 was not run on this revision." } },
  },
  Empty: {
    props: z.strictObject({ title: z.string(), text: z.string() }),
    description: 'An intended empty state: what is missing, and the one thing to do. Pair it with "visible" on the data it stands in for.',
    example: { type: "Empty", props: { title: "No failing fixtures", text: "Run the suite to fill this list." } },
  },
  Kbd: {
    props: z.strictObject({ keys: z.array(z.string().min(1)).min(1), label: z.string().optional() }),
    description: "Printed keys, pressed together, with what they do.",
    example: { type: "Kbd", props: { keys: ["Alt", "↑"], label: "moves up" } },
  },
  Hint: {
    props: z.strictObject({ text: z.string() }),
    children: true,
    description: "Its children, with text shown while the human points at or focuses them.",
    example: { type: "Hint", props: { text: "Bytes after the last newline" }, children: ["tail"] },
  },
} satisfies Record<string, ComponentDef>;
