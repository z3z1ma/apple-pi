import type { FailureListener } from "./provider-streams.ts";
import type { ServerResponse } from "node:http";
import {
  createHistogram,
  monitorEventLoopDelay,
  performance,
  PerformanceObserver,
  type Histogram,
} from "node:perf_hooks";

interface MetricSources {
  onStreamFailure(listener: FailureListener): () => void;
  reportMetrics(): QueueMetrics & { runTotalMs: number };
  writerMetrics(): QueueMetrics & { commitTotalMs: number };
  streamMetrics(): Record<string, number>;
}

interface QueueMetrics extends Record<string, number> {
  running: number;
  queued: number;
  completed: number;
  failed: number;
  waitTotalMs: number;
}

// Only fixed labels enter the histograms. In particular, never keep URLs, agent names, tool names or headers.
// A stream's lifetime isn't response latency. The shared event stream has its own flow-control counters below.
const categories = [
  [
    "stream",
    /^(?:\/api\/network\/owner\/[^/]+)?\/api\/(?:events|devices\/alerts|watch|views\/data|(?:terminals|browsers)\/[^/]+\/stream|local-browser\/(?:desktop|[^/]+\/commands)|network\/owners)$/,
  ],
  ["state", /^\/api\/state$/],
  ["transcript", /^\/api\/trajectories\/[^/]+\/(?:entries|entry-mentions|decision-anchors|replies)$/],
  ["inspection", /^\/api\/(?:trajectories|inferences|timeline|usage|score|returns|mentions)(?:\/|$)/],
  ["tools", /^\/api\/(?:tools|controls|operations)(?:\/|$)/],
  ["files", /^\/api\/(?:workspace|codebase|attachments|file|path)(?:\/|$)/],
  ["network", /^\/api\/network(?:\/|$)/],
  ["other", /^\/api\//],
] as const;

const cadenceMs = 20;
const duration = () => createHistogram({ figures: 2, highest: 86_400_000_000 }); // microseconds
const micros = (ms: number) => Math.max(1, Math.round(ms * 1000));
const rounded = (n: number) => Math.round(n * 1000) / 1000;

function timing(histogram: Histogram, scale = 1000, baseline = 0) {
  const ms = (value: number) => rounded(Math.max(0, value / scale - baseline));
  return {
    count: histogram.count,
    p95Ms: ms(Math.min(histogram.max, histogram.percentile(95))),
    p99Ms: ms(Math.min(histogram.max, histogram.percentile(99))),
    maxMs: ms(histogram.max),
  };
}

function httpTimings() {
  const buckets = new Map<string, { latency: ReturnType<typeof duration>; errors: number; aborted: number }>();
  function observe(response: ServerResponse, path: string) {
    const category = categories.find(([, pattern]) => pattern.test(path))?.[0] ?? "static";
    if (category === "stream") return;
    const start = performance.now();
    response.once("close", () => {
      const bucket = buckets.getOrInsertComputed(category, () => ({ latency: duration(), errors: 0, aborted: 0 }));
      if (!response.writableFinished) {
        bucket.aborted++;
        return;
      }
      if (response.statusCode >= 400) bucket.errors++;
      bucket.latency.record(micros(performance.now() - start));
    });
  }
  return {
    observe,
    read: () =>
      Array.from(buckets, ([category, { latency, errors, aborted }]) => ({
        category,
        ...timing(latency),
        errors,
        aborted,
      })),
    reset: () => buckets.clear(),
  };
}

function eventPressure() {
  const counts = { active: 0, stalls: 0, stalled: 0, maxStallMs: 0, deferred: 0, writes: 0 };
  function connect(response: ServerResponse) {
    counts.active++;
    let since: number | undefined;
    function resume() {
      if (since === undefined) return;
      counts.stalled--;
      counts.maxStallMs = Math.max(counts.maxStallMs, rounded(performance.now() - since));
      since = undefined;
    }
    response.once("close", () => {
      counts.active--;
      resume();
    });
    return {
      write: () => counts.writes++,
      defer: () => counts.deferred++,
      stall() {
        counts.stalls++;
        counts.stalled++;
        since = performance.now();
      },
      resume,
    };
  }
  return { connect, read: () => ({ ...counts }) };
}

function queueDelta(start: QueueMetrics, end: QueueMetrics) {
  return {
    completed: end.completed - start.completed,
    failed: end.failed - start.failed,
    waitMs: rounded(end.waitTotalMs - start.waitTotalMs),
  };
}

// Keep the interval containing the failure (including delayed GC and lag samples), plus the preceding
// interval. No polling of individual streams, timers per failure, storage queries or identifiers.
function streamIncidents(host: MetricSources, gcSupported: boolean) {
  const resolution = 50;
  const lag = monitorEventLoopDelay({ resolution });
  lag.enable();
  const baseline = () => ({ start: performance.now(), reports: host.reportMetrics(), writer: host.writerMetrics() });
  let base = baseline();
  let gcMs = 0;
  function sample(end = baseline()) {
    return {
      elapsedMs: rounded(end.start - base.start),
      loopMaxMs: lag.count ? rounded(Math.max(0, lag.max / 1e6 - (process.versions.bun ? 0 : resolution))) : null,
      gcMs: gcSupported ? rounded(gcMs) : null,
      reports: {
        ...queueDelta(base.reports, end.reports),
        runMs: rounded(end.reports.runTotalMs - base.reports.runTotalMs),
      },
      writer: {
        ...queueDelta(base.writer, end.writer),
        commitMs: rounded(end.writer.commitTotalMs - base.writer.commitTotalMs),
      },
    };
  }
  type Sample = ReturnType<typeof sample>;
  let previous: Sample | null = null;
  let current: { final?: Sample } = {};
  const timer = setInterval(() => {
    const end = baseline();
    previous = sample(end);
    current.final = previous;
    current = {};
    base = end;
    lag.reset();
    gcMs = 0;
  }, 5000).unref();
  function incident(kind: Parameters<FailureListener>[0], gapMs: number | null) {
    const reports = host.reportMetrics();
    const writer = host.writerMetrics();
    return {
      at: Date.now(),
      kind,
      gapMs: gapMs === null ? null : rounded(gapMs),
      offsetMs: rounded(performance.now() - base.start),
      reports: { running: reports.running, queued: reports.queued },
      writer: { running: writer.running, queued: writer.queued },
      previous,
      current,
    };
  }
  const ring: ReturnType<typeof incident>[] = [];
  let next = 0;
  const unsubscribe = host.onStreamFailure((kind, gap) => {
    ring[next] = incident(kind, gap);
    next = (next + 1) % 16;
  });
  return {
    gc: (ms: number) => {
      gcMs += ms;
    },
    read() {
      let pending: Sample | undefined;
      return ring.map((_, index) => {
        const { current: interval, ...entry } = ring[(next + ring.length - index - 1) % ring.length]!;
        return { ...entry, complete: !!interval.final, during: interval.final ?? (pending ??= sample()) };
      });
    },
    close() {
      unsubscribe();
      clearInterval(timer);
      lag.disable();
    },
  };
}

// One monitor per listening server. Fixed windows, independent of who reads them. Keep the last completed
// one so that opening the inspector just after a reset doesn't hide a recent stall.
export function hostPerformance(host: MetricSources) {
  const loop = monitorEventLoopDelay({ resolution: cadenceMs });
  const http = httpTimings();
  const events = eventPressure();
  const gcSupported = PerformanceObserver.supportedEntryTypes.includes("gc");
  const incidents = streamIncidents(host, gcSupported);
  const gc = duration();
  let gcMs = 0;
  const observer = new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries()) {
      incidents.gc(entry.duration);
      gc.record(micros(entry.duration));
      gcMs += entry.duration;
    }
  });
  let baseline = performance.eventLoopUtilization();
  let start = performance.now();
  function read() {
    const activity = performance.eventLoopUtilization(baseline);
    // Bun 1.4 reports excess delay directly and supplies zeroed activity counters.
    return {
      elapsedMs: rounded(performance.now() - start),
      utilization: activity.active + activity.idle > 0 ? rounded(activity.utilization) : null,
      loop: timing(loop, 1_000_000, process.versions.bun ? 0 : cadenceMs),
      gc: { ...timing(gc), supported: gcSupported, totalMs: rounded(gcMs) },
      http: http.read(),
    };
  }
  let previous: ReturnType<typeof read> | null = null;
  const timer = setInterval(() => {
    previous = read();
    baseline = performance.eventLoopUtilization();
    start = performance.now();
    loop.reset();
    gc.reset();
    gcMs = 0;
    http.reset();
  }, 60_000).unref();
  if (gcSupported) observer.observe({ entryTypes: ["gc"] });
  loop.enable();
  return {
    request: http.observe,
    connect: events.connect,
    snapshot() {
      const { rss, heapUsed, external } = process.memoryUsage();
      return {
        asOf: Date.now(),
        cadenceMs,
        current: read(),
        previous,
        memory: { rssBytes: rss, heapUsedBytes: heapUsed, externalBytes: external },
        events: events.read(),
        incidents: incidents.read(),
        streams: host.streamMetrics(),
        reports: host.reportMetrics(),
        writer: host.writerMetrics(),
      };
    },
    close: () => {
      clearInterval(timer);
      loop.disable();
      observer.disconnect();
      incidents.close();
    },
  };
}
