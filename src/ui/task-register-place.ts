import { useLayoutEffect, useRef, type RefObject } from "react";
import type { TaskInfo, Instrument } from "./api.ts";
import { paneSlot } from "./pane.ts";
import { paths } from "./route.ts";

// Only the register belongs to this trail. The surrounding tabs may have
// changed while inspecting a task; go() will retain the current ones.
export function registerAddress(params: URLSearchParams) {
  const own = new URLSearchParams();
  for (const key of ["q", "layout", "scope", "at", "closed"]) {
    const value = params.get(key);
    if (value !== null) own.set(key, value);
  }
  return `${paths.tasks}?${own}`;
}
const marks = new Map<string, { path: string; top: number; inset: number; closed: boolean }>();
const rowFor = (list: ParentNode, id: number) => list.querySelector<HTMLElement>(`.task-line[data-id="${id}"]`);
export function leaveRegister(id: number) {
  const list = document.querySelector<HTMLElement>(".tasks-page > .task-list");
  if (!list) return;
  const slot = paneSlot();
  const row = rowFor(list, id);
  if (!row) return;
  const inset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
  marks.delete(slot);
  marks.set(slot, {
    path: registerAddress(new URLSearchParams(location.search)),
    top: list.scrollTop,
    inset,
    closed: row.dataset.status === "closed",
  });
  if (marks.size > 32) marks.delete(marks.keys().next().value!);
}
export function registerOrigin(task: TaskInfo) {
  const mark = marks.get(paneSlot());
  if (!mark || mark.closed || task.status !== "closed") return mark?.path;
  // A just-closed task can leave its lane while it is open. Reveal it under
  // the fold on return, but never silently discard a chosen scope or query.
  const url = new URL(mark.path, location.origin);
  if (!url.searchParams.has("scope") && url.searchParams.get("at") === String(task.id))
    url.searchParams.set("closed", "1");
  return url.pathname + url.search;
}

// An instrument-only match may arrive after the first paint. Never wait for a
// directory read after the reader has moved on to another search or row.
export function useRegisterPlace(
  list: RefObject<HTMLDivElement | null>,
  visit: string,
  at: number | null,
  views: ReadonlyMap<number, Instrument[]>,
) {
  const pending = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (location.pathname !== paths.tasks) return;
    pending.current = null;
    const slot = paneSlot();
    const mark = marks.get(slot);
    marks.delete(slot);
    const path = registerAddress(new URLSearchParams(location.search));
    const prior = mark?.path === path ? mark : undefined;
    const el = list.current!;
    if (prior) el.scrollTop = prior.top;
    if (!at) return;
    const row = rowFor(el, at);
    if (!row) {
      pending.current = path;
      return;
    }
    if (prior) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - prior.inset;
    reveal(row, !!prior);
  }, [visit]);
  useLayoutEffect(() => {
    if (!pending.current || !at) return;
    if (pending.current !== registerAddress(new URLSearchParams(location.search))) {
      pending.current = null;
      return;
    }
    const row = rowFor(list.current!, at);
    if (!row) return;
    pending.current = null;
    if (document.activeElement === document.body) reveal(row, false);
  }, [views, at]);
}
function reveal(row: HTMLElement, nearest: boolean) {
  if (document.hasFocus() && document.activeElement === document.body)
    row.querySelector<HTMLElement>(":scope > .t")?.focus({ preventScroll: true });
  row.scrollIntoView({ block: nearest ? "nearest" : "center", inline: "nearest" });
}
