import { parse, View, type Spec } from "vega";
import { compile, type TopLevelSpec } from "vega-lite";
import { expressionInterpreter } from "vega-interpreter";
import type { Look } from "../views/drawing.tsx";

const config = (look: Look) => {
  const axis = {
    domainColor: look.line2,
    tickColor: look.line2,
    gridColor: look.line,
    labelColor: look.fg3,
    titleColor: look.fg2,
    labelFont: look.mono,
    labelFontSize: 11,
    titleFont: look.sans,
    titleFontSize: 12,
    titleFontWeight: 500,
    titlePadding: 10,
    labelPadding: 6,
    tickSize: 4,
  };
  return {
    background: null,
    font: look.sans,
    padding: 4,
    view: { stroke: null, continuousHeight: 168 },
    title: {
      color: look.fg,
      font: look.sans,
      fontSize: 13,
      fontWeight: 600,
      anchor: "start",
      offset: 12,
      subtitleColor: look.fg3,
      subtitleFont: look.sans,
    },
    axis,
    axisX: { grid: false, labelAngle: 0, labelOverlap: "greedy", labelSeparation: 6 },
    axisY: { domain: false, ticks: false },
    legend: {
      labelColor: look.fg2,
      titleColor: look.fg2,
      labelFont: look.sans,
      labelFontSize: 12,
      titleFont: look.sans,
      titleFontSize: 12,
      titleFontWeight: 500,
      symbolStrokeWidth: 1.5,
    },
    header: { labelColor: look.fg2, titleColor: look.fg, labelFont: look.sans, titleFont: look.sans },
    range: {
      category: look.hues,
      ordinal: [look.line2, look.fg],
      ramp: [look.bg3, look.fg],
      heatmap: [look.bg3, look.fg],
      diverging: [look.hues[0], look.bg3, look.hues[1]],
    },
    mark: { color: look.hues[0] },
    line: { strokeWidth: 1.5 },
    point: { filled: true, size: 36 },
    bar: { binSpacing: 2, discreteBandSize: { band: 0.56 } },
    rule: { color: look.fg3 },
    text: { color: look.fg, font: look.sans, fontSize: 12 },
    style: { "guide-label": { font: look.mono }, "guide-title": { font: look.sans } },
  };
};

const single = (spec: Record<string, unknown>) =>
  !["facet", "repeat", "concat", "hconcat", "vconcat"].some((key) => key in spec);

// Vega never reads a URL: data is inline in the spec or bound from view state; the expression interpreter needs no eval.
export async function draw(
  spec: Record<string, unknown>,
  { data, width, look, pick }: { data?: unknown[]; width: number; look: Look; pick: (datum: unknown) => void },
) {
  let refused: Error | null = null;
  const refuse = (uri: unknown) =>
    Promise.reject((refused = new Error(`a plot reads no URL (${String(uri)}): put the values in the spec`)));
  const lite = { ...spec, ...(data ? { data: { values: data } } : {}) };
  if (single(lite) && !("width" in lite))
    Object.assign(lite, { width, autosize: { type: "fit-x", contains: "padding" } });
  const compiled = compile(lite as TopLevelSpec, { config: config(look) as never }).spec;
  const node = document.createElement("div");
  const view = new View(parse(compiled as Spec, undefined, { ast: true }), {
    expr: expressionInterpreter,
    loader: { load: refuse, sanitize: refuse, http: refuse, file: refuse } as never,
    renderer: "svg",
    container: node,
    hover: true,
  });
  view.addEventListener("click", (_, item) => item?.datum && pick(JSON.parse(JSON.stringify(item.datum))));
  await view.runAsync();
  if (refused) throw (view.finalize(), refused);
  return { node, finalize: () => view.finalize() };
}
