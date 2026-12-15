import type { Body, Point } from "./orbital.ts";
import type { Sling } from "./flight-drag.ts";

export function position(e: MouseEvent): Point {
  return { x: e.offsetX, y: e.offsetY };
}

type Press = { pointer: number; body: Body; origin: Point; time: number };

// Keep simple taps on the browser's native click / double-click path. A
// captured drag, including one released off stage, never opens the inspector.
export function gestures(
  canvas: HTMLCanvasElement,
  sling: Sling,
  satellite: (p: Point) => Body | undefined,
  schedule: () => void,
) {
  let press: Press | null = null;
  let dragged = false;
  function down(e: PointerEvent) {
    if (press || e.button !== 0 || !e.isPrimary) return;
    dragged = false;
    const origin = position(e);
    const body = satellite(origin);
    if (!body) return;
    press = { pointer: e.pointerId, body, origin, time: e.timeStamp };
    canvas.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (press?.pointer !== e.pointerId) return;
    const p = position(e);
    if (!dragged) {
      const { origin, body, time } = press;
      if (Math.hypot(p.x - origin.x, p.y - origin.y) < 5) return;
      dragged = true;
      sling.begin(body, origin, time);
      canvas.style.cursor = "grabbing";
    }
    sling.move(p, e.timeStamp);
    schedule();
  }
  function end(e: PointerEvent) {
    if (press?.pointer !== e.pointerId) return;
    press = null;
    if (!dragged) return;
    sling.release(e.timeStamp, e.type !== "pointerup");
    canvas.style.cursor = "";
    schedule();
  }
  const listeners = {
    pointerdown: down,
    pointermove: move,
    pointercancel: end,
    pointerup: end,
    lostpointercapture: end,
  };
  for (const [type, fn] of Object.entries(listeners)) canvas.addEventListener(type, fn as EventListener);
  return {
    dragged: () => dragged,
    dispose() {
      for (const [type, fn] of Object.entries(listeners)) canvas.removeEventListener(type, fn as EventListener);
      if (press && canvas.hasPointerCapture(press.pointer)) canvas.releasePointerCapture(press.pointer);
    },
  };
}
