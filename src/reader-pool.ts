import type { ChildProcess, Serializable } from "node:child_process";
import { availableParallelism } from "node:os";
import { performance } from "node:perf_hooks";

type Lane = "sql" | "interactive" | "history";
type Answer = { value: unknown } | { error: string };
type Job = {
  lane: Lane;
  input: Serializable;
  queued: number;
  signal: AbortSignal | undefined;
  started?: number;
  child?: ChildProcess;
  timer?: NodeJS.Timeout;
  settle: (result: Answer) => void;
};

// Sample on demand, not with a permanent host timer. Back off quickly, require headroom
// to recover. ELU measures contention on the host (including IPC), not the children.
function pressureMonitor() {
  let previous: ReturnType<typeof performance.eventLoopUtilization> | undefined;
  let sampled = -Infinity;
  let pressure = false;
  return () => {
    const now = performance.now();
    if (now - sampled < 1000) return pressure;
    const current = performance.eventLoopUtilization?.();
    const busy = current && previous ? performance.eventLoopUtilization(current, previous).utilization : 0;
    const free = (process.availableMemory?.() ?? Infinity) / 2 ** 20;
    pressure = pressure ? busy > 0.55 || free < 1024 : busy > 0.8 || free < 512;
    previous = current;
    sampled = now;
    return pressure;
  };
}

