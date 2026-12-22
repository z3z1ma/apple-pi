// Chart renderer dispatch, legends and shared facet selection.
import { useState } from "react";
import type { charts as schemas } from "../../instruments/components/charts.ts";
import { clock, Title, useSelection, when } from "./common.tsx";
import { useAgents } from "./host.tsx";
import { partComponents, parts } from "./parts.tsx";
import { rangeOf, type Range } from "./chart-axis.tsx";
import { chartModels, sharedExtent } from "./chart-model.ts";
import { Plot, Rows } from "./chart-cartesian.tsx";
import { Timeline } from "./chart-timeline.tsx";
import { Legend, looks, type ChartProps, type Model, type Value } from "./plot.tsx";
import type { Renderers, ViewProps } from "./registry.tsx";

const partMarks = new Set(["pie", "donut", "radar", "funnel", "treemap", "calendar"]);
function chartPart(props: ChartProps) {
  return partMarks.has(props.mark)
    ? parts[props.mark as keyof typeof parts]
    : props.horizontal && (props.mark === "bar" || props.mark === "stacked")
      ? Rows
      : Plot;
}

function showLegend(props: ChartProps, keysOf: string[], whole: Model) {
  return (
    (keysOf.length > 1 || !!props.series) &&
    props.mark !== "heat" &&
    props.mark !== "calendar" &&
    whole.points.length > 0
  );
}

function chartPressed(props: ChartProps) {
  return props.selected && typeof props.selected === "object" ? (props.selected as Record<string, Value>) : null;
}

function ChartTitle({ props, kind }: { props: ChartProps; kind: Model["kind"] }) {
  const range = rangeOf(props.range);
  return (
    <Title {...(props.title !== undefined ? { text: props.title } : {})}>
      {props.unit && <span className="chart-unit">{props.unit}</span>}
      {range && <span className="chart-range">{rangeText(range, kind)}</span>}
    </Title>
  );
}

function ChartView(view: ViewProps<ChartProps>) {
  const { props, bindings } = view;
  const agentOf = useAgents();
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [focus, setFocus] = useState<number | null>(null);
  const selection = useSelection(view, []);
  const pressed = chartPressed(props);
  const press = (d: Record<string, Value>) => selection.select(d);
  const { models, whole, keysOf } = chartModels(props);
  const look = looks(keysOf, agentOf);
  const shown = keysOf.map((_, i) => i).filter((i) => !hidden.has(i));
  const shared = models.length ? sharedExtent(props, models, shown) : undefined;
  const range =
    props.range !== undefined || bindings?.range ? { value: props.range, path: bindings?.range } : undefined;
  const Part = chartPart(props);
  const plot = (name: string, m: Model) => (
    <Part
      key={name}
      m={m}
      props={props}
      looks={look}
      keys={keysOf}
      hidden={hidden}
      focus={focus !== null && hidden.has(focus) ? null : focus}
      {...(shared !== undefined ? { domain: shared } : {})}
      {...(props.facet ? { title: name } : {})}
      pressed={pressed}
      press={press}
      {...(range ? { range } : {})}
    />
  );
  const legend = showLegend(props, keysOf, whole);
  const toggle = (s: number) =>
    setHidden((now) => (now.has(s) ? new Set([...now].filter((n) => n !== s)) : new Set(now).add(s)));
  return (
    <figure className="chart" data-mark={props.mark}>
      <ChartTitle props={props} kind={whole.kind} />
      {props.facet && models.length ? (
        <div className="facets">{models.map(([name, m]) => plot(name, m))}</div>
      ) : (
        plot("", whole)
      )}
      {legend && (
        <Legend
          names={keysOf}
          looks={look}
          hidden={hidden}
          mark={props.mark}
          agentOf={agentOf}
          onToggle={toggle}
          onFocus={setFocus}
        />
      )}
    </figure>
  );
}

const rangeText = (range: NonNullable<Range>, kind: Model["kind"]) =>
  kind === "time"
    ? `${clock(when(range.from as string))} → ${clock(when(range.to as string))}`
    : `${String(range.from)} → ${String(range.to)}`;

export const charts: Renderers<typeof schemas> = {
  Chart: (view) => <ChartView {...view} />,
  ...partComponents,

  Timeline,
};
