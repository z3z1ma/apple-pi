import { memo, useContext } from "react";
import { JSONUIProvider, Renderer } from "@json-render/react";
import type { Spec, UIElement } from "@json-render/core";
import type { TaskSummary } from "./api.ts";
import { ViewRegistry } from "./render-context.ts";

type Scope = TaskSummary["usage"]["direct"];
type Activity = NonNullable<TaskSummary["activity"]>;
const numbers = new Intl.NumberFormat();
const share = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

function comparison({ direct, subtree }: TaskSummary["usage"]): UIElement {
  function row(label: string, field: keyof Scope, format = (n: number) => numbers.format(n)) {
    return [label, format(direct[field]), format(subtree[field])];
  }
  return {
    type: "Table",
    props: {
      columns: ["Resource", "This task", "With subtasks"],
      rows: [
        row("Recorded cost", "usd", (value) => `$${value.toFixed(4)}`),
        row("Responses", "responses"),
        ...(subtree.unknown_cost ? [row("Without recorded cost", "unknown_cost")] : []),
        row("Input tokens", "input_tokens"),
        row("Output tokens", "output_tokens"),
        row("Cache reads (tokens)", "cache_read_tokens"),
        row("Cache writes (tokens)", "cache_write_tokens"),
        row("Inferences", "inferences"),
        row("Runs", "runs"),
        row("Active runs", "active_runs"),
        row("Commands", "commands"),
        row("Active commands", "active_commands"),
        row("Terminals", "terminals"),
        row("Active terminals", "active_terminals"),
      ],
    },
  };
}

function history({ first, last, bins }: Activity) {
  const start = Date.parse(first);
  const width = (Date.parse(last) - start) / bins.length;
  // Keep even sub-millisecond intervals distinct rather than aggregating equal ISO timestamps.
  const rows = bins.map((bin, i) => ({
    ...bin,
    interval: width < 1 ? i + 1 : new Date(start + i * width).toISOString(),
  }));
  const range = `${new Date(first).toLocaleString()} – ${new Date(last).toLocaleString()}`;
  return {
    history: { type: "Disclosure", props: { label: "Activity by interval" }, children: ["period", "plots"] },
    period: { type: "Text", props: { text: `${range} · ${bins.length} equal intervals` } },
    plots: { type: "Grid", props: { columns: 2 }, children: ["volume", "spend"] },
    volume: {
      type: "Chart",
      props: {
        mark: "bar",
        title: `Responses · peak ${numbers.format(Math.max(...bins.map((b) => b.responses)))}`,
        rows,
        x: "interval",
        y: "responses",
      },
    },
    spend: {
      type: "Chart",
      props: {
        mark: "area",
        title: `Recorded cost · peak $${Math.max(...bins.map((b) => b.usd)).toFixed(4)}`,
        rows,
        x: "interval",
        y: "usd",
        format: "money",
      },
    },
  };
}

function tokenReadings(scope: Scope) {
  const total = scope.input_tokens + scope.output_tokens + scope.cache_read_tokens + scope.cache_write_tokens;
  if (!total) return null;
  const ratio = scope.cache_read_tokens / total;
  return {
    tokens: { type: "Stat", props: { label: "Tokens", value: total } },
    cache: {
      type: "Stat",
      props: { label: "Cache read share", value: ratio > 0.999 && ratio < 1 ? ">99.9%" : share.format(ratio) },
    },
  };
}
function facts(s: Scope, tokens: boolean) {
  function work(label: string, value: number, active: number) {
    return { label: active ? `${label} · ${active} active` : label, value, format: "number" };
  }
  return [
    { label: "Inferences", value: s.inferences, format: "number" },
    work("Runs", s.runs, s.active_runs),
    work("Commands", s.commands, s.active_commands),
    work("Terminals", s.terminals, s.active_terminals),
    ...(tokens
      ? [
          { label: "Input", value: s.input_tokens, format: "number" },
          { label: "Output", value: s.output_tokens, format: "number" },
          { label: "Cache read", value: s.cache_read_tokens, format: "number" },
          { label: "Cache write", value: s.cache_write_tokens, format: "number" },
        ]
      : []),
  ];
}
function readings({ usage, activity }: TaskSummary): Spec {
  const s = usage.direct;
  const tokens = tokenReadings(s);
  const trace = activity && activity.bins.length > 1 ? activity : null;
  return {
    root: "usage",
    elements: {
      usage: {
        type: "Stack",
        props: {},
        children: ["totals", "facts", ...(s.unknown_cost ? ["missing"] : []), "details"],
      },
      details: { type: "Inline", props: {}, children: [...(trace ? ["history"] : []), "compare"] },
      totals: {
        type: "Grid",
        props: { columns: tokens ? 4 : 2 },
        children: ["responses", "cost", ...Object.keys(tokens ?? {})],
      },
      responses: {
        type: "Stat",
        props: { label: "Responses", value: s.responses, trend: trace?.bins.map((b) => b.responses) },
      },
      cost: {
        type: "Stat",
        props: { label: "Recorded cost", value: s.usd, format: "money", trend: trace?.bins.map((b) => b.usd) },
      },
      ...tokens,
      facts: { type: "Facts", props: { items: facts(s, !!tokens) } },
      missing: { type: "Text", props: { text: `Responses without recorded cost: ${numbers.format(s.unknown_cost)}` } },
      ...(trace && history(trace)),
      compare: { type: "Disclosure", props: { label: "Compare with subtasks" }, children: ["resources"] },
      resources: comparison(usage),
    },
  };
}

export const TaskUsage = memo(function TaskUsage({ summary }: { summary: TaskSummary }) {
  const registry = useContext(ViewRegistry);
  const total = summary.usage.subtree;
  if (!total.runs && !total.responses && !total.commands && !total.terminals) return null;
  return (
    <section className="canvas task-usage" aria-label="Task usage">
      <JSONUIProvider registry={registry}>
        <Renderer registry={registry} spec={readings(summary)} />
      </JSONUIProvider>
    </section>
  );
});
