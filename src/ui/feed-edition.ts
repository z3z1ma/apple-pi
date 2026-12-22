import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "./api.ts";
import { legacyCutoff, markRead } from "./catch-up-mark.ts";

type Page = api.WorkPage;
const empty: Page = { rows: [], more: false };
function append(page: Page, next: Page) {
  return { rows: page.rows.concat(next.rows), more: next.more };
}
// Keep the reading order fixed for this visit. Receipts change the count, not
// the edition. Seek older unread items before paging through ordinary history.
async function edition(history: Page, extra: Page) {
  const before = history.rows.at(-1)?.run_id;
  if (extra.more)
    return { history, extra: append(extra, await api.workReturns(extra.rows.at(-1)?.run_id, ...legacyCutoff(), true)) };
  const page = await api.workReturns(before, ...legacyCutoff());
  const older = !before && page.more ? await api.workReturns(page.rows.at(-1)?.run_id, ...legacyCutoff(), true) : extra;
  return { history: append(history, page), extra: older };
}
function combine(history: Page, extra: Page) {
  // The two cursors can cover the same replies. Keep the original unread flag.
  const rows = new Map(history.rows.map((r) => [r.run_id, r]));
  for (const row of extra.rows) rows.set(row.run_id, row);
  return [...rows.values()];
}
export function useEdition(resume?: Awaited<ReturnType<typeof edition>>) {
  const [pages, setPages] = useState(resume ?? { history: empty, extra: empty });
  const [busy, setBusy] = useState(!resume);
  const [error, setError] = useState("");
  const load = useCallback(async (history: Page, extra: Page, success?: () => void) => {
    setBusy(true);
    setError("");
    try {
      setPages(await edition(history, extra));
      success?.();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!resume) void load(empty, empty);
  }, [load, resume]);
  const { history, extra } = pages;
  return {
    pages,
    rows: useMemo(() => combine(history, extra), [history, extra]),
    busy,
    error,
    more: history.more,
    unread: extra.more,
    next: () => void load(history, extra),
    refresh: (done: () => void) => void load(empty, empty, done),
  };
}

// A preview may be visible while a rich reply is still loading. Neither the
// preview nor prefetching the next screen constitutes reading the reply.
export function useReading(id: number, unread: boolean, seen: (id: number) => void) {
  const place = useRef<HTMLDivElement>(null);
  const [row, setRow] = useState<api.WorkResult>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        setError("");
        api.workReturn(id).then(
          (value) => {
            if (active) setRow(value);
          },
          (e) => {
            if (active) setError(String(e));
          },
        );
      },
      { root: place.current!.closest(".feed-scroll"), rootMargin: "420px 0px" },
    );
    observer.observe(place.current!);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [id, attempt]);
  useEffect(() => {
    if (!row?.notification || !unread) return;
    return watchReading(place.current!, () => {
      void markRead(id)
        .then(() => seen(id))
        .catch(() => {});
    });
  }, [id, row, unread, seen]);
  return { place, row, error, retry: () => retry((n) => n + 1) };
}
function watchReading(target: HTMLElement, read: () => void) {
  let timer = 0;
  let visible = false;
  function schedule() {
    clearTimeout(timer);
    if (visible && document.visibilityState === "visible")
      timer = window.setTimeout(() => {
        if (document.hasFocus() && !document.querySelector(":popover-open,dialog[open]")) read();
      }, 900);
  }
  const observer = new IntersectionObserver(
    ([entry]) => {
      visible = entry!.intersectionRatio >= 0.75;
      schedule();
    },
    { threshold: 0.75 },
  );
  observer.observe(target);
  addEventListener("focus", schedule);
  document.addEventListener("visibilitychange", schedule);
  document.addEventListener("toggle", schedule, true);
  return () => {
    observer.disconnect();
    clearTimeout(timer);
    removeEventListener("focus", schedule);
    document.removeEventListener("visibilitychange", schedule);
    document.removeEventListener("toggle", schedule, true);
  };
}
