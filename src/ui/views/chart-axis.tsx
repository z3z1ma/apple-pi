// Shared SVG axis labeling, coordinate input and brush interaction for chart and timeline plots.
import { useState, type KeyboardEvent, type PointerEvent } from "react";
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
    const width = t.text.length * CH;
    const left = Math.min(high - width, Math.max(low, t.x - width / 2));
    if (left < end + 12) return [];
    end = left + width;
    return [
      <text key={t.x} className="axis" x={left} y={y}>
        {t.text}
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
  if (!path) return { drag: null, down() {}, move() {}, up: () => false, keys() {} };
  return {
    drag,
    down: (e: PointerEvent<Element>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag([at(e), at(e)]);
    },
    move: (e: PointerEvent<Element>) => drag && setDrag([drag[0], at(e)]),
    // Whether the human dragged a range, rather than clicked.
    up: () => {
      if (!drag) return false;
      const [a, b] = [Math.min(...drag), Math.max(...drag)];
      setDrag(null);
      set(b - a < 3 ? null : pick(a, b));
      return b - a >= 3;
    },
    keys: (e: KeyboardEvent) => e.key === "Escape" && set(null),
  };
}

export const rangeOf = (value: unknown): Range =>
  value && typeof value === "object" && "from" in value && "to" in value ? (value as Range) : null;

export function Shade({ from, to, top, height }: { from: number; to: number; top: number; height: number }) {
  return <rect className="brush" x={Math.min(from, to)} y={top} width={Math.abs(to - from)} height={height} />;
}
