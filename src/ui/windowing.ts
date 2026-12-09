// A long list of rows of one height, in one column or a grid's columns, draws only the rows in its scroller's view, and one view more on each side so
// keyboard focus and a short scroll find rows already drawn. The space of the rows not drawn is kept as margin.
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

const scrollerOf = (element: HTMLElement) => {
  for (let up = element.parentElement; up; up = up.parentElement)
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return document.scrollingElement as HTMLElement;
};

export function useWindow<T extends HTMLElement>(count: number) {
  const list = useRef<T>(null);
  const [view, setView] = useState({ start: 0, end: Math.min(count, 1), row: 0, cols: 1 });
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const scroller = scrollerOf(element);
    const measure = () => {
      const row = (element.firstElementChild as HTMLElement | null)?.offsetHeight || view.row;
      if (!row) return setView({ start: 0, end: Math.min(count, 1), row: 0, cols: 1 });
      const grid = getComputedStyle(element).gridTemplateColumns;
      const cols = grid && grid !== "none" ? grid.split(" ").length : 1;
      const top =
        element.getBoundingClientRect().top -
        (parseFloat(element.style.marginTop) || 0) -
        (scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top);
      const seen = scroller.clientHeight;
      const start = Math.max(0, Math.floor((-top - seen) / row)) * cols;
      const end = Math.min(count, Math.ceil((-top + 2 * seen) / row) * cols);
      setView((was) =>
        was.start === start && was.end === end && was.row === row && was.cols === cols
          ? was
          : { start, end, row, cols },
      );
    };
    measure();
    const target = scroller === document.scrollingElement ? window : scroller;
    target.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => {
      target.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, [count, view.row]);
  const start = Math.min(view.start, count);
  const end = Math.max(start, Math.min(view.end, count));
  const style: CSSProperties = {
    marginTop: (start / view.cols) * view.row,
    marginBottom: Math.ceil((count - end) / view.cols) * view.row,
  };
  return { ref: list, start, end, style };
}

// A long list of rows of many heights draws from its start as far as one view past what is in view, and grows as the
// reading nears its end; the marker element goes after the drawn rows.
export function useGrowing<T extends HTMLElement>(count: number) {
  const marker = useRef<T>(null);
  const [drawn, setDrawn] = useState(1);
  useLayoutEffect(() => {
    const element = marker.current;
    if (!element || drawn >= count) return;
    const observer = new IntersectionObserver(([seen]) => seen?.isIntersecting && setDrawn((n) => n * 2), {
      root: scrollerOf(element),
      rootMargin: "100% 0px",
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [drawn, count]);
  return { marker, drawn: Math.min(drawn, count) };
}
