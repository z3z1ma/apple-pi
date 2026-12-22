// Shared SVG axis labeling, coordinate input and brush interaction for chart and timeline plots.
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useBoundProp } from "@json-render/react";
import { clock, timeTicks } from "./common.tsx";
import { CH, type Value } from "./plot.tsx";

export const AXIS = 24;
export type Range = { from: Value; to: Value } | null;

// Round time ticks whose labels fit the width they share.
export function timeAxis(low: number, high: number, width: number) {
  const first = timeTicks(low, high, width / 96);
  const room = width / (Math.max(...first.ticks.map((t) => clock(t, first.step).length)) * CH + 16);
  return first.ticks.length - 1 > room ? timeTicks(low, high, room) : first;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const letters = (text: string) => Array.from(segmenter.segment(text), (part) => part.segment);

export function fitLabel(text: string, room: number) {
  const capacity = Math.max(0, Math.floor(room / CH));
  const chars = letters(text);
  return chars.length <= capacity ? text : capacity ? `${chars.slice(0, capacity - 1).join("")}…` : "";
}

// Axis labels centred on their ticks, kept inside [low, high], and dropped where they would touch the one before.
export function AxisLabels({
  ticks,
  low,
  high,
  y,
}: {
  ticks: { x: number; text: string }[];
  low: number;
  high: number;
  y: number;
}) {
  let end = -Infinity;
  return ticks.flatMap((t) => {
    const text = fitLabel(t.text, high - low);
    const width = letters(text).length * CH;
    const left = Math.min(high - width, Math.max(low, t.x - width / 2));
    if (left < end + 12) return [];
    end = left + width;
    return [
      <text key={t.x} className="axis" x={left} y={y}>
        {text}
      </text>,
    ];
  });
}

export const at = (e: PointerEvent<Element>) => e.clientX - e.currentTarget.getBoundingClientRect().left;
export const atY = (e: PointerEvent<Element>) => e.clientY - e.currentTarget.getBoundingClientRect().top;

// A range the human drags across a plot, written to the bound state path as {from, to}; a click clears it.
export function useBrush(value: unknown, path: string | undefined, pick: (a: number, b: number) => Range) {
  const [, set] = useBoundProp<unknown>(value, path);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const start = useRef<{ id: number; x: number } | null>(null);
  const cancel = () => {
    start.current = null;
    setDrag(null);
  };
  const position = (e: PointerEvent<Element>) =>
    Math.max(0, Math.min(e.currentTarget.getBoundingClientRect().width, at(e)));
  return {
    drag,
    down: (e: PointerEvent<Element>) => {
      if (!path || e.button !== 0 || !e.isPrimary) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const x = position(e);
      start.current = { id: e.pointerId, x };
      setDrag([x, x]);
    },
    move: (e: PointerEvent<Element>) => {
      if (start.current?.id === e.pointerId) setDrag([start.current.x, position(e)]);
    },
    // Read the release position directly: the last move need not have rendered yet.
    up: (e: PointerEvent<Element>) => {
      if (e.button !== 0 || !e.isPrimary) return true;
      if (!path) return false;
      if (start.current?.id !== e.pointerId) return true;
      const x = start.current.x;
      const end = position(e);
      cancel();
      const dragged = Math.abs(end - x) >= 3;
      set(dragged ? pick(Math.min(x, end), Math.max(x, end)) : null);
      return dragged;
    },
    cancel: (e: PointerEvent<Element>) => {
      if (start.current?.id === e.pointerId) cancel();
    },
    keys: (e: KeyboardEvent) => {
      if (path && e.key === "Escape" && (start.current || rangeOf(value))) {
        e.stopPropagation();
        cancel();
        set(null);
      }
    },
  };
}

export const rangeOf = (value: unknown): Range =>
  value && typeof value === "object" && "from" in value && "to" in value ? (value as Range) : null;

export function Shade({ from, to, top, height }: { from: number; to: number; top: number; height: number }) {
  return <rect className="brush" x={Math.min(from, to)} y={top} width={Math.abs(to - from)} height={height} />;
}
