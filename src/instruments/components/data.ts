import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";
import { format, selecting } from "./display.ts";

export const cell = z.union([z.string(), z.number(), z.null()]);
const value = z.union([cell, z.boolean()]);
const formats = z.enum([...format.options, "time", "status", "ref", "spark"]);
const edit = z.union([z.enum(["text", "number", "check"]), z.array(z.string()).min(1)]);
const column = z.union([
  z.string(),
  z.strictObject({
    label: z.string(),
    field: z.string().optional(),
    format: formats.optional(),
    edit: edit.optional(),
  }),
]);

export const data = {
  Table: {
    props: z.strictObject({
      columns: z.array(column),
      rows: z.array(z.union([z.array(value), z.record(z.string(), z.unknown())])).optional(),
      key: z.string().optional(),
      filter: z.boolean().optional(),
      empty: z.string().optional(),
      selected: z.unknown().optional(),
      edits: z.unknown().optional(),
    }),
    children: true,
    events: ["press", "edit"],
    description: `Rows under typed columns, best straight from a data source ({"$state": "/data/x"}), each column reading its field (default: its label; a path such as /meta/status reads a nested value), or arrays by position. format: number, money (dollars), duration (seconds), percent, time (ISO), status (a Status word), ref (opens), spark (a list of numbers as a Sparkline). The human sorts, narrows with filter, and unfolds a long cell by selecting its row. Row children (repeat) follow the rows. ${selecting("row")}
edit (text, number, check or a list of options) lets the human change a column's cells: each change is pending, put in the composer as "<key> · <column>: <old> → <new>" with the row's ref cells; key names the key field (default: the first column); with edit bound, each change runs its action instead, /event being {row, column, from, to} with the whole row. Bind edits with $bindState to read them as [{row, column, from, to}].`,
    example: {
      type: "Table",
      props: {
        columns: [
          "fixture",
          { label: "exit", format: "number" },
          { label: "owner", edit: ["Mira", "Sol"] },
          { label: "skip", edit: "check" },
        ],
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
    example: {
      type: "Row",
      props: { cells: ["Mira", "running"] },
      on: { press: { action: "open", params: { ref: "agent:Mira" } } },
    },
  },
  Pivot: {
    props: z.strictObject({
      rows: z.array(z.record(z.string(), z.unknown())),
      row: z.string(),
      column: z.string(),
      value: z.string().optional(),
      format: format.optional(),
      selected: z.unknown().optional(),
    }),
    events: ["press"],
    description: `Flat rows summed into a matrix: a line per row value, a column per column value, value summed in each cell (without value each row counts 1), with totals, each cell shaded by its share. Fields as in Table. The human sorts by a total. ${selecting("cell {row, column, value} under their field names")}`,
    example: {
      type: "Pivot",
      props: {
        rows: { $state: "/data/spend" },
        row: "agent",
        column: "model",
        value: "cost",
        format: "money",
        selected: { $bindState: "/cell" },
      },
    },
  },
  Json: {
    props: z.strictObject({ value: z.unknown(), open: z.number().int().min(0).optional() }),
    description:
      "Any value as a tree the human opens and closes by mouse or arrow keys, open levels deep at first (default 1). Only the lines in view are drawn.",
    example: { type: "Json", props: { value: { $state: "/data/config" }, open: 2 } },
  },
  Facts: {
    props: z.strictObject({
      items: z.array(z.strictObject({ label: z.string(), value: cell.optional(), format: formats.optional() })),
    }),
    description: "Labels and values in a grid; format as in Table.",
    example: {
      type: "Facts",
      props: {
        items: [
          { label: "fixtures", value: 2 },
          { label: "failing", value: 1 },
        ],
      },
    },
  },
} satisfies Record<string, ComponentDef>;
