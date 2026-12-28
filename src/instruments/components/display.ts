import { workObject } from "../../core/work-object.ts";
import { shorthandToken } from "../../core/reference-rules.ts";
import { parseStateRef } from "../../core/state-ref.ts";
import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

export const format = z.enum(["number", "money", "duration", "percent"]);
export const viewReference = (allowSpaces: boolean) =>
  z
    .string()
    .refine(
      (value) =>
        /^(entry|file|task|agent|view):\S+$/.test(value) ||
        /^(?:(?:message|run|observation):[1-9]\d{0,14}|(?:decision|elicitation|consultation):[1-9]\d{0,14}(?:@[1-9]\d{0,14})?)$/.test(
          value,
        ) ||
        (allowSpaces && /^view:\S.*$/.test(value)) ||
        !!parseStateRef(value),
      "a reference: entry:, file:, task:, state:, run:, observation:, message:, decision:, agent: or view:",
    );
export const reference = viewReference(false);

// Display fields may carry work references. Unlike the open action they
// don't navigate: the renderer resolves them under current workspace rules,
// and shows unrecognized shorthand as text (never an entry lookup).
const displayed = reference
  .or(z.string().regex(/^https:\/\/[^\s]+$/i))
  .or(z.string().regex(shorthandToken))
  .or(z.string().refine((value) => !!workObject(value)));
const status = z.string();
const picked = z.unknown().optional();
const id = z.union([z.string(), z.number()]);
export const selecting = (what: string) =>
  `Bind selected with $bindState: a click selects the ${what} into it (read {"$state": "/that/field"}); a second click or Enter fires press; with an id it stays selected as it changes. Unbound, a click fires press.`;

