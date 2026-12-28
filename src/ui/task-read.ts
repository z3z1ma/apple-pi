import { useEffect, useRef, useState } from "react";
import type { HostState } from "./api.ts";

// A busy host changes many times per second. Coalesce invalidations without
// delaying the first read, starving refresh, or racing two responses.
export function useTaskRead<T>(version: HostState | undefined, read: () => Promise<T>, key: string, interval = 3000) {
  const [data, setData] = useState<T>();
  const [failed, setFailed] = useState(false);
  const refresh = useRef<(immediate?: boolean) => void>(() => {});
  useEffect(() => {
    let active = true,
      dirty = false,
      pending = false,
      after = 0;
    let timer: number | undefined;
    async function run() {
      timer = undefined;
      pending = true;
      dirty = false;
      after = Date.now() + interval;
      try {
        const result = await read();
        if (active) {
          setData(result);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        pending = false;
        if (active && dirty) schedule();
      }
    }
    function schedule() {
      if (!active) return;
      dirty = true;
      if (pending || timer !== undefined) return;
      timer = window.setTimeout(run, Math.max(0, after - Date.now()));
    }
    refresh.current = (immediate = false) => {
      if (immediate) {
        after = 0;
        clearTimeout(timer);
        timer = undefined;
      }
      schedule();
    };
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [key, interval]);
  useEffect(() => refresh.current(), [key, interval, version]);
  return { data, failed, retry: () => refresh.current(true) };
}
