import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

const source = z.strictObject({ source: z.string().min(1) });

export const drawing = {
  Diagram: {
    props: source,
    description:
      "A Mermaid diagram from its source: flowchart, sequence, state, class, ER, gantt, mindmap, timeline, git graph, pie or any other kind Mermaid draws, in the interface's type and colours.",
    example: {
      type: "Diagram",
      props: { source: "flowchart LR\n  scan --> parse --> check\n  check -->|fails| scan" },
    },
  },
  Plot: {
    props: z.strictObject({ spec: z.record(z.string(), z.unknown()), data: z.array(z.unknown()).optional() }),
    events: ["press"],
    description:
      "Any chart as a Vega-Lite spec, in the interface's type and colours. data, such as rows from a source, replaces the spec's data; otherwise the values are inline in the spec, as a plot reads no URL. Without a width it takes the width it is given. A click on a mark fires press with the mark's datum at /event.",
    example: {
      type: "Plot",
      props: {
        spec: {
          mark: "bar",
          encoding: { x: { field: "agent", type: "nominal" }, y: { field: "cost", type: "quantitative" } },
        },
        data: { $state: "/data/cost" },
      },
    },
  },
  Svg: {
    props: source,
    description:
      'A drawing as SVG source, shown as an image: nothing in it runs or loads. The interface\'s colours are CSS variables in it, --fg, --fg-2, --fg-3, --bg, --bg-2, --bg-3, --line and --line-2 (style="fill: var(--fg-3)"), and currentColor is the ink.',
    example: {
      type: "Svg",
      props: {
        source:
          '<svg viewBox="0 0 120 40"><rect x="1" y="1" width="118" height="38" fill="none" stroke="currentColor"/></svg>',
      },
    },
  },
  Math: {
    props: source,
    description: "A formula in TeX (KaTeX), set as display math.",
    example: { type: "Math", props: { source: "\\sum_{i=1}^{n} x_i^2" } },
  },
} satisfies Record<string, ComponentDef>;
