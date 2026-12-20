import { createContext } from "react";

// One bookmark per open page, kept only as long as its snapshot. Each inline
// view numbers its own elements independently of the other views in the reply.
export function readingPlace(tabs = new Map<string, string>()) {
  let top = 0;
  return {
    tabs,
    input: { mode: "compact" as "compact" | "full" | "hidden", texts: new Map<number, string>() },
    scroll(this: void, body: HTMLElement | null) {
      if (!body) return;
      // Inline views and images can arrive after the scroll box. Retry a
      // clamped offset as the content grows, unless the reader has moved.
      let frame = 0;
      let applied = body.scrollTop;
      const restore = () => {
        if (body.scrollTop !== applied) return watch.disconnect();
        body.scrollTop = top;
        applied = body.scrollTop;
        if (applied >= top) watch.disconnect();
      };
      // Nucleus also uses ResizeObserver to settle the width of the page.
      const watch = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(restore);
      });
      if (top) watch.observe(body.querySelector(".md") ?? body);
      return () => {
        watch.disconnect();
        cancelAnimationFrame(frame);
        top = body.scrollTop;
      };
    },
  };
}

export type ReadingPlace = ReturnType<typeof readingPlace>;
export const ReadingPlace = createContext<ReadingPlace | undefined>(undefined);
export const InlineViewNumber = createContext(0);
