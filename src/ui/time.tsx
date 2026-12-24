import { createContext, useContext, useSyncExternalStore } from "react";

// Whether the host answers. Nothing ticks while it does not.
export const Live = createContext(true);

export function useClock<T>(select: (now: number) => T) {
  return useSyncExternalStore(useContext(Live) ? onTick : still, () => select(now));
}
export const useNow = () => useClock((time) => time);

const dayMonth = new Intl.DateTimeFormat([], { day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat([], { day: "numeric", month: "short", year: "numeric" });
const full = new Intl.DateTimeFormat([], { dateStyle: "full", timeStyle: "medium", hour12: false });

// A time as people read it: seconds, minutes or hours ago while recent, the clock today, the date before; the full
// time on hover. It keeps one width per kind, so a ticking value never moves what is beside it.
export function when(iso: string, now: number) {
  const at = new Date(iso);
  const s = Math.max(0, Math.round((now - at.getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return (at.getFullYear() === new Date(now).getFullYear() ? dayMonth : dayMonthYear).format(at);
}

export const fullTime = (iso: string) => full.format(new Date(iso));

// One clock for every time on the page, ticking each second while anything reads it.
let now = Date.now();
const ticks = new Set<() => void>();
let timer = 0;
function onTick(tick: () => void) {
  ticks.add(tick);
  if (!timer) {
    now = Date.now();
    timer = window.setInterval(() => {
      now = Date.now();
      ticks.forEach((t) => t());
    }, 1000);
  }
  return () => {
    ticks.delete(tick);
    if (!ticks.size) timer = (clearInterval(timer), 0);
  };
}
const still = () => () => {};

// Re-renders only when its printed text changes; still while the host does not answer.
export function When({ at }: { at: string }) {
  const text = useClock((time) => when(at, time));
  return (
    <time
      className="when"
      dateTime={at}
      data-kind={/^\d+[smh]$/.test(text) ? "ago" : "date"}
      onPointerEnter={(e) => (e.currentTarget.title ||= fullTime(at))}
    >
      {text}
    </time>
  );
}
