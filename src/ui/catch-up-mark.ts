import { useContext, type RefObject, createContext, useState, useEffect, useMemo } from "react";
import * as api from "./api.ts";
import { z } from "zod";
import { personalKey } from "./identity.ts";
import { decodePreference } from "./preferences.ts";

// Older clients kept a local cutoff. Honor it without writing any new device-local receipts.
const position = z.tuple([z.int().nonnegative().max(8640000000000000), z.int().nonnegative()]);
export const legacyCutoff = () =>
  decodePreference<z.infer<typeof position>>(localStorage.getItem(personalKey("apple-pi-catch-up")), position, [0, 0]);
const changed = "return-receipts";
export async function markRead(id: number, all = false) {
  await api.readReturns({ runId: id, all });
  announce();
}
function announce() {
  dispatchEvent(new Event(changed));
  const channel = new BroadcastChannel(personalKey(changed));
  channel.postMessage(null);
  channel.close();
}
const completionSignal = (state: api.HostState) =>
  state.trajectories.map((t) => t.last_completion?.runId ?? "").join(",");
type Summary = Awaited<ReturnType<typeof api.catchUpSummary>>;
export const CatchUpSummary = createContext<Summary | undefined>(undefined);
export function useCatchUpSummary(state: api.HostState | undefined) {
  const [at, id] = legacyCutoff();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh((n) => n + 1);
    const channel = new BroadcastChannel(personalKey(changed));
    channel.onmessage = update;
    addEventListener(changed, update);
    addEventListener("focus", update);
    return () => {
      channel.close();
      removeEventListener(changed, update);
      removeEventListener("focus", update);
    };
  }, []);
  const [summary, setSummary] = useState<Summary>();
  const signal = useMemo(() => state && completionSignal(state), [state]);
  useEffect(() => {
    if (signal === undefined) return;
    const request = new AbortController();
    api
      .catchUpSummary(at, id, request.signal)
      .then((value) => {
        if (!request.signal.aborted)
          setSummary((old) => (old?.count === value.count && old.latest === value.latest ? old : value));
      })
      .catch(() => {
        if (!request.signal.aborted) setSummary(undefined);
      });
    return () => request.abort();
  }, [signal, at, id, revision]);
  return summary;
}

// The conversation's scroll cursor counts tool activity too. A bell receipt
// requires the actual reply to stay on screen in a foreground conversation.
export function useVisibleReplies(
  log: RefObject<HTMLDivElement | null>,
  info: api.TrajectoryInfo | undefined,
  items: readonly unknown[],
  highlight: string | null,
  folds: Record<string, boolean>,
) {
  const summary = useContext(CatchUpSummary);
  const trajectory = info?.id;
  useEffect(() => {
    const root = log.current;
    if (!root || !trajectory || !summary?.count) return;
    const owner = trajectory;
    const visible = new Set<string>();
    let timer = 0;
    function schedule() {
      clearTimeout(timer);
      if (visible.size && document.visibilityState === "visible")
        timer = window.setTimeout(() => {
          if (!document.hasFocus() || document.querySelector(":popover-open,dialog[open]")) return;
          const entries = Array.from(visible).slice(-32);
          void api
            .readReturns({ trajectory: owner, entries })
            .then((r) => {
              if (r.changed) announce();
            })
            .catch(() => {});
        }, 700);
    }
    const observer = new IntersectionObserver(
      (changes) => {
        for (const change of changes) {
          const id = (change.target as HTMLElement).dataset.entry!;
          if (change.isIntersecting && change.intersectionRect.height >= Math.min(24, change.boundingClientRect.height))
            visible.add(id);
          else visible.delete(id);
        }
        schedule();
      },
      { root, threshold: [0, 0.1, 0.5, 1] },
    );
    root
      .querySelectorAll(".item:not(.ancestral) > article[data-entry]:has(.prose)")
      .forEach((el) => observer.observe(el));
    addEventListener("focus", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      removeEventListener("focus", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [log, trajectory, summary, items, highlight, folds]);
}
