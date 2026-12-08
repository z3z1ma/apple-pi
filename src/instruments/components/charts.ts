import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";
import { format, reference, selecting } from "./display.ts";

const time = z.union([z.string(), z.number()]);
const id = z.union([z.string(), z.number()]);
const picked = z.unknown().optional();
const rows = z.array(z.record(z.string(), z.unknown()));
const ranging =
  "Bind range with $bindState: the human drags across the plot to set it to {from, to} (ISO for times); a click clears it.";

export const charts = {
  Chart: {
    props: z.strictObject({
      mark: z.enum([
        "line",
        "area",
        "bar",
        "stacked",
        "scatter",
        "heat",
        "histogram",
        "box",
        "pie",
        "donut",
        "radar",
        "funnel",
        "treemap",
        "calendar",
      ]),
      rows,
      x: z.string(),
      y: z.string().optional(),
      series: z.string().optional(),
      size: z.string().optional(),
      facet: z.string().optional(),
      horizontal: z.boolean().optional(),
      title: z.string().optional(),
      format: format.optional(),
      unit: z.string().optional(),
      range: picked,
      selected: picked,
    }),
    events: ["press"],
    description: `Rows as line, area, bar, scatter, heat, histogram, box, pie, donut, radar, funnel, treemap or calendar, one chart or one per facet. Flat rows, as SQL returns them. x, y, series, size and facet name fields, or paths such as /meta/cost; without y each row counts 1, and rows that share x and series add up. x is a number, an ISO time or a category.
line; area (stacked); bar (grouped; horizontal for long names); stacked (bars); scatter (size makes bubbles); heat (a cell per x and series, shaded by y); histogram (bins numeric x); box (quartiles of y per x); pie and donut (a slice per x); radar (a spoke per x, a shape per series); funnel (x stages in row order); treemap (a box per x, grouped by series); calendar (x days in week columns, shaded by y).
facet draws one small chart per value of that field on shared scales. An agent's series is in its hue and mark. The human reads values at the pointer or with the arrow keys and hides series in the legend; more points than pixels are thinned to what the plot can show. ${selecting("datum {x, y, series} under their field names")} ${ranging} (line, area, bar, scatter)`,
    example: {
      type: "Chart",
      props: {
        title: "spend by agent",
        mark: "stacked",
        rows: { $state: "/data/spend" },
        x: "day",
        y: "cost",
        series: "agent",
        format: "money",
        selected: { $bindState: "/pick" },
      },
    },
  },
  Sparkline: {
    props: z.strictObject({
      values: z.array(z.union([z.number(), z.null(), z.looseObject({ value: z.number().nullable() })])),
      label: z.string().optional(),
      format: format.optional(),
    }),
    description:
      "A word-sized line of values with the last one printed. values: numbers, or rows from SQL ... AS value. Inline in text, a Stat or a Facts value. In a Table, the column format spark draws one from a cell holding a list.",
    example: { type: "Sparkline", props: { label: "p95 ms", values: [210, 190, 260, 240, 180, 175] } },
  },
  Gauge: {
    props: z.strictObject({
      label: z.string(),
      value: z.number().nullable(),
      max: z.number(),
      min: z.number().optional(),
      target: z.number().optional(),
      format: format.optional(),
      unit: z.string().optional(),
    }),
    description:
      "One value on an arc from min (default 0) to max, with an optional target tick. For a budget used, a load or a score.",
    example: { type: "Gauge", props: { label: "budget used", value: 412, max: 600, target: 500, format: "money" } },
  },
  Flow: {
    props: z.strictObject({
      rows,
      from: z.string(),
      to: z.string(),
      value: z.string().optional(),
      title: z.string().optional(),
      format: format.optional(),
      selected: picked,
    }),
    events: ["press"],
    description: `Quantities moving between stages (a sankey): where cost goes, how work moves between states. A band runs from each row's from node to its to node, as wide as value (else 1 per row). Nodes sit in columns from the sources. ${selecting("link {from, to, value}")}`,
    example: {
      type: "Flow",
      props: {
        rows: [
          { from: "inbox", to: "triaged", n: 40 },
          { from: "triaged", to: "fixed", n: 28 },
          { from: "triaged", to: "wontfix", n: 12 },
        ],
        from: "from",
        to: "to",
        value: "n",
      },
    },
  },
  Timeline: {
    props: z.strictObject({
      items: z.array(
        z.strictObject({
          id: id.optional(),
          lane: z.string(),
          start: time,
          end: time.nullish(),
          label: z.string().nullish(),
          status: z.string().nullish(),
          ref: reference.nullish(),
        }),
      ),
      markers: z.array(z.strictObject({ at: time, label: z.string() })).optional(),
      links: z.array(z.strictObject({ from: id, to: id })).optional(),
      range: picked,
    }),
    description: `Spans on a time axis, a row per lane: runs, incidents, a gantt of work. An agent's lane is in its hue. No end: still going. Times: ISO or epoch milliseconds. markers: labelled instants. links: arrows between span ids. A span with ref opens it. ${ranging}`,
    example: {
      type: "Timeline",
      props: {
        items: [
          {
            id: "a",
            lane: "Mira",
            start: "2026-12-06T10:00:00Z",
            end: "2026-12-06T10:20:00Z",
            label: "reproduce",
            status: "done",
          },
          { id: "b", lane: "Sol", start: "2026-12-06T10:20:00Z", label: "patch" },
        ],
        markers: [{ at: "2026-12-06T10:30:00Z", label: "review" }],
        links: [{ from: "a", to: "b" }],
      },
    },
  },
} satisfies Record<string, ComponentDef>;
