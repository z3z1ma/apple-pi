import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

export const layout = {
  Stack: { props: z.strictObject({}), children: true, description: "Children one below another.", example: { type: "Stack", props: {}, children: ["intro", "table"] } },
  Columns: {
    props: z.strictObject({ title: z.string().optional() }),
    children: true,
    description: "Children side by side, for comparison.",
    example: { type: "Columns", props: { title: "A and B" }, children: ["a", "b"] },
  },
  Text: { props: z.strictObject({ text: z.string() }), description: "A paragraph.", example: { type: "Text", props: { text: "Two layouts for the task board." } } },
  Markdown: {
    props: z.strictObject({ text: z.string() }),
    description: "Words in Markdown (lists, tables, code). An exact reference in it (entry:..., file:...@sha256:...) is a chip that opens its target.",
    example: { type: "Markdown", props: { text: "**117 and 204** fail at their last byte: entry:Mira/4f2a#stdout:L2-L3" } },
  },
} satisfies Record<string, ComponentDef>;
