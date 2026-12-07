import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";
import { format, selecting } from "./display.ts";

export const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const formats = z.enum([...format.options, "time", "status", "ref"]);
const edit = z.union([z.enum(["text", "number", "check"]), z.array(z.string()).min(1)]);
const column = z.union([z.string(), z.strictObject({ label: z.string(), field: z.string().optional(), format: formats.optional(), edit: edit.optional() })]);

export const data = {
  Table: {
    props: z.strictObject({
      columns: z.array(column),
      rows: z.array(z.union([z.array(cell), z.record(z.string(), cell)])).optional(),
      key: z.string().optional(),
      filter: z.boolean().optional(),
      empty: z.string().optional(),
      selected: z.unknown().optional(),
      edits: z.unknown().optional(),
    }),
    children: true,
    events: ["press"],
    description:
      `Rows under typed columns. Best: rows straight from a data source, {\"$state\": \"/data/x\"}, each column reading its field (default: its label); rows may also be arrays by position. format: number, money (dollars), duration (seconds), time (ISO), status (a Status word), ref (opens). The human sorts by a column head, narrows rows by text with filter, and unfolds long cells by selecting the row. empty: words when there is no row. Row children, as from repeat, follow the rows unsorted. ${selecting("row")}
edit on a column (text, number, check, or a list of options) lets the human change its cells: nothing changes, each change is pending, and "Draft changes" offers the composer one line per cell, "<key> · <column>: <old> → <new>", key being the row's key field (default: the first column). Bind edits with $bindState to read the pending changes [{row, column, from, to}].`,
    example: {
      type: "Table",
      props: {
        columns: ["fixture", { label: "exit", format: "number" }, { label: "owner", edit: ["Mira", "Sol"] }, { label: "skip", edit: "check" }],
        rows: [{ fixture: "117", exit: 1, owner: "Mira", skip: false }],
        selected: { $bindState: "/fixture" },
      },
      on: { press: { action: "open", params: { ref: { $template: "file:fixtures/${/fixture/fixture}.txt" } } } },
    },
  },
  Row: {
    props: z.strictObject({ cells: z.array(cell) }),
    events: ["press"],
    description: "One row of a Table, its cells in the Table's column formats. With press bound, the row is a button.",
    example: { type: "Row", props: { cells: ["Mira", "running"] }, on: { press: { action: "open", params: { ref: "agent:Mira" } } } },
  },
  Facts: {
    props: z.strictObject({ items: z.array(z.strictObject({ label: z.string(), value: cell.optional(), format: formats.optional() })) }),
    description: "Labels and values in a grid; format as in Table.",
    example: { type: "Facts", props: { items: [{ label: "fixtures", value: 2 }, { label: "failing", value: 1 }] } },
  },
} satisfies Record<string, ComponentDef>;
