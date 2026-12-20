import { useCallback, useEffect, useState } from "react";
import { supervision, type HostState, type Supervision } from "./api.ts";
import { canReadUnderstanding } from "./identity.ts";

// A bookmark or the latest workspace report can also appear on older pages.
// A live refresh replaces matching rows but keeps the user's reading position.
function merge(previous: Supervision, page: Supervision, append: boolean) {
  const rows = new Map(previous.reviews.map((row) => [row.id, row]));
  for (const row of page.reviews) rows.set(row.id, row);
  const reviews = Array.from(rows.values()).sort(
    (a, b) => b.requested.localeCompare(a.requested) || b.id.localeCompare(a.id, "en", { numeric: true }),
  );
  return { ...(append ? page : previous), reviews };
}

type Result = { scope: string | undefined; data: Supervision };
export function useSupervision(state: HostState, enabled = true, agent?: string, id?: string) {
  const active = enabled && canReadUnderstanding();
  const [result, setResult] = useState<Result>();
  const data = active && result?.scope === agent ? result?.data : undefined;
  const [error, setError] = useState<string>();
  const [nonce, retry] = useState(0);
  const refresh = useCallback(() => retry((n) => n + 1), []);
  const [request, setRequest] = useState<{ scope: string | undefined; cursor: string }>();
  const cursor = data?.cursor;
  const more = useCallback(() => {
    if (cursor) setRequest({ cursor, scope: agent });
  }, [cursor, agent]);
  const load = useCallback(
    (selected?: string, before?: string) => {
      const controller = new AbortController();
      const { signal } = controller;
      setError(undefined);
      supervision(signal, agent, selected, before).then(
        (page) => {
          if (signal.aborted) return;
          setResult((previous) => ({
            scope: agent,
            data: previous && previous.scope === agent ? merge(previous.data, page, !!before) : page,
          }));
        },
        (cause) => {
          if (!signal.aborted) setError(String(cause));
        },
      );
      return () => controller.abort();
    },
    [agent],
  );
  useEffect(() => {
    return active ? load(id) : undefined;
  }, [active, load, id, nonce, state.supervisorRevision]);
  useEffect(() => {
    return active && request && request.scope === agent ? load(undefined, request.cursor) : undefined;
  }, [active, load, request, agent]);
  return { data, error: active ? error : undefined, refresh, more };
}
