// What every chart kind shares: series looks, number formats for axes, the reading box, the legend and a word-sized line.
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import type { z } from "zod";
import type { charts as schemas } from "../../instruments/components/charts.ts";
import { tint } from "../marks.tsx";
import { formatted, type Format } from "./common.tsx";
import type { useAgents } from "./host.tsx";
import "./charts.css";

type Agents = ReturnType<typeof useAgents>;
export type Value = string | number | boolean | null;
export type ChartProps = z.infer<(typeof schemas)["Chart"]["props"]>;
export type Extent = [number, number];

// The width of one mono-s figure, to fit labels before they are drawn.
export const CH = 6.6;
export const PLOT = 192;
export const CELL = 24;

export type Model = {
  kind: "number" | "time" | "category";
  names: string[];
  xs: number[];
  value: (x: number, s: number) => number | undefined;
  raw: (x: number) => Value;
  points: { x: number; y: number; s: number; size?: number | undefined }[];
  given: number;
};

// The name a field's value travels under in a datum: the field, or the last step of its path.
export const keyOf = (name: string) => name.split("/").filter(Boolean).at(-1) ?? name;

export type PlotProps = {
  m: Model;
  props: ChartProps;
  looks: Look[];
  keys: string[];
  hidden: Set<number>;
  focus: number | null;
  domain?: Extent;
  title?: string;
  pressed: Record<string, Value> | null;
  press: (datum: Record<string, Value>) => void;
  range?: { value: unknown; path?: string | undefined };
};

// The datum a mark stands for, under the names of its fields.
export const datum = (
  props: ChartProps,
  m: Model,
  x: number,
  s: number | null,
  y: number | undefined,
): Record<string, Value> => ({
  [keyOf(props.x)]: m.raw(x),
  ...(props.series && s !== null ? { [keyOf(props.series)]: m.names[s]! } : {}),
  [keyOf(props.y ?? "count")]: y ?? null,
});

export const isPressed = (
  pressed: Record<string, Value> | null,
  props: ChartProps,
  m: Model,
  x: number,
  s: number | null,
) =>
  !!pressed &&
  pressed[keyOf(props.x)] === m.raw(x) &&
  (!props.series || s === null || pressed[keyOf(props.series)] === m.names[s]);

export type Look = { style?: CSSProperties; "data-agent"?: ""; "data-hue"?: ""; "data-k"?: number };

// A series that names an agent takes its hue. Where agents are charted, the other series are ink and greys told
// apart by line style; where none is, each series takes the next categorical hue.
export function looks(names: string[], agentOf: Agents): Look[] {
  const agents = names.some((n) => agentOf(n));
  return names.map((name, i) => {
    const agent = agentOf(name);
    if (agent) return { style: agent.style, "data-agent": "" };
    return agents ? { "data-k": i % 4 } : { style: { "--a": tint(i) } as CSSProperties, "data-hue": "" };
  });
}

const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

// A value short enough for an axis or a slice: 12K, 3.4M, $1.2B, 4h 05m, 42%.
export function short(value: number, format: Format = "number"): string {
  if (format === "duration" || format === "time") return formatted(value, format);
  if (format === "percent") return Math.abs(value) < 0.1 ? formatted(value, format) : `${Math.round(value * 100)}%`;
  if (Math.abs(value) < 10_000) return fullNumber(value, format);
  const text = compactNumber.format(value);
  return format === "money" ? (value < 0 ? `-$${text.slice(1)}` : `$${text}`) : text;
}

function fullNumber(value: number, format: Format) {
  return format === "money"
    ? Number.isInteger(value)
      ? `$${value.toLocaleString("en-US")}`
      : formatted(value, "money")
    : formatted(value, "number");
}

export function dismissReading(e: KeyboardEvent, open: boolean, clear: () => void) {
  if (e.key !== "Escape" || !open) return false;
  e.preventDefault();
  e.stopPropagation();
  clear();
  return true;
}

export type Reading = {
  total?: boolean;
  active?: boolean;
  name: string;
  value: string;
  look?: Look | undefined;
  mark?: ReactNode;
};

