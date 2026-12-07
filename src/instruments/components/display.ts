import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

export const format = z.enum(["number", "money", "duration"]);
export const reference = z.string().regex(/^(entry|file|task|agent|view):\S+$/, "a reference: entry:, file:, task:, agent: or view:");
const time = z.union([z.string(), z.number()]);
const status = z.string();
const picked = z.unknown().optional();
const id = z.union([z.string(), z.number()]);
const value = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const selecting = (what: string) => `Bind selected with $bindState: a click selects the ${what} into it (read {"$state": "/that/field"}); a second click or Enter fires press; with an id it stays selected as it changes. Unbound, a click fires press.`;
const ranging = 'Bind range with $bindState and the human drags across the plot to set it to {from, to} in x\'s own terms (ISO for times), so other elements can read it; a click clears it.';

const item = { id: id.optional(), title: z.string(), status: status.optional(), facts: z.string().nullish(), ref: reference.nullish() };

export const display = {
  Status: {
    props: z.strictObject({ status, label: z.string().optional() }),
    description:
      "A state as the host's mark and word. ok, done, passed, exit 0: ok. failed, error, timed_out, interrupted, exit <n>: failed. running: moving. pending, queued, draft: hatched. waiting: waits for the human. Any other word is plain text. Every status field below uses these words.",
    example: { type: "Status", props: { status: "exit 2" } },
  },
  Stat: {
    props: z.strictObject({
      label: z.string(),
      value: z.union([z.number(), z.string(), z.null()]),
      format: format.optional(),
      unit: z.string().optional(),
      compare: z.strictObject({ value: z.number(), label: z.string() }).optional(),
      trend: z.array(z.union([z.number(), z.looseObject({ value: z.number() })])).optional(),
    }),
    description:
      "One number, large, with its label and unit; its change from compare.value, printed as \"more than <compare.label>\"; trend: earlier values as a sparkline (numbers, or rows from SQL ... AS value). format: number (default), money (dollars), duration (seconds).",
    example: { type: "Stat", props: { label: "spend today", value: 4.12, format: "money", compare: { value: 3.5, label: "yesterday" }, trend: [2.1, 3.5, 4.12] } },
  },
  Meter: {
    props: z.strictObject({ label: z.string(), value: z.number(), total: z.number(), pending: z.number().optional(), format: format.optional() }),
    description: "value of total as a bar; pending (started, not recorded) is hatched after it.",
    example: { type: "Meter", props: { label: "fixtures passing", value: 238, total: 240, pending: 1 } },
  },
  Chart: {
    props: z.strictObject({
      mark: z.enum(["line", "area", "bar", "stacked", "scatter", "heat"]),
      rows: z.array(z.record(z.string(), value)),
      x: z.string(),
      y: z.string(),
      series: z.string().optional(),
      title: z.string().optional(),
      format: format.optional(),
      unit: z.string().optional(),
      range: picked,
    }),
    description: `Flat rows, as SQL returns them, drawn by mark: line, area (stacked), bar (grouped), stacked (bars), scatter, or heat (a cell per x and series, shaded by y). x, y and series name fields of a row; x is a number, an ISO time or a category. A series named after an agent is drawn in its hue. The human reads exact values under the pointer, hides a series in the legend. ${ranging}`,
    example: {
      type: "Chart",
      props: { title: "commands per minute", mark: "line", rows: { $state: "/data/rate" }, x: "minute", y: "n", series: "agent", unit: "commands", range: { $bindState: "/window" } },
    },
  },
  List: {
    props: z.strictObject({ items: z.array(z.strictObject({ ...item, text: z.string().nullish() })), selected: picked, empty: z.string().optional() }),
    events: ["press"],
    description: `Rich rows: title, text (words), facts (one mono line), status, and an open control for ref. A title naming an agent carries its mark and live state. ${selecting("item")}`,
    example: { type: "List", props: { items: [{ title: "Fix scanString at EOF", facts: "Mira · 4 commands", status: "running", ref: "agent:Mira" }] } },
  },
  Tree: {
    props: z.strictObject({ items: z.array(z.strictObject({ path: z.string().min(1), value: z.number().nullish(), status: status.nullish(), ref: reference.nullish() })), format: format.optional(), selected: picked }),
    events: ["press"],
    description:
      `Items nested by their /-separated path (files, or any breakdown), folders opening and closing, each folder with its item count and its values summed. ${selecting("item ({path} for a folder)")}`,
    example: { type: "Tree", props: { items: [{ path: "src/scan.ts", value: 120 }, { path: "src/parse.ts", value: 88 }, { path: "test/scan.test.ts", value: 40 }] } },
  },
  Board: {
    props: z.strictObject({ columns: z.array(z.string()).optional(), items: z.array(z.strictObject({ ...item, status })), selected: picked, moves: picked }),
    events: ["press"],
    description:
      `Cards in one column per status, in the order of columns (an empty one still shows), then any other status as it appears. Bind moves with $bindState and the human may drag a card (or Shift ← → on it) to another column: that changes nothing, it places a pending move, and "Draft moves" offers the composer one line per move, "Move “<title>” to <column>". ${selecting("card")}`,
    example: { type: "Board", props: { columns: ["draft", "ready", "closed"], items: [{ id: 1, title: "Choose a board layout", status: "ready", facts: "task 1 · 3 agents", ref: "task:1" }], moves: { $bindState: "/moves" } } },
  },
  Timeline: {
    props: z.strictObject({
      items: z.array(z.strictObject({ id: id.optional(), lane: z.string(), start: time, end: time.nullish(), label: z.string().nullish(), status: status.nullish(), ref: reference.nullish() })),
      markers: z.array(z.strictObject({ at: time, label: z.string() })).optional(),
      links: z.array(z.strictObject({ from: id, to: id })).optional(),
      range: picked,
    }),
    description: `Spans on a time axis, one row per lane, for runs, builds, incidents and plans (a gantt). A lane named after an agent is in its hue. No end: still going, drawn to now. start, end and at: ISO times or epoch milliseconds. markers: labelled instants. links: an arrow from the span with id from to the span with id to. A span with ref opens it. ${ranging}`,
    example: {
      type: "Timeline",
      props: {
        items: [
          { id: "a", lane: "Mira", start: "2026-12-06T10:00:00Z", end: "2026-12-06T10:20:00Z", label: "reproduce", status: "done" },
          { id: "b", lane: "Sol", start: "2026-12-06T10:20:00Z", label: "patch" },
        ],
        markers: [{ at: "2026-12-06T10:30:00Z", label: "review" }],
        links: [{ from: "a", to: "b" }],
      },
    },
  },
  Graph: {
    props: z.strictObject({
      nodes: z.array(z.strictObject({ id, label: z.string(), facts: z.string().nullish(), status: status.nullish(), ref: reference.nullish() })),
      edges: z.array(z.strictObject({ from: id, to: id, label: z.string().nullish() })),
    }),
    description: "Nodes and the edges between them, laid out in layers from the nodes nothing points to, each edge's label on the edge. A node labelled with an agent's name carries its mark; a node with ref opens it. Wide graphs scroll inside their frame.",
    example: {
      type: "Graph",
      props: {
        nodes: [{ id: "Mira", label: "Mira", facts: "12 commands", ref: "agent:Mira" }, { id: "Sol", label: "Sol" }, { id: 3, label: "task 3", ref: "task:3" }],
        edges: [{ from: "Mira", to: "Sol", label: "started at #10" }, { from: "Sol", to: 3, label: "works on" }],
      },
    },
  },
  Steps: {
    props: z.strictObject({ items: z.array(z.strictObject({ ...item, status, text: z.string().nullish() })) }),
    description: "Ordered steps, each with its recorded status, words, facts and a ref to its evidence.",
    example: { type: "Steps", props: { items: [{ title: "Reproduce 117", status: "done", ref: "entry:Mira/4f2a" }, { title: "Patch scanString", status: "running" }, { title: "Review", status: "pending" }] } },
  },
} satisfies Record<string, ComponentDef>;
