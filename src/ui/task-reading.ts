import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { paneSlot } from "./pane.ts";

// Back resumes that visit, not the last time the same task happened to be open.
// The shell preserves opaque history tokens through side-panel changes. No DOM,
// task contents, or drafts go into the history or a preference.
type Reading = { scope: string; top: number; folds: Map<string, boolean>; anchor?: { id: string; offset: number } };
const readings = new Map<string, Reading>();
export const TaskReading = createContext<Reading | null>(null);
export function useTaskFold(id: string) {
  const visit = useContext(TaskReading);
  const [open, set] = useState(() => visit?.folds.get(id) ?? false);
  return [
    open,
    (value: boolean) => {
      visit?.folds.set(id, value);
      set(value);
    },
  ] as const;
}
function resume(view: HTMLElement, visit: Reading) {
  const { top, anchor } = visit;
  if (!top && !anchor) return;
  const observer = new ResizeObserver(() => {
    const target = anchor && view.querySelector<HTMLElement>(`[data-waypoint="${CSS.escape(anchor.id)}"]`);
    if (!target) {
      view.scrollTop = top;
      return;
    }
    view.scrollTop += target.getBoundingClientRect().top - view.getBoundingClientRect().top - anchor.offset;
    if (document.activeElement === document.body) target.focus({ preventScroll: true });
  });
  for (const node of view.children) observer.observe(node);
  // A late brief, result or link page can change the position. Yield on the
  // reader's first gesture, even if some reads haven't completed.
  const stop = () => {
    observer.disconnect();
    abort.abort();
    clearTimeout(timer);
  };
  const abort = new AbortController();
  const timer = setTimeout(stop, 2000);
  for (const event of ["wheel", "pointerdown", "keydown", "touchstart"])
    window.addEventListener(event, stop, { capture: true, signal: abort.signal });
  return stop;
}
export function useOverviewReading(task: number) {
  const page = useRef<HTMLDivElement>(null);
  const scope = `${paneSlot()}:${task}`;
  const [token] = useState<string>(() => history.state?.taskReading ?? crypto.randomUUID());
  const [visit] = useState<Reading>(() => {
    const prior = readings.get(token);
    return prior?.scope === scope ? prior : { scope, top: 0, folds: new Map() };
  });
  useLayoutEffect(() => {
    if (!history.state?.taskReading) history.replaceState({ ...history.state, taskReading: token }, "");
    const view = page.current!.parentElement!;
    const stop = resume(view, visit);
    return () => {
      stop?.();
      visit.top = view.scrollTop;
      const target = document.activeElement?.closest<HTMLElement>("[data-waypoint]");
      if (target && view.contains(target))
        visit.anchor = {
          id: target.dataset.waypoint!,
          offset: target.getBoundingClientRect().top - view.getBoundingClientRect().top,
        };
      else delete visit.anchor;
      readings.delete(token);
      readings.set(token, visit);
      if (readings.size > 32) readings.delete(readings.keys().next().value!);
    };
  }, [token, visit]);
  return { page, visit };
}