export function createReaderPool(
  start: () => ChildProcess,
  {
    pressure = pressureMonitor(),
    cores = availableParallelism(),
    idleMs = 30_000,
    overflowMs = 30_000,
    maxWorkers = Infinity,
    queueMs = Infinity,
    runMs = Infinity,
  } = {},
) {
  const reports = Math.min(4, Math.max(2, Math.ceil(cores / 2)));
  const sql = Math.min(6, Math.max(3, Math.ceil(cores / 2)));
  const limit = Math.min(maxWorkers, sql + reports);
  const workers = new Set<ChildProcess>();
  const idle = new Map<ChildProcess, NodeJS.Timeout>();
  const active = new Map<ChildProcess, Job>();
  const queues = { sql: new Set<Job>(), interactive: new Set<Job>(), history: new Set<Job>() };
  const running = { sql: 0, interactive: 0, history: 0 };
  const totals = {
    completed: 0,
    failed: 0,
    cancelled: 0,
    rejected: 0,
    timedOut: 0,
    waitTotalMs: 0,
    runTotalMs: 0,
    waitMaxMs: 0,
    runMaxMs: 0,
  };
  let closed = false;
  let priority = 0;
  let overflow: Job | undefined;
  let constrained = pressure();
  const reportLimit = () => (constrained ? 2 : reports);
  const sqlLimit = () => (constrained ? 3 : sql);
  function metrics() {
    return {
      ...totals,
      workers: workers.size,
      idle: idle.size,
      running: active.size,
      queued: queues.sql.size + queues.interactive.size + queues.history.size,
      limit,
      constrained: Number(constrained),
      reportLimit: reportLimit(),
      sqlLimit: sqlLimit(),
      sqlRunning: running.sql,
      sqlQueued: queues.sql.size,
      historyRunning: running.history,
      historyQueued: queues.history.size,
    };
  }

  // Independent SQL/report budgets share warm processes. Bulk history gets at most half
  // the report slots and, when eligible, at least one turn in four under interactive load.
  function next(): Job | undefined {
    if (queues.sql.size && (running.sql < sqlLimit() || !overflow)) return queues.sql.values().next().value;
    if (running.interactive + running.history >= reportLimit()) return;
    const bulk = queues.history.size && running.history < Math.floor(reportLimit() / 2);
    if (bulk && (!queues.interactive.size || priority >= 3)) {
      priority = 0;
      return queues.history.values().next().value;
    }
    if (bulk) priority++;
    return queues.interactive.values().next().value;
  }

  function takeIdle(child: ChildProcess) {
    clearTimeout(idle.get(child));
    idle.delete(child);
  }

  function retire(child: ChildProcess) {
    takeIdle(child);
    child.kill("SIGKILL");
  }

  function finish(job: Job, answer: Answer, reusable = false) {
    const { child, lane } = job;
    if (child) {
      if (active.get(child) !== job) return;
      active.delete(child);
      if (overflow === job) overflow = undefined;
      running[lane]--;
      const run = performance.now() - job.started!;
      totals.runTotalMs += run;
      totals.runMaxMs = Math.max(totals.runMaxMs, run);
      if (reusable) {
        child.channel?.unref?.();
        idle.set(child, setTimeout(() => retire(child), constrained ? Math.min(idleMs, 2000) : idleMs).unref());
      } else retire(child);
    } else if (!queues[lane].delete(job)) return;
    clearTimeout(job.timer);
    job.settle(answer);
    drain();
  }

  function worker() {
    // Prefer the hottest connection so a low trickle after a burst lets excess workers expire.
    const warm = [...idle.keys()].at(-1);
    if (warm) {
      takeIdle(warm);
      return warm;
    }
    const child = start();
    workers.add(child);
    child.unref();
    child.on("message", (answer: Answer) => {
      const job = active.get(child);
      if (job) finish(job, answer, true);
    });
    child.on("error", (error) => {
      const job = active.get(child);
      if (job) finish(job, { error: error.message });
      else retire(child);
    });
    // Count killed workers until close too: rapid abort/retry must not bypass the cap.
    child.once("close", () => {
      workers.delete(child);
      takeIdle(child);
      const job = active.get(child);
      if (job) finish(job, { error: "The reader stopped." });
      else drain();
    });
    return child;
  }

  function expire(job: Job, ms: number, error: string) {
    job.timer = setTimeout(() => {
      totals.timedOut++;
      finish(job, { error });
    }, ms);
  }

  function dispatch(job: Job) {
    if (job.signal?.aborted) return finish(job, { error: "aborted" });
    const child = worker();
    job.child = child;
    job.started = performance.now();
    totals.waitTotalMs += job.started - job.queued;
    totals.waitMaxMs = Math.max(totals.waitMaxMs, job.started - job.queued);
    queues[job.lane].delete(job);
    active.set(child, job);
    running[job.lane]++;
    child.channel?.ref?.();
    clearTimeout(job.timer);
    if (Number.isFinite(runMs)) expire(job, runMs, `Query check exceeded ${runMs} ms.`);
    // Reserve the last SQL slot even if all normal queries loop forever.
    else if (job.lane === "sql" && !overflow && running.sql >= sqlLimit()) {
      overflow = job;
      expire(job, overflowMs, `SQL readers saturated; short-query slot timed out after ${overflowMs} ms. Retry later.`);
    }
    child.send(job.input, (error) => {
      if (error && active.get(child) === job) finish(job, { error: error.message });
    });
  }

  let draining = false;
  function drain() {
    if (closed || draining) return;
    constrained = pressure();
    draining = true;
    try {
      while (idle.size || workers.size < limit) {
        const job = next();
        if (!job) break;
        try {
          dispatch(job);
        } catch (error) {
          finish(job, { error: (error as Error).message });
        }
      }
    } finally {
      draining = false;
    }
  }

  function request<T>(lane: Lane, input: Serializable, signal?: AbortSignal) {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(new Error("aborted"));
      if (closed) return reject(new Error("The host stopped."));
      if (queues[lane].size >= 256) {
        totals.rejected++;
        return reject(new Error(`Reader ${lane} queue full. Retry later.`));
      }
      const abort = () => finish(job, { error: "aborted" });
      const job: Job = {
        input,
        lane,
        queued: performance.now(),
        signal,
        settle(answer) {
          signal?.removeEventListener("abort", abort);
          if ("error" in answer) {
            if (signal?.aborted) totals.cancelled++;
            else totals.failed++;
            reject(new Error(answer.error));
          } else {
            totals.completed++;
            resolve(answer.value as T);
          }
        },
      };
      signal?.addEventListener("abort", abort, { once: true });
      // A slow query ahead must not consume the next request's execution budget.
      if (Number.isFinite(queueMs)) expire(job, queueMs, `Reader queue wait exceeded ${queueMs} ms.`);
      queues[lane].add(job);
      drain();
    });
  }

  function close() {
    closed = true;
    const stopped = { error: "The host stopped." };
    for (const queue of Object.values(queues)) for (const job of queue) finish(job, stopped);
    for (const job of active.values()) finish(job, stopped);
    for (const child of idle.keys()) retire(child);
  }
  return { request, close, metrics };
}
