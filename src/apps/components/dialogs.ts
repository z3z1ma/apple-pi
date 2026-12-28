import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

export const dialogs = {
  Modal: {
    props: z.strictObject({
      label: z.string().trim().min(1),
      title: z.string().trim().min(1),
      wide: z.boolean().optional(),
    }),
    children: true,
    description:
      "A button (label) that opens its children in a titled app dialog. Escape or Close returns to the button. Use wide for diffs or tables. Bind fields to view state to preserve edits across closes.",
    example: { type: "Modal", props: { label: "Inspect changes", title: "Changes", wide: true }, children: ["diff"] },
  },
} satisfies Record<string, ComponentDef>;
