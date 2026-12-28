import { workObject } from "../../core/work-object.ts";
import { RefChip, WorkspaceChip } from "../ref-chip.tsx";
// What the data and display components share: formats, the status mark, references, selection, measuring and ticks.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { getByPath } from "@json-render/core";
import { useBoundProp, useStateStore } from "@json-render/react";
import { reference } from "../../instruments/components/display.ts";
import { dollars } from "../facts.ts";
import { absolute, useView } from "./host.tsx";
import type { ViewProps } from "./registry.tsx";

export type Format = "number" | "money" | "duration" | "percent" | "time" | "status" | "ref" | "spark";

// The field of a row a prop names: a JSON pointer such as /meta/status reads a nested value, any other name the field of
// that name. A nested object or list is its JSON text.
export function field(row: unknown, name: string): string | number | boolean | null | undefined {
  const value = name.startsWith("/") ? getByPath(row, name) : (row as Record<string, unknown> | null)?.[name];
  return value !== null && typeof value === "object"
    ? JSON.stringify(value)
    : (value as string | number | boolean | null | undefined);
}

const grouped = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
// Keep small measurements distinct instead of rounding a whole scale to zero.
const small = (v: number) => v !== 0 && Math.abs(v) < 0.01;
const digits = (v: number) => (small(v) ? String(+v.toPrecision(3)) : grouped.format(v));
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function duration(s: number) {
  if (s !== 0 && Math.abs(s) < 0.001) return `${+(s * 1e6).toPrecision(3)}µs`;
  if (s < 1) return `${Math.round(s * 1000)}ms`;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`;
  if (m < 24 * 60) return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}

export const when = (t: string | number) => (typeof t === "number" ? t : Date.parse(t));
export const isTime = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v) && !Number.isNaN(Date.parse(v));

export function clock(t: number, step = 1000) {
  const date = new Date(t);
  if (step >= DAY) return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: step < MINUTE ? "2-digit" : undefined,
    hourCycle: "h23",
  });
  return new Date().toDateString() === date.toDateString()
    ? time
    : `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

export function formatted(value: unknown, format?: Format): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (format === "time") return Number.isNaN(when(value as string)) ? String(value) : clock(when(value as string));
  if (typeof value !== "number") return String(value);
  return formattedNumber(value, format);
}

function formattedNumber(value: number, format?: Format) {
  if (format === "money") return small(value) ? `$${digits(value)}` : dollars(value);
  if (format === "duration") return duration(value);
  if (format === "percent") return `${digits(value * 100)}%`;
  return format === "number" ? digits(value) : String(value);
}

export function tone(status: string) {
  const s = status.toLowerCase();
  if (s === "exit 0" || ["ok", "done", "passed", "success"].includes(s)) return "ok";
  if (/^exit -?\d+$/.test(s) || ["failed", "error", "timed_out", "interrupted"].includes(s)) return "failed";
  if (s === "running") return "running";
  if (["pending", "queued", "draft"].includes(s)) return "pending";
  return s === "waiting" ? "waiting" : "plain";
}

export const StatusMark = ({ status, label }: { status: string; label?: string | undefined }) => {
  const t = tone(status);
  return (
    <span className="state-word" data-tone={t}>
      {t !== "plain" && <i aria-hidden="true" />}
      {label ?? status.replace("_", " ")}
    </span>
  );
};

export function useIsRef() {
  const rules = useView().live.state?.referenceRules?.rules;
  return (value: unknown): value is string =>
    typeof value === "string" && (reference.safeParse(value).success || !!workObject(value, rules));
}

function refLabel(ref: string) {
  const [kind, target] = [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];
  if (kind === "file" || kind === "view")
    return target
      .replace(/@sha256:\w+/, "")
      .split("/")
      .pop();
  if (kind !== "entry" && kind !== "agent") return undefined;
  return target.replace(/\b([0-9a-f]{6})[0-9a-f]+/g, "$1");
}

export function RefButton({ value }: { value: string }) {
  const { open, dir, live } = useView();
  if (workObject(value, live.state?.referenceRules?.rules)) return <RefChip value={value} />;
  if (!reference.safeParse(value).success) return <span>{value}</span>;
  return (
    <WorkspaceChip value={absolute(value, dir)} activate={() => open(value)}>
      {refLabel(value)}
    </WorkspaceChip>
  );
}

// Space selects and Enter presses; arrows move focus to the neighbouring row.
export const rowKeys = (select: (press?: boolean) => void) => (e: KeyboardEvent<HTMLElement>) => {
  if (e.target !== e.currentTarget) return;
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    select(e.key === "Enter");
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    (
      (e.key === "ArrowDown"
        ? e.currentTarget.nextElementSibling
        : e.currentTarget.previousElementSibling) as HTMLElement | null
    )?.focus();
  }
};

const same = (a: unknown, b: unknown) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if ("id" in a && "id" in b) return a.id === b.id;
  return JSON.stringify(a) === JSON.stringify(b);
};

// The item, written to the bound state path (or kept here when unbound). Bound, a click selects and a click on the
// selected item presses; unbound, a click presses. An item with an id stays selected as its values change, and the
// state follows its latest values.
// An event that carries a value, when bound: the value is written to view state at /event, then the event's action runs.
export function useCarried(view: ViewProps<unknown>, event: string) {
  const store = useStateStore();
  const { emitting } = useView();
  const handle = view.on(event);
  return handle.bound
    ? async (value: unknown) => (
        store.set("/event", value),
        (emitting.current = { element: view.element, event: value }),
        handle.emit()
      )
    : null;
}

