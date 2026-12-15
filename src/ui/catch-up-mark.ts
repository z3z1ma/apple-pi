import { createContext, useState, useSyncExternalStore, useEffect } from "react";
import * as api from "./api.ts";
import { z } from "zod";
import { personalKey } from "./identity.ts";
import { decodePreference, savePreference } from "./preferences.ts";
import { offerUndo } from "./presentation-undo.tsx";
type Row = Pick<api.WorkPage["rows"][number], "ended_at" | "run_id">;
const key = "apple-pi-catch-up";
const position = z.tuple([z.int().nonnegative().max(8640000000000000), z.int().nonnegative()]);
export type Position = z.infer<typeof position>;
const snapshot = () => localStorage.getItem(personalKey(key));
const current = () => decodePreference<Position>(snapshot(), position, [0, 0]);
export const after = (row: Row, [at, id]: Position) =>
  Date.parse(row.ended_at) > at || (Date.parse(row.ended_at) === at && row.run_id > id);
function listen(update: () => void) {
  const scoped = personalKey(key);
  addEventListener(scoped, update);
  addEventListener("storage", update);
  return () => {
    removeEventListener(scoped, update);
    removeEventListener("storage", update);
  };
}
function write(value: Position) {
  savePreference(key, value);
  dispatchEvent(new Event(personalKey(key)));
}
export function bookmark(row: Row) {
  const previous = current();
  if (!after(row, previous)) return;
  const next: Position = [Date.parse(row.ended_at), row.run_id];
  write(next);
  offerUndo("Reading mark saved", () => {
    if (current().join() === next.join()) write(previous);
  });
}

export function useReadingMark() {
  return decodePreference<Position>(useSyncExternalStore(listen, snapshot), position, [0, 0]);
}
const completionSignal = (state: api.HostState) =>
  state.trajectories.map((t) => t.last_completion?.runId ?? "").join(",");
type Summary = Awaited<ReturnType<typeof api.catchUpSummary>>;
export const CatchUpSummary = createContext<Summary | undefined>(undefined);
export function useCatchUpSummary(state: api.HostState | undefined) {
  const [at, id] = useReadingMark();
  const [summary, setSummary] = useState<Summary>();
  const signal = state && completionSignal(state);
  useEffect(() => {
    if (signal === undefined) return;
    const request = new AbortController();
    api
      .catchUpSummary(at, id, request.signal)
      .then((value) => {
        if (!request.signal.aborted) setSummary(value);
      })
      .catch(() => {
        if (!request.signal.aborted) setSummary(undefined);
      });
    return () => request.abort();
  }, [signal, at, id]);
  return summary;
}
