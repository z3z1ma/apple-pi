// A long run of rows drawn only where the human can see it: the rows in the nearest scrolling box's view and one view
// either side, the rest as space of their measured height. Short runs are drawn whole.
import { useLayoutEffect, useRef, useState } from "react";

const scroller = (el: HTMLElement | null): HTMLElement | null => {
  for (let at = el?.parentElement; at; at = at.parentElement)
    if (/(auto|scroll)/.test(getComputedStyle(at).overflowY)) return at;
  return null;
};

export function useWindow<E extends HTMLElement>(count: number) {
  const ref = useRef<E>(null);
  const row = useRef(28);
  const [port, setPort] = useState(() => innerHeight);
  const [span, setSpan] = useState<[number, number]>(() => [0, Math.ceil((2 * innerHeight) / row.current)]);
  const place = () => {
    const el = ref.current;
    if (!el) return;
    const box = scroller(el);
    const view = box ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    const height = view.bottom - view.top;
    const top = view.top - el.getBoundingClientRect().top;
    const start = Math.max(0, Math.floor((top - height) / row.current));
    const end = Math.min(count, Math.max(start, Math.ceil((top + 2 * height) / row.current)));
    setPort(height);
    setSpan((now) => (now[0] === start && now[1] === end ? now : [start, end]));
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = scroller(el) ?? window;
    box.addEventListener("scroll", place, { passive: true });
    addEventListener("resize", place);
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => {
      box.removeEventListener("scroll", place);
      removeEventListener("resize", place);
      observer.disconnect();
    };
  });
  const whole = count * row.current <= 3 * port;
  const [start, end] = whole ? [0, count] : [Math.min(span[0], count), Math.min(span[1], count)];
  useLayoutEffect(() => {
    const el = ref.current;
    const drawn = el?.querySelectorAll(":scope [data-row]");
    if (!drawn?.length) return;
    const height =
      (drawn[drawn.length - 1]!.getBoundingClientRect().bottom - drawn[0]!.getBoundingClientRect().top) / drawn.length;
    if (height > 0 && Math.abs(height - row.current) > 0.5) {
      row.current = height;
      place();
    }
  });
  return { ref, start, end, before: start * row.current, after: (count - end) * row.current };
}