// Whether an event proposes an act: then what the human did waits in the composer, drawn in place, and nowhere else.
export const proposes = (view: ViewProps<unknown>, event: string) =>
  [view.element.on?.[event] ?? []].flat().some((b) => b.action === "propose");

// Only id matches can have different contents to push back into a binding. A
// virtualized collection may supply a lookup instead of materializing all items.
type SelectionItems = unknown[] | ((id: unknown) => unknown);
function latestSelection(items: SelectionItems, selected: unknown) {
  if (!selected || typeof selected !== "object" || !("id" in selected)) return undefined;
  return typeof items === "function" ? items(selected.id) : items.find((item) => same(item, selected));
}

export function useSelection(view: ViewProps<{ selected?: unknown }>, items: SelectionItems) {
  const path = view.bindings?.selected;
  const [bound, setBound] = useBoundProp<unknown>(view.props.selected, path);
  const [local, setLocal] = useState<unknown>(null);
  const selected = path ? bound : local;
  const latest = path ? latestSelection(items, selected) : undefined;
  useEffect(() => {
    if (path && latest !== undefined && JSON.stringify(latest) !== JSON.stringify(selected)) setBound(latest);
  }, [latest, selected]);
  const press = view.on("press");
  const { emitting } = useView();
  return {
    is: (item: unknown) => same(item, selected),
    select: (item: unknown, now = false) => {
      const again = same(item, selected);
      if (path) setBound(item);
      else setLocal(item);
      if (!path || again || now) {
        emitting.current = { element: view.element, event: item };
        press.emit();
      }
    },
  };
}

export function DataFilter({
  noun,
  query,
  setQuery,
  matches,
  total,
  enter,
  children,
}: {
  noun: "row" | "line";
  query: string;
  setQuery: (value: string) => void;
  matches: number;
  total: number;
  enter: () => void;
  children?: ReactNode;
}) {
  const label = `Filter ${noun}s`;
  return (
    <div className="table-filter">
      <label>
        <svg aria-hidden="true" viewBox="0 0 20 20">
          <circle cx="8.5" cy="8.5" r="5.75" />
          <path d="m13 13 4.5 4.5" />
        </svg>
        <input
          type="search"
          placeholder={label}
          aria-label={label}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && query) {
              e.preventDefault();
              e.stopPropagation();
              setQuery("");
            }
            if ((e.key === "ArrowDown" || e.key === "Enter") && matches) {
              e.preventDefault();
              enter();
            }
          }}
        />
      </label>
      <span className="table-count" aria-live="polite" aria-atomic="true">
        {query.trim() && (
          <>
            <b>{matches.toLocaleString()}</b> of{" "}
          </>
        )}
        {total.toLocaleString()} {noun}
        {total === 1 ? "" : "s"}
      </span>
      {children}
    </div>
  );
}

export function useWidth<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

// Round steps that cover [low, high] in about `count` intervals.
export function niceTicks(low: number, high: number, count: number) {
  const span = high - low || Math.abs(high) || 1;
  const rough = span / Math.max(1, count);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough)!;
  const first = Math.floor(low / step) * step;
  const last = Math.max(first + step, Math.ceil((low + span) / step) * step);
  return Array.from({ length: Math.round((last - first) / step) + 1 }, (_, i) => +(first + i * step).toPrecision(12));
}

const TIME_STEPS = [1, 2, 5, 10, 15, 30]
  .map((s) => s * 1000)
  .concat(
    [1, 2, 5, 10, 15, 30].map((m) => m * MINUTE),
    [1, 2, 3, 6, 12].map((h) => h * HOUR),
    [1, 2, 7, 14, 28].map((d) => d * DAY),
  );

// Round time steps that cover [low, high] with at most `count` intervals; the ends are round, so a growing range
// moves only its present edge.
export function timeTicks(low: number, high: number, count: number) {
  const step = TIME_STEPS.find((s) => (high - low) / s <= Math.max(1, count)) ?? TIME_STEPS.at(-1)!;
  const offset = new Date(low).getTimezoneOffset() * MINUTE;
  const first = Math.floor((low - offset) / step) * step + offset;
  const last = Math.max(first + step, Math.ceil((high - offset) / step) * step + offset);
  return { step, ticks: Array.from({ length: Math.round((last - first) / step) + 1 }, (_, i) => first + i * step) };
}

export const Title = ({ text, children }: { text?: string | undefined; children?: ReactNode }) =>
  text || children ? (
    <figcaption className="chart-head">
      {text && <span className="chart-title">{text}</span>}
      {children}
    </figcaption>
  ) : null;

// The human's pending changes to what a view shows: each one undoable, all drafted as one message. Nothing is recorded.
export function Pending({
  count,
  noun,
  verb,
  lines,
  onDraft,
  onUndo,
}: {
  count: number;
  noun: string;
  verb: string;
  lines: ReactNode;
  onDraft: () => void;
  onUndo: () => void;
}) {
  if (!count) return null;
  return (
    <div className="pending-bar" role="region" aria-label={`your ${noun}`}>
      <ul className="pending-list">{lines}</ul>
      <p className="pending-foot">
        <button type="button" className="btn primary small" onClick={onDraft}>
          {verb}
        </button>
        <button type="button" className="btn small" onClick={onUndo}>
          Undo all
        </button>
      </p>
    </div>
  );
}

// A key binding from KEYS as a control's tooltip.
export const keyTitle = (of: { keys: string[][]; does: string }) =>
  `${of.does} · ${of.keys.map((keys) => keys.join(" ")).join(" or ")}`;