// Keep neighbouring series around the current reading, with the total always visible.
function readingWindow(rows: Reading[]) {
  if (rows.length <= 5 || rows[0]?.active === undefined) return { visible: rows, position: null };
  const active = rows.findIndex((r) => r.active);
  const last = rows.at(-1)!;
  const count = last.total ? rows.length - 1 : rows.length;
  const start = Math.min(count - 3, Math.max(0, active - 1));
  const visible = rows.slice(start, start + 3);
  if (last.total) visible.push(last);
  return { visible, position: active < 0 ? `${count} series` : `${active + 1} / ${count}` };
}

export function Readout({ x, width, head, rows }: { x: number; width: number; head: string; rows: Reading[] }) {
  // Keep the reading beside the mark until it would leave the plot. Percentages in translate refer
  // to the reading's actual width, including long labels, without a measurement on every pointer move.
  const side: CSSProperties =
    x > width / 2
      ? { right: width - x + 12, transform: `translateX(max(0px, 100% - ${x - 12}px))` }
      : { left: x + 12, transform: `translateX(min(0px, ${width - x - 12}px - 100%))` };
  const { visible, position } = readingWindow(rows);
  return (
    <div className="readout" style={side} aria-live="polite">
      <p className="readout-head">
        {head}
        {position && <span>{position}</span>}
      </p>
      {visible.map((r, i) => (
        <p key={i} className="readout-row" data-active={r.active || undefined} data-total={r.total} {...r.look}>
          <i aria-hidden="true" />
          <span className="readout-name">
            {r.mark}
            {r.name}
          </span>
          <b>{r.value}</b>
        </p>
      ))}
    </div>
  );
}

export function Legend({
  names,
  looks,
  hidden,
  mark,
  agentOf,
  onToggle,
  onFocus,
}: {
  names: string[];
  looks: Look[];
  hidden: Set<number>;
  mark: string;
  agentOf: Agents;
  onToggle: (i: number) => void;
  onFocus: (i: number | null) => void;
}) {
  return (
    <ul className="legend" data-mark={mark}>
      {names.map((name, s) => (
        <li key={name} {...looks[s]}>
          <button
            type="button"
            aria-pressed={!hidden.has(s)}
            title={hidden.has(s) ? `Show ${name}` : `Hide ${name}`}
            onClick={() => onToggle(s)}
            onPointerEnter={() => onFocus(s)}
            onPointerLeave={() => onFocus(null)}
            onFocus={() => onFocus(s)}
            onBlur={() => onFocus(null)}
          >
            <i aria-hidden="true" />
            {agentOf(name)?.mark}
            {name}
          </button>
        </li>
      ))}
    </ul>
  );
}

// A line the size of a word: its values scaled to their own range, the last one printed after it.
export function Spark({ values, format, label }: { values: (number | null)[]; format?: Format; label?: string }) {
  const known = values.filter((v): v is number => typeof v === "number");
  if (!known.length) return <span className="spark">—</span>;
  let [low, high] = [Infinity, -Infinity];
  for (const v of known) [low, high] = [Math.min(low, v), Math.max(high, v)];
  const x = (i: number) => (values.length < 2 ? 32 : (i / (values.length - 1)) * 64);
  const y = (v: number) => 14 - ((v - low) / (high - low || 1)) * 12;
  const path = values
    .map((v, i) =>
      v === null ? "" : `${i && values[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`,
    )
    .join("");
  const last = values.findLastIndex((v) => v !== null);
  return (
    <span
      className="spark"
      role="img"
      aria-label={`${label ? `${label}: ` : ""}${known.map((v) => short(v, format)).join(", ")}`}
    >
      {label && <span className="spark-label">{label}</span>}
      <svg viewBox="-2 0 68 16" aria-hidden="true">
        <path d={path} />
        {values.map((v, i) =>
          v !== null && (i === last || (values[i - 1] == null && values[i + 1] == null)) ? (
            <circle key={i} cx={x(i)} cy={y(v)} r={i === last ? 1.75 : 1.25} />
          ) : null,
        )}
      </svg>
      <b>{short(values[last]!, format)}</b>
    </span>
  );
}
