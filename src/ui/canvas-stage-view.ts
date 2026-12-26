import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Box, Point } from "../core/canvas.ts";
import type { CanvasStageProps } from "./canvas-stage.tsx";
import { canvasBounds, center } from "../core/canvas-geometry.ts";
import { distance } from "./canvas-stage-drag.ts";

export type View = Point & { z: number };
export const world = (v: View, p: Point): Point => ({ x: (p.x - v.x) / v.z, y: (p.y - v.y) / v.z });
export function local(el: Element, e: { clientX: number; clientY: number }) {
  const { left, top } = el.getBoundingClientRect();
  return { x: e.clientX - left, y: e.clientY - top };
}
function frame(anchor: Point, dest: Point, z: number) {
  return { x: dest.x - anchor.x * z, y: dest.y - anchor.y * z, z };
}
const clamp = (z: number) => Math.max(0.00001, Math.min(8, z));
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

// Use the live transform for input: several wheel or touch events can precede
// a paint. The world point under the cursor or pinch center stays anchored.
export function useCamera(root: RefObject<SVGSVGElement | null>, stage: CanvasStageProps) {
  const { items, focus, baseline } = stage;
  const focusKey = JSON.stringify(focus);
  const awaitingSeed = useRef(!focus && !items.length);
  const [view, render] = useState<View>({ x: 0, y: 0, z: 1 });
  const [size, resize] = useState({ w: 0, h: 0 });
  const current = useRef(view);
  const previous = useRef<Point | null>(null);
  const fitted = useRef<Box | null>(null);
  function change(v: View, box: Box | null = null) {
    fitted.current = box;
    current.current = v;
    render(v);
  }
  const middle = () => ({ x: (root.current?.clientWidth ?? 0) / 2, y: (root.current?.clientHeight ?? 0) / 2 });
  function fit(b: Box) {
    const m = middle();
    const z = clamp(Math.min(1, Math.max(m.x, 2 * m.x - 80) / (b.w || 1), Math.max(m.y, 2 * m.y - 80) / (b.h || 1)));
    previous.current = m;
    change(frame(center(b), m, z), b);
  }
  function zoom(factor: number, p = middle()) {
    const v = current.current;
    change(frame(world(v, p), p, clamp(v.z * factor)));
  }
  function pan(a: Point, b: Point) {
    const v = current.current;
    change({ x: v.x + b.x - a.x, y: v.y + b.y - a.y, z: v.z });
  }
  function pinch(a: Point, b: Point, fixed: Point) {
    const v = current.current;
    const scale = distance(fixed, b) / Math.max(1, distance(fixed, a));
    change(frame(world(v, midpoint(a, fixed)), midpoint(b, fixed), clamp(v.z * scale)));
  }
  useLayoutEffect(() => {
    stage.onZoom(view.z);
  }, [view.z]);
  useLayoutEffect(() => {
    // A collaborator may populate an empty board while it is open. Fit once,
    // never for local drawing, a saved reference or a manually moved camera.
    if (!awaitingSeed.current || !items.length) return;
    awaitingSeed.current = false;
    if (baseline && !focus && fitted.current) fit(canvasBounds(items));
  }, [items]);
  useLayoutEffect(() => {
    const el = root.current!;
    previous.current = null;
    function measure() {
      if (!el.clientWidth || !el.clientHeight) return;
      resize({ w: el.clientWidth, h: el.clientHeight });
      const old = previous.current;
      if (!old) fit(focus?.box ?? canvasBounds(items));
      else if (fitted.current) fit(fitted.current);
      else pan(old, middle());
      previous.current = middle();
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [focusKey]);
  useLayoutEffect(() => {
    const el = root.current!;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * unit * 0.006), local(el, e));
      else pan({ x: e.deltaX * unit, y: e.deltaY * unit }, { x: 0, y: 0 });
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  // A jump is a one-shot camera move, not a new selection or a continuing follow.
  useLayoutEffect(() => {
    const box = stage.jump;
    if (!box) return;
    const m = middle();
    awaitingSeed.current = false;
    change(frame(center(box), m, clamp(Math.min((2 * m.x) / box.w, (2 * m.y) / box.h))));
  }, [stage.jump]);
  return {
    view,
    size,
    live: () => current.current,
    zoom,
    fit,
    pan,
    pinch,
    center: () => world(current.current, middle()),
  };
}
