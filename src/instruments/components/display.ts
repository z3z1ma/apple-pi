import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

export const format = z.enum(["number", "money", "duration"]);
export const reference = z.string().regex(/^(entry|file|task|agent|view):\S+$/, "a reference: entry:, file:, task:, agent: or view:");
const time = z.union([z.string(), z.number()]);
const status = z.string();
const picked = z.unknown().optional();
export const selecting = (what: string) => `Bind selected with $bindState: a click selects the ${what} into it (read {"$state": "/that/field"}); a second click or Enter fires press; with an id it stays selected as it changes. Unbound, a click fires press.`;

const item = { id: z.union([z.string(), z.number()]).optional(), title: z.string(), status: status.optional(), facts: z.string().nullish(), ref: reference.nullish() };

export const display = {
  Status: {
    props: z.strictObject({ status, label: z.string().optional() }),
    description:
      "A state as the host's mark and word. ok, done, passed, exit 0: ok. failed, error, timed_out, interrupted, exit <n>: failed. running: moving. pending, queued, draft: hatched. waiting: waits for the human. Any other word is plain. Every status field below uses these words.",
    example: { type: "Status", props: { status: "exit 2" } },
  },
  Stat: {
    props: z.strictObject({ label: z.string(), value: z.union([z.number(), z.string(), z.null()]), format: format.optional(), unit: z.string().optional(), compare: z.strictObject({ value: z.number(), label: z.string() }).optional() }),
    description: "One number, large, with its label and unit, and its change from compare.value, printed as \"more than <compare.label>\". format: number (default), money (dollars), duration (seconds).",
    example: { type: "Stat", props: { label: "spend today", value: 4.12, format: "money", compare: { value: 3.5, label: "yesterday" } } },
  },
  Meter: {
    props: z.strictObject({ label: z.string(), value: z.number(), total: z.number(), pending: z.number().optional(), format: format.optional() }),
    description: "value of total as a bar; pending (started, not recorded) is hatched after it.",
    example: { type: "Meter", props: { label: "fixtures passing", value: 238, total: 240, pending: 1 } },
  },
  Sparkline: {
    props: z.strictObject({ label: z.string(), items: z.array(z.strictObject({ value: z.number() })), format: format.optional() }),
    description: "A trend in one line beside its label and latest value; items in order, as SQL ... AS value returns them.",
    example: { type: "Sparkline", props: { label: "tokens per reply", items: [{ value: 410 }, { value: 380 }, { value: 920 }] } },
  },
  BarChart: {
    props: z.strictObject({ title: z.string().optional(), items: z.array(z.strictObject({ label: z.string(), value: z.number() })), format: format.optional() }),
    description: "One bar per item in the given order, each with its value printed (SQL: ... AS label, ... AS value).",
    example: { type: "BarChart", props: { title: "tokens by agent", items: [{ label: "Mira", value: 48200 }, { label: "Sol", value: 9100 }] } },
  },
  LineChart: {
    props: z.strictObject({ title: z.string().optional(), rows: z.array(z.strictObject({ x: time, y: z.number(), series: z.string().nullish() })), format: format.optional() }),
    description: "Lines over x, one per series (omit series for one line), with axes and a reading of every series where the pointer is. x: a number, an ISO time, or any other text taken as ordered categories. Flat rows, as SQL returns them.",
    example: { type: "LineChart", props: { title: "commands per minute", rows: [{ x: "2026-12-06T10:00:00Z", y: 3, series: "Mira" }, { x: "2026-12-06T10:01:00Z", y: 5, series: "Mira" }] } },
  },
  Histogram: {
    props: z.strictObject({ title: z.string().optional(), items: z.array(z.strictObject({ value: z.number() })), format: format.optional() }),
    description: "How values spread: the items counted into equal bins, with a reading of each bin.",
    example: { type: "Histogram", props: { title: "command durations", items: [{ value: 0.4 }, { value: 1.2 }, { value: 9 }], format: "duration" } },
  },
  List: {
    props: z.strictObject({ items: z.array(z.strictObject({ ...item, text: z.string().nullish() })), selected: picked, empty: z.string().optional() }),
    events: ["press"],
    description: `Rich rows: title, text (words), facts (one mono line), status, and an open control for ref. ${selecting("item")}`,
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
    props: z.strictObject({ columns: z.array(z.string()).optional(), items: z.array(z.strictObject({ ...item, status })), selected: picked }),
    events: ["press"],
    description:
      `Cards in one column per status, in the order of columns (an empty one still shows), then any other status as it appears. It shows state; only agents and the host change it. ${selecting("card")}`,
    example: { type: "Board", props: { columns: ["draft", "ready", "closed"], items: [{ title: "Choose a board layout", status: "ready", facts: "task 1 · 3 agents", ref: "task:1" }] } },
  },
  Timeline: {
    props: z.strictObject({ items: z.array(z.strictObject({ lane: z.string(), start: time, end: time.nullish(), label: z.string().optional(), status: status.nullish(), ref: reference.nullish() })) }),
    description: "Spans on a time axis in one lane per lane name, for runs, builds and incidents. No end: still going, drawn to now. start and end: ISO times or epoch milliseconds. A span with ref opens it.",
    example: { type: "Timeline", props: { items: [{ lane: "Mira", start: "2026-12-06T10:00:00Z", end: "2026-12-06T10:00:09Z", label: "sh fixtures.sh", status: "exit 2" }] } },
  },
  Steps: {
    props: z.strictObject({ items: z.array(z.strictObject({ ...item, status, text: z.string().nullish() })) }),
    description: "Ordered steps, each with its recorded status, words, facts and a ref to its evidence.",
    example: { type: "Steps", props: { items: [{ title: "Reproduce 117", status: "done", ref: "entry:Mira/4f2a" }, { title: "Patch scanString", status: "running" }, { title: "Review", status: "pending" }] } },
  },
} satisfies Record<string, ComponentDef>;
