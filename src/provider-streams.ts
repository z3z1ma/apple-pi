import { createHistogram } from "node:perf_hooks";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { HostEvent } from "./browser-contract.ts";

export type FailureListener = (kind: "disconnect" | "error", gapMs: number | null) => void;
type Update = Extract<AgentSessionEvent, { type: "message_update" | "tool_execution_update" }>;
const PREVIEW_MS = 33;

// Pi awaits its session listeners while consuming a response. Keep the current snapshot for reconnects,
// but move preview fanout (including serialization) off that path. One fixed window per trajectory:
// a continuous stream produces previews, a burst never builds a backlog, and an entry supersedes a preview.
export function createProviderStreams(emit: (event: HostEvent) => void) {
  const updateMicros = createHistogram({ figures: 2, highest: 86_400_000_000 });
  const failures = new Set<FailureListener>();
  const latest = new Map<string, Update>();
  const queued = new Map<string, NodeJS.Timeout>();
  const active = new Map<string, number>();
  const stats = {
    started: 0,
    updates: 0,
    deltaBytes: 0,
    toolUpdates: 0,
    previews: 0,
    coalesced: 0,
    superseded: 0,
    previewErrors: 0,
    maxGapMs: 0,
    maxUpdateMs: 0,
    maxQueueMs: 0,
    maxPreviewMs: 0,
    stop: 0,
    toolUse: 0,
    length: 0,
    deferred: 0,
    pending: 0,
    aborted: 0,
    error: 0,
    disconnected: 0,
    incomplete: 0,
  };

  // These are gaps at the SDK listener, not raw network timings. A slow event loop can also cause a gap.
  function observe(name: string, now: number) {
    const previous = active.get(name);
    if (previous !== undefined) stats.maxGapMs = Math.max(stats.maxGapMs, now - previous);
    active.set(name, now);
  }

  function failed(error: string | undefined, gapMs: number | null) {
    const disconnected = /stream disconnected before completion|stream closed before response\.completed/i.test(
      error ?? "",
    );
    if (disconnected) stats.disconnected++;
    // Diagnostics must not affect consumption or receive any provider or workspace content.
    for (const listener of failures) {
      try {
        listener(disconnected ? "disconnect" : "error", gapMs);
      } catch {
        // A failed diagnostic must not mask the provider failure.
      }
    }
  }

  function preview(trajectory: string, queuedAt: number) {
    queued.delete(trajectory);
    const event = latest.get(trajectory)!;
    const start = performance.now();
    stats.maxQueueMs = Math.max(stats.maxQueueMs, start - queuedAt);
    stats.previews++;
    try {
      emit({ type: "partial", trajectory, event });
    } catch {
      // An optional subscriber must not crash the host from a timer. The durable entry follows independently.
      stats.previewErrors++;
    }
    stats.maxPreviewMs = Math.max(stats.maxPreviewMs, performance.now() - start);
  }

  function clear(name: string) {
    latest.delete(name);
    const timer = queued.get(name);
    if (timer) {
      clearTimeout(timer);
      queued.delete(name);
      stats.superseded++;
    }
  }

  function finish(name: string) {
    if (active.delete(name)) stats.incomplete++;
    clear(name);
  }

  return {
    onFailure: (listener: FailureListener) => {
      failures.add(listener);
      return () => failures.delete(listener);
    },
    update(name: string, event: Update, start: number) {
      if (event.type === "message_update") {
        observe(name, start);
        stats.updates++;
        const part = event.assistantMessageEvent;
        if ("delta" in part) stats.deltaBytes += Buffer.byteLength(part.delta);
      } else stats.toolUpdates++;
      latest.set(name, event);
      if (queued.has(name)) stats.coalesced++;
      else queued.set(name, setTimeout(preview, PREVIEW_MS, name, performance.now()).unref());
      const elapsed = performance.now() - start;
      stats.maxUpdateMs = Math.max(stats.maxUpdateMs, elapsed);
      updateMicros.record(Math.max(1, Math.round(elapsed * 1000)));
    },
    boundary(name: string, event: AgentSessionEvent) {
      if (event.type !== "message_start" && event.type !== "message_end") return;
      if (event.message.role !== "assistant") return;
      if (event.type === "message_start") {
        stats.started++;
        active.set(name, performance.now());
      } else {
        const now = performance.now();
        const last = active.get(name);
        observe(name, now);
        active.delete(name);
        const { stopReason, errorMessage } = event.message;
        stats[stopReason]++;
        if (stopReason === "error") failed(errorMessage, last === undefined ? null : now - last);
      }
    },
    clear,
    finish,
    has: (name: string) => latest.has(name),
    partials: () => [...latest].map(([trajectory, event]): HostEvent => ({ type: "partial", trajectory, event })),
    snapshot: () => ({
      ...stats,
      active: active.size,
      pendingPreviews: queued.size,
      p99UpdateMs: updateMicros.count ? updateMicros.percentile(99) / 1000 : 0,
    }),
  };
}
