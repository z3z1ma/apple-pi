import { useCallback, useContext, type RefObject, createContext, useState, useEffect, useMemo } from "react";
import { inFront, watchVisibility } from "./reading-visibility.ts";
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
// A cross-tab notification is best effort, not part of saving the receipt.
function receiptChannel(name: string) {
  try {
    return new BroadcastChannel(name);
  } catch {
    return undefined;
  }
}
function announce() {
  dispatchEvent(new Event(changed));
  const channel = receiptChannel(personalKey(changed));
  try {
    channel?.postMessage(null);
  } catch {
    // Other tabs will recheck on focus.
  } finally {
    channel?.close();
  }
}
const completionSignal = (state: api.HostState) =>
  state.trajectories.map((t) => t.last_completion?.runId ?? "").join(",");
type Summary = Awaited<ReturnType<typeof api.catchUpSummary>>;
const counts = z.object({ count: z.int().nonnegative(), latest: z.int().positive().nullable() });
// Keep the list and its pagination stable while rechecking. Only current
// results may supply the badge or confirm that there are no unread replies.
type Snapshot = (Summary & { error?: never }) | { count?: never; latest?: never; error: string };
type Status = (Snapshot | { count?: never; latest?: never; error?: never }) & {
  retry: () => void;
  snapshot: Snapshot | undefined;
};
export const CatchUpSummary = createContext<Status | undefined>(undefined);
function useReceiptEvents() {
  const [revision, refresh] = useState(0);
  const update = useCallback(() => refresh((n) => n + 1), []);
  const name = personalKey(changed);
  useEffect(() => {
    const channel = receiptChannel(name);
    if (channel) channel.onmessage = update;
    addEventListener(changed, update);
    addEventListener("focus", update);
    return () => {
      channel?.close();
      removeEventListener(changed, update);
      removeEventListener("focus", update);
    };
  }, [name, update]);
  return { revision, retry: update };
}
export function useCatchUpSummary(state: api.HostState | undefined) {
  const [at, id] = legacyCutoff();
  const { revision, retry } = useReceiptEvents();
  const signal = useMemo(() => state && completionSignal(state), [state]);
  const key = useMemo(() => ({ signal, at, id, revision }), [signal, at, id, revision]);
  const [result, setResult] = useState<{ key: typeof key; snapshot: Snapshot }>();
  useEffect(() => {
    if (key.signal === undefined) return;
    const request = new AbortController();
    api
      .catchUpSummary(key.at, key.id, request.signal)
      .then((data) => {
        if (request.signal.aborted) return;
        const value = counts.parse(data);
        setResult((old) => {
          const prior = old?.snapshot;
          const same = prior?.count === value.count && prior.latest === value.latest;
          return { key, snapshot: same ? prior : value };
        });
      })
      .catch((e) => {
        // Even successive failures can follow successful receipts. Refresh the list independently.
        if (!request.signal.aborted) setResult({ key, snapshot: { error: String(e) } });
      });
    return () => request.abort();
  }, [key]);
  return useMemo(() => {
    if (key.signal === undefined) return undefined;
    const base = { retry, snapshot: result?.snapshot };
    if (result?.key !== key) return base;
    return { ...base, ...result.snapshot };
  }, [key, result, retry]);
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
  const summary = useContext(CatchUpSummary)?.snapshot;
  const trajectory = info?.id;
  useEffect(() => {
    const root = log.current;
    if (!root || !trajectory || !summary?.count) return;
    const owner = trajectory;
    // A long reply can fill the log without crossing even the 10% threshold.
    // Use intersection only to narrow the rows we measure while scrolling.
    const intersecting = new Set<Element>();
    const readable = (row: Element) => {
      const rect = row.getBoundingClientRect();
      const clip = root.getBoundingClientRect();
      const height = Math.min(rect.bottom, clip.bottom, innerHeight) - Math.max(rect.top, clip.top, 0);
      return height >= Math.min(24, rect.height) && inFront(row, root);
    };
    let exposed: Element[] = [];
    let timer = 0;
    const schedule = () => {
      const next = Array.from(intersecting).filter(readable);
      if (next.length === exposed.length && next.every((row, i) => row === exposed[i])) return;
      clearTimeout(timer);
      exposed = next;
      if (exposed.length)
        timer = window.setTimeout(() => {
          exposed = exposed.filter(readable);
          const entries = exposed.slice(-32).map((row) => (row as HTMLElement).dataset.entry!);
          if (!entries.length) return;
          void api
            .readReturns({ trajectory: owner, entries })
            .then((r) => {
              if (r.changed) announce();
            })
            .catch(() => {});
        }, 700);
    };
    const observer = new IntersectionObserver(
      (changes) => {
        for (const { target, isIntersecting } of changes) {
          if (isIntersecting) intersecting.add(target);
          else intersecting.delete(target);
        }
        schedule();
      },
      { root, threshold: [0, 0.1, 0.5, 1] },
    );
    root
      .querySelectorAll(".item:not(.ancestral) > article[data-entry]:has(.prose)")
      .forEach((el) => observer.observe(el));
    root.addEventListener("scroll", schedule);
    const stop = watchVisibility(schedule);
    return () => {
      clearTimeout(timer);
      root.removeEventListener("scroll", schedule);
      observer.disconnect();
      stop();
    };
  }, [log, trajectory, summary, items, highlight, folds]);
}
