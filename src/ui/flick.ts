import { useEffectEvent, useLayoutEffect, useRef } from "react";

type Step = 1 | -1;
type Turn = (step: Step) => void;
function horizontal(x: number, y: number) {
  return Math.abs(x) > 1.35 * Math.abs(y);
}

// Once a scroll starts vertically, crossing into a diagonal must not turn the page.
export function dragAxis(x: number, y: number) {
  if (Math.max(Math.abs(x), Math.abs(y)) < 8) return "pending";
  return horizontal(x, y) ? "pull" : "scroll";
}

export function release(x: number, y: number, ms: number, width: number): Step | undefined {
  if (!horizontal(x, y)) return;
  const distance = Math.abs(x);
  const threshold = Math.max(44, Math.min(88, width * 0.16));
  if (distance >= threshold || (distance >= 32 && distance >= ms * 0.5)) return x < 0 ? 1 : -1;
  return undefined;
}

// Wheel has no gesture-end event. Keep the latch through the entire momentum
// tail, including direction reversals and events landing over the new card.
export function wheelGesture(turn: Turn) {
  let last = -Infinity;
  let sum = 0;
  let vertical = 0;
  let done = false;
  return (x: number, y: number, time: number, blocked: boolean) => {
    if (time - last > 200) {
      sum = 0;
      vertical = 0;
      done = false;
    }
    last = time;
    sum += x;
    vertical += y;
    if (blocked || dragAxis(sum, vertical) === "scroll") done = true;
    if (blocked || !horizontal(x, y)) return false;
    if (!done && Math.abs(sum) >= 48) {
      done = true;
      turn(sum > 0 ? 1 : -1);
    }
    return true;
  };
}

// Leave widgets and horizontally scrolling content to their own controls.
function reserved(event: MouseEvent) {
  return (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    !!(event.target as Element).closest(
      "button, a, input, textarea, select, summary, [popover], [contenteditable], [role=button], pre, .inline-view, .output, table, .refs",
    )
  );
}

function side(deck: HTMLElement, e: MouseEvent) {
  const box = deck.getBoundingClientRect();
  const x = (e.clientX - box.left) / box.width;
  return x < 0.2 ? -1 : x > 0.8 ? 1 : undefined;
}

function tap(deck: HTMLElement, start: PointerEvent, end: PointerEvent) {
  if (deck.dataset.pulling || end.timeStamp - start.timeStamp > 500) return;
  if (dragAxis(end.clientX - start.clientX, end.clientY - start.clientY) !== "pending") return;
  if ((start.target as Element).closest(".nu-article")) return side(deck, start);
  return undefined;
}

function listen(deck: HTMLElement, turn: Turn) {
  const events = new AbortController();
  const { signal } = events;
  let start: PointerEvent | undefined;
  function reset() {
    if (start && deck.hasPointerCapture(start.pointerId)) deck.releasePointerCapture(start.pointerId);
    start = undefined;
    delete deck.dataset.pulling;
    deck.style.removeProperty("--pull");
  }
  deck.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary) return reset();
      if (e.button !== 0 || reserved(e)) return;
      if (e.pointerType === "mouse") {
        // Enlarged prose is for reading and native text selection.
        if ((e.target as Element).closest(".nu-reading[data-size=large] .md")) {
          start = e;
          return;
        }
        e.preventDefault();
        deck.querySelector<HTMLElement>(".deck-hand")?.focus({ preventScroll: true });
      }
      start = e;
      deck.setPointerCapture(e.pointerId);
    },
    { signal },
  );
  deck.addEventListener(
    "pointermove",
    (e) => {
      if (!start) {
        if (!reserved(e) && (e.target as Element).closest(".nu-article"))
          deck.dataset.side = String(side(deck, e) ?? 0);
        else delete deck.dataset.side;
        return;
      }
      if (e.pointerId !== start.pointerId) return;
      if (!deck.hasPointerCapture(e.pointerId)) return reset();
      const x = e.clientX - start.clientX;
      if (!deck.dataset.pulling) {
        const axis = dragAxis(x, e.clientY - start.clientY);
        if (axis === "pending") return;
        if (axis === "scroll") return reset();
        deck.dataset.pulling = "true";
      }
      deck.style.setProperty("--pull", `${x}px`);
    },
    { signal },
  );
  deck.addEventListener(
    "pointerup",
    (e) => {
      if (!start || e.pointerId !== start.pointerId) return;
      const step =
        tap(deck, start, e) ??
        release(e.clientX - start.clientX, e.clientY - start.clientY, e.timeStamp - start.timeStamp, deck.clientWidth);
      reset();
      if (step) turn(step);
    },
    { signal },
  );
  function cancel(e: PointerEvent) {
    if (e.target === deck && e.pointerId === start?.pointerId) reset();
  }
  deck.addEventListener("pointercancel", cancel, { signal });
  deck.addEventListener("lostpointercapture", cancel, { signal });
  deck.addEventListener(
    "pointerleave",
    () => {
      delete deck.dataset.side;
    },
    { signal },
  );
  window.addEventListener("blur", reset, { signal });
  const wheel = wheelGesture(turn);
  deck.addEventListener(
    "wheel",
    (e) => {
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? deck.clientWidth : 1;
      if (wheel(e.deltaX * scale, e.deltaY * scale, e.timeStamp, !!start || reserved(e))) e.preventDefault();
    },
    { passive: false, signal },
  );
  return () => {
    events.abort();
    delete deck.dataset.side;
    reset();
  };
}

export function useFlick(enabled: boolean, turn: Turn) {
  const ref = useRef<HTMLElement>(null);
  const advance = useEffectEvent(turn);
  useLayoutEffect(() => {
    return enabled && ref.current ? listen(ref.current, advance) : undefined;
  }, [enabled]);
  return ref;
}
