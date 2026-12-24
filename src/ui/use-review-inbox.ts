import { useCallback, useEffect, useState } from "react";
import type { SupervisorInbox, SupervisorReview } from "../browser-contract.ts";
import { dismissReview, reviewDetail, reviewInbox, type HostState } from "./api.ts";
import { canReadUnderstanding } from "./identity.ts";

// Append only to the page we asked for. A new head can overlap an older
// page; preserve its tail only if there isn't a gap in the archive.
function merge(old: SupervisorInbox, page: SupervisorInbox, before?: string): SupervisorInbox {
  if (before) {
    if (old.cursor !== before) return old;
    const { cursor: _, ...rest } = old;
    return { ...rest, ...page, activity: old.activity, reviews: [...old.reviews, ...page.reviews] };
  }
  if (!page.hasMore) return page;
  const overlap = old.reviews.findIndex((r) => r.id === page.cursor);
  if (overlap < 0) return page;
  const { cursor: _, ...rest } = page;
  return {
    ...rest,
    reviews: [...page.reviews, ...old.reviews.slice(overlap + 1)],
    hasMore: old.hasMore,
    ...(old.cursor && { cursor: old.cursor }),
  };
}
type Result = { key: string; data: SupervisorInbox };
export function useReviewInbox(state: HostState) {
  const [query, search] = useState("");
  const [scope, filter] = useState("all");
  const [result, set] = useState<Result>();
  const [error, fail] = useState<string>();
  const [attempt, retry] = useState(0);
  const [older, request] = useState<{ key: string; cursor: string }>();
  const refresh = useCallback(() => retry((n) => n + 1), []);
  const dismiss = useCallback(
    async (id: string) => {
      try {
        await dismissReview(id);
      } finally {
        refresh();
      }
    },
    [refresh],
  );
  // Explicit refresh (including a stale or successful dismissal) invalidates
  // older pages too: the changed row may be well beyond the first 100.
  const key = JSON.stringify([scope, query, attempt]);
  const enabled = canReadUnderstanding();
  const load = useCallback(
    (before?: string) => {
      const controller = new AbortController();
      const { signal } = controller;
      fail(undefined);
      reviewInbox(signal, query, scope, before).then(
        (page) => {
          if (signal.aborted) return;
          set((old) =>
            old?.key === key ? { key, data: merge(old.data, page, before) } : before ? old : { key, data: page },
          );
        },
        (cause) => {
          if (!signal.aborted) fail(String(cause));
        },
      );
      return () => controller.abort();
    },
    [query, scope, key],
  );
  // Text searches may scan the archive. Do not repeat one for every tool call.
  const revision = query.trim() ? state.supervisorRevision?.split(",", 1)[0] : state.supervisorRevision;
  useEffect(() => {
    if (!enabled) return;
    if (!query.trim()) return load();
    let abort: (() => void) | undefined;
    const timer = setTimeout(() => {
      abort = load();
    }, 180);
    return () => {
      clearTimeout(timer);
      abort?.();
    };
  }, [load, query, revision, enabled]);
  useEffect(() => {
    return enabled && older?.key === key ? load(older.cursor) : undefined;
  }, [enabled, older, key, load]);
  useEffect(() => request(undefined), [key]);
  const data = result?.data;
  function more() {
    if (data?.cursor) request({ key, cursor: data.cursor });
  }
  return {
    data,
    error,
    refresh,
    dismiss,
    attempt,
    controls: { query, scope, filter, search, more, pending: key !== result?.key },
  };
}

// Once every recipient has a delivery, a settled review no longer needs
// live updates. Explicit refresh still works regardless of review state.
function detailRevision(review: SupervisorReview | null | undefined, revision: string | undefined) {
  if (!review || review.status === "running") return revision;
  if (review.status === "queued" || review.steering.some((m) => m.recipients.some((a) => !a.entry)))
    return revision?.split(",", 1)[0];
  return undefined;
}
export function useReviewDetail(state: HostState, id: string | undefined, attempt: number) {
  const [result, set] = useState<{
    id: string;
    review: SupervisorReview | null;
    attempt: number;
    revision: string | undefined;
  }>();
  const [error, fail] = useState<string>();
  const review = result?.id === id ? result?.review : undefined;
  const revision = detailRevision(review, state.supervisorRevision);
  const fresh = result?.id === id && result?.attempt === attempt && result.revision === revision;
  useEffect(() => {
    fail(undefined);
    if (!id || fresh) return;
    const controller = new AbortController();
    const { signal } = controller;
    reviewDetail(signal, id).then(
      (value) => {
        if (!signal.aborted) set({ id, review: value, attempt, revision: detailRevision(value, revision) });
      },
      (cause) => {
        if (!signal.aborted) fail(String(cause));
      },
    );
    return () => controller.abort();
  }, [id, revision, attempt, fresh]);
  return { review, error };
}
