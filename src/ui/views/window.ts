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

// Inside a bounded table or log, a single unfolded cell or wrapped line can be many screens tall.
// Keep the estimate for *undrawn* rows stable. Locate the reader among real rows and compensate
// for any change of height above that row when exchanging a block of rows for a spacer.
function readingRow(rows: NodeListOf<HTMLElement>, top: number, pitch: number) {
  const first = rows[0]!.getBoundingClientRect().top;
  if (top < first) return Math.floor((top - first) / pitch);
  const last = rows[rows.length - 1]!.getBoundingClientRect().bottom;
  if (top >= last) return rows.length + Math.floor((top - last) / pitch);
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid]!.getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Jumping the thumb into a spacer has no old DOM row to anchor against. Honour the
// two scroll limits and otherwise put the estimated row at the top.
function scrollAnchor(port: HTMLElement, rows: NodeListOf<HTMLElement>, start: number, offset: number) {
  if (port.scrollTop <= 0) return null;
  if (port.scrollHeight - port.clientHeight - port.scrollTop < 2) return "end" as const;
  const row = rows[offset];
  const top = row ? row.getBoundingClientRect().top : port.getBoundingClientRect().top;
  return { index: start + offset, top };
}

export function useBoundedRows<E extends HTMLElement>(count: number, pitch: number) {
  const ref = useRef<E>(null);
  const box = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState({ start: 0, size: 64 });
  const start = Math.min(span.start, Math.max(0, count - span.size));
  const end = Math.min(count, start + span.size);
  const anchor = useRef<ReturnType<typeof scrollAnchor>>(null);
  useLayoutEffect(() => {
    const port = box.current;
    const body = ref.current;
    if (!port || !body || !count) return;
    const rows = body.querySelectorAll<HTMLElement>(":scope > [data-row]:not([data-pinned])");
    const previous = anchor.current;
    anchor.current = null;
    if (previous === "end") port.scrollTop = port.scrollHeight;
    else if (previous && rows[previous.index - start]) {
      port.scrollTop += rows[previous.index - start]!.getBoundingClientRect().top - previous.top;
    }
    const place = () => {
      if (!rows.length || !port.clientHeight) return;
      const offset = readingRow(rows, port.getBoundingClientRect().top, pitch);
      const page = Math.max(8, Math.ceil(port.clientHeight / pitch));
      const size = 4 * page;
      const next = Math.max(0, Math.min(count - size, (Math.floor((start + offset) / page) - 1) * page));
      if (next === start && size === span.size) return;
      anchor.current = scrollAnchor(port, rows, start, offset);
      setSpan({ start: next, size });
    };
    const observer = new ResizeObserver(place);
    observer.observe(port);
    port.addEventListener("scroll", place, { passive: true });
    return () => {
      observer.disconnect();
      port.removeEventListener("scroll", place);
    };
  });
  const reveal = (index: number) => {
    if (index >= start && index < end) return;
    anchor.current = null;
    setSpan({ start: Math.max(0, index - Math.floor(span.size / 2)), size: span.size });
  };
  return { ref, box, start, end, reveal, before: start * pitch, after: (count - end) * pitch };
}