const item = {
  id: id.optional(),
  title: z.string(),
  status: status.optional(),
  facts: z.string().nullish(),
  ref: displayed.nullish(),
};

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
      'One number, large, with its label and unit. compare prints the change from its value, as "▲ 17% · yesterday $3.50". trend: earlier values as a sparkline (numbers, or rows from SQL ... AS value). format: number (default), money (dollars), duration (seconds), percent (0.42 is 42%).',
    example: {
      type: "Stat",
      props: {
        label: "spend today",
        value: 4.12,
        format: "money",
        compare: { value: 3.5, label: "yesterday" },
        trend: [2.1, 3.5, 4.12],
      },
    },
  },
  Meter: {
    props: z.strictObject({
      label: z.string(),
      value: z.number(),
      total: z.number(),
      pending: z.number().optional(),
      format: format.optional(),
    }),
    description: "value of total as a bar; pending (started, not recorded) is hatched after it.",
    example: { type: "Meter", props: { label: "fixtures passing", value: 238, total: 240, pending: 1 } },
  },
  List: {
    props: z.strictObject({
      items: z.array(z.strictObject({ ...item, text: z.string().nullish() })),
      selected: picked,
      empty: z.string().optional(),
    }),
    events: ["press"],
    description: `Rich rows: title, text (words), facts (one mono line), status, and an open control for ref. A title naming an agent carries its mark and live state. ${selecting("item")}`,
    example: {
      type: "List",
      props: {
        items: [{ title: "Fix scanString at EOF", facts: "Mira · 4 commands", status: "running", ref: "agent:Mira" }],
      },
    },
  },
  Tree: {
    props: z.strictObject({
      items: z.array(
        z.strictObject({
          path: z.string().min(1),
          value: z.number().nullish(),
          status: status.nullish(),
          ref: displayed.nullish(),
        }),
      ),
      format: format.optional(),
      selected: picked,
    }),
    events: ["press"],
    description: `Items nested by their /-separated path (files, or any breakdown), folders opening and closing, each folder with its item count and its values summed. ${selecting("item ({path} for a folder)")}`,
    example: {
      type: "Tree",
      props: {
        items: [
          { path: "src/scan.ts", value: 120 },
          { path: "src/parse.ts", value: 88 },
          { path: "test/scan.test.ts", value: 40 },
        ],
      },
    },
  },
  Board: {
    props: z.strictObject({
      columns: z.array(z.string()).optional(),
      items: z.array(z.strictObject({ ...item, status })),
      selected: picked,
      moves: picked,
    }),
    events: ["press", "move"],
    description: `Cards in one column per status, in the order of columns (an empty one still shows), then any other status as it appears. A column named for an agent carries its mark. Bind moves with $bindState, or move, and the human may drag a card to another column: a pending move, put in the composer as "Move “<title>” to <column>" with the card's ref, or with move bound as its action once per move, /event being {item, column, from}. ${selecting("card")}`,
    example: {
      type: "Board",
      props: {
        columns: ["draft", "ready", "blocked", "closed"],
        items: [{ id: 1, title: "Choose a board layout", status: "ready", facts: "task 1 · 3 agents", ref: "task:1" }],
        moves: { $bindState: "/moves" },
      },
    },
  },
  Graph: {
    props: z.strictObject({
      nodes: z.array(
        z.strictObject({
          id,
          label: z.string(),
          facts: z.string().nullish(),
          status: status.nullish(),
          ref: reference.nullish(),
        }),
      ),
      edges: z.array(z.strictObject({ from: id, to: id, label: z.string().nullish() })),
    }),
    description:
      "Nodes and the edges between them, laid out in layers from the nodes nothing points to, each edge's label on the edge. A node labelled with an agent's name carries its mark; a node with ref opens it. Wide graphs scroll inside their frame.",
    example: {
      type: "Graph",
      props: {
        nodes: [
          { id: "Mira", label: "Mira", facts: "12 commands", ref: "agent:Mira" },
          { id: "Sol", label: "Sol" },
          { id: 3, label: "task 3", ref: "task:3" },
        ],
        edges: [
          { from: "Mira", to: "Sol", label: "started at #10" },
          { from: "Sol", to: 3, label: "works on" },
        ],
      },
    },
  },
  CommitGraph: {
    props: z.strictObject({
      nodes: z.array(
        z.strictObject({
          id: z.string().min(1),
          parents: z.array(z.string().min(1)),
          label: z.string(),
          facts: z.string().optional(),
        }),
      ),
      selected: picked,
    }),
    events: ["press"],
    description: `A compact Git-style history of unique node ids in child-before-parent order. Each node's parents list identifies its older ancestors; its first parent continues the main lane, other parents fork. Parents outside the supplied history have dashed lanes. Wide histories scroll. ${selecting("node")}`,
    example: {
      type: "CommitGraph",
      props: {
        nodes: [
          { id: "merge", parents: ["main", "branch"], label: "Merge fixes", facts: "Mira · today" },
          { id: "branch", parents: ["root"], label: "Fix parser" },
          { id: "main", parents: ["root"], label: "Update docs" },
          { id: "root", parents: [], label: "Initial commit" },
        ],
      },
    },
  },
  Feed: {
    props: z.strictObject({
      items: z.array(
        z.strictObject({
          id: id.optional(),
          at: z.union([z.string(), z.number()]),
          who: z.string().nullish(),
          title: z.string(),
          text: z.string().nullish(),
          status: status.nullish(),
          ref: displayed.nullish(),
        }),
      ),
      selected: picked,
    }),
    events: ["press"],
    description: `What happened, newest first, grouped by day: when, who (an agent's name carries its mark), a title, words, a status and a ref. Long feeds draw only what is in view. ${selecting("item")}`,
    example: {
      type: "Feed",
      props: {
        items: [
          {
            at: "2026-12-06T10:42:00Z",
            who: "Mira",
            title: "Patched scanString",
            text: "Reads to the last byte now.",
            status: "done",
            ref: "entry:Mira/4f2a",
          },
        ],
      },
    },
  },
  Calendar: {
    props: z.strictObject({
      items: z.array(
        z.strictObject({
          id: id.optional(),
          start: z.union([z.string(), z.number()]),
          end: z.union([z.string(), z.number()]).nullish(),
          title: z.string(),
          status: status.nullish(),
          ref: reference.nullish(),
        }),
      ),
      month: z
        .string()
        .regex(/^\d{4}-\d\d$/, "YYYY-MM")
        .optional(),
      selected: picked,
    }),
    events: ["press"],
    description: `Items on a month of days; an item with end spans its days. month (YYYY-MM, default the first item's) bound with $bindState follows the human's previous and next; PageUp and PageDown move it too. In a narrow frame, a list of the month's days. ${selecting("item")}`,
    example: {
      type: "Calendar",
      props: {
        items: [
          { id: 7, start: "2026-12-08", end: "2026-12-10", title: "Freeze", status: "pending" },
          { start: "2026-12-11T15:00", title: "Release 4.2", ref: "task:7" },
        ],
        month: { $bindState: "/month" },
      },
    },
  },
  Tags: {
    props: z.strictObject({
      items: z.array(z.union([z.string(), z.strictObject({ label: z.string(), status: status.optional() })])),
    }),
    description: "Short labels in a line; one with a status carries its mark.",
    example: { type: "Tags", props: { items: ["parser", "p1", { label: "blocked", status: "failed" }] } },
  },
  Steps: {
    props: z.strictObject({ items: z.array(z.strictObject({ ...item, status, text: z.string().nullish() })) }),
    description: "Ordered steps, each with its recorded status, words, facts and a ref to its evidence.",
    example: {
      type: "Steps",
      props: {
        items: [
          { title: "Reproduce 117", status: "done", ref: "entry:Mira/4f2a" },
          { title: "Patch scanString", status: "running" },
          { title: "Review", status: "pending" },
        ],
      },
    },
  },
} satisfies Record<string, ComponentDef>;
