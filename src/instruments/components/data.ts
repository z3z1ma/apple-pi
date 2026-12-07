import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

export const cell = z.union([z.string(), z.number(), z.null()]);

export const data = {
  Table: {
    props: z.strictObject({ columns: z.array(z.string()), rows: z.array(z.array(cell)).optional() }),
    children: true,
    description: "Rows of values: its rows, then its Row children. Repeat it over a data array for one Row per item.",
    example: { type: "Table", props: { columns: ["fixture", "exit"], rows: [["117", 1], ["204", 0]] } },
  },
  Row: {
    props: z.strictObject({ cells: z.array(cell) }),
    events: ["press"],
    description: "One row of a Table. With press bound, the row is a button.",
    example: { type: "Row", props: { cells: ["Mira", "running"] }, on: { press: { action: "open", params: { ref: "agent:Mira" } } } },
  },
  Facts: {
    props: z.strictObject({ items: z.array(z.strictObject({ label: z.string(), value: cell })) }),
    description: "Labels and values in a grid.",
    example: { type: "Facts", props: { items: [{ label: "fixtures", value: 2 }, { label: "failing", value: 1 }] } },
  },
} satisfies Record<string, ComponentDef>;
