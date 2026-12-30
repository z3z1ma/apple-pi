import { stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type {
  AppSettings,
  WorkerAction,
  WorkerEvent,
  WorkerInfo,
  WorkerResult,
  WorkerTarget,
} from "../core/page-api.d.ts";
import { defaultWorkerTimeout, workerTimeoutLabel } from "../core/worker-timeout.ts";
import type { Host } from "../host.ts";
import { refuse } from "../server-http.ts";
import { historyDb } from "./history.ts";
import { effective, nextSlot, preferences } from "./settings.ts";
import { appSource, workerSource } from "./identity.ts";
import { subscribe, nextEvent } from "./worker-events.ts";
import { workerJournal, type Registration } from "./worker-journal.ts";
import { runWorker } from "./worker-runner.ts";

type Source = Awaited<ReturnType<typeof workerSource>>;
type Active = { controller: AbortController; done: Promise<void> };
const reason = (error: unknown) => String(error instanceof Error ? error.message : error).slice(0, 2048);
const filePath = (reg: Registration) => resolve(dirname(dirname(reg.path)), reg.spec.file!);
async function stamp(path: string) {
  try {
    const info = await stat(path, { bigint: true });
    return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return "missing";
    throw error;
  }
}
function deadline(controller: AbortController, limit = defaultWorkerTimeout) {
  return setTimeout(() => controller.abort(`Worker exceeded ${workerTimeoutLabel(limit)}.`), limit);
}
function matches(a: WorkerTarget, b: WorkerTarget) {
  return a.path === b.path && a.appId === b.appId && a.task === b.task && a.revision === b.revision;
}
async function registration(host: Host, target: WorkerTarget, { owner, spec, settings }: Source) {
  const { appId, path, revision, task } = target;
  const reg: Registration = {
    appId,
    path,
    revision,
    ...(task === undefined ? {} : { task }),
    owner,
    spec,
    ...(settings && { settings }),
    paused: false,
  };
  if (spec.file) reg.stamp = await stamp(filePath(reg));

  if (spec.on) {
    reg.subscription = subscribe(host.store, appId, spec.on);
    reg.cursor = host.store.workerEvents.cursor(reg.subscription);
  }
  return reg;
}

function setClock(reg: Registration, { schedule }: AppSettings) {
  delete reg.next;
  delete reg.schedule;
  if (schedule) {
    reg.schedule = schedule;
    const next = nextSlot(schedule, Date.now());
    if (next !== undefined) reg.next = next;
  } else if (reg.spec.every) reg.next = Date.now() + reg.spec.every;
}
function advance(reg: Registration, now: number, pending: boolean, events: Omit<WorkerEvent, "id">[]) {
  const due = reg.next;
  if (!due || due > now) return;
  if (reg.schedule) {
    const next = nextSlot(reg.schedule, now);
    if (next === undefined) delete reg.next;
    else reg.next = next;
    // Wall-clock appointments aren't polling intervals. Don't wake a worker
    // on Saturday to catch up a missed Friday, even after pause or sleep.
    if (now - due >= 60000) return;
  } else if (reg.spec.every) reg.next = due + (1 + Math.floor((now - due) / reg.spec.every)) * reg.spec.every;
  if (!pending) events.push({ type: "schedule", data: { due } });
}
export interface Workers {
  settingsRevision(): number;
  settings(target: WorkerTarget, save?: unknown): Promise<AppSettings>;
  start(): void;
  list(): WorkerInfo[];
  control(target: WorkerTarget, action: WorkerAction, data?: unknown, expectedSettings?: number): Promise<WorkerResult>;
  pause(): Promise<void>;
  close(): Promise<void>;
  reconcile(this: void): void;
  remove(path: string): void;
  removeTask(task: number): void;
}

export function createWorkers(host: Host, changed: () => void): Workers {
  const journal = workerJournal(historyDb(host));
  const installed = new Map<string, Registration>();
  const active = new Map<string, Active>();
  const checking = new Set<Registration>();
  const stamps = new WeakMap<Registration, string>();
  let cache: WorkerInfo[] | undefined;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let epoch = 0;
  let settingsRevision = 0;
  const current = (reg: Registration) => !closed && installed.get(reg.appId) === reg;
  const held = (reg: Registration) => !!host.store.trajectoryById(reg.owner)?.held;
  const runnable = (reg: Registration) => current(reg) && !reg.paused && !held(reg);
  function notify() {
    cache = undefined;
    if (!closed) changed();
  }
  function info(reg: Registration): WorkerInfo {
    const { subscription: _, cursor: __, stamp: ___, ...view } = reg;
    const runs = journal.runs(reg.appId);
    const queued = runs.filter((run) => run.status === "queued").length;
    const running = runs.find((run) => run.status === "running");
    const last = runs.find((run) => run.finished !== undefined);
    return { ...view, queued, ...(running ? { running } : {}), ...(last ? { last } : {}) };
  }
  function abort(reg: Registration, message: string) {
    const live = active.get(reg.appId);
    live?.controller.abort(message);
    return live?.done ?? Promise.resolve();
  }
  function cancel(reg: Registration, message: string, disable: boolean) {
    journal.cancel(reg.appId, message, disable);
    if (disable) installed.delete(reg.appId);
    epoch++;
    const done = abort(reg, message);
    notify();
    return done;
  }
  function pause(reg: Registration, error?: string) {
    const next = { ...reg, paused: true };
    if (error) next.error = error;
    journal.persist(next);
    Object.assign(reg, next);
    const done = abort(reg, error ?? "Worker paused.");
    notify();
    return done;
  }
  function resume(reg: Registration) {
    const next = { ...reg, paused: false };
    delete next.error;
    journal.persist(next);
    installed.set(reg.appId, next);
    notify();
    return next;
  }
  function collect(
    reg: Registration,
    file: string | undefined,
    pending: Set<WorkerEvent["type"]>,
    events: Omit<WorkerEvent, "id">[],
  ) {
    const next = { ...reg };
    const now = Date.now();
    advance(next, now, pending.has("schedule"), events);
    if (file !== undefined && file !== reg.stamp && !pending.has("file")) {
      next.stamp = file;
      events.push({ type: "file", data: { path: filePath(reg), exists: file !== "missing" } });
    }
    return next;
  }
  function tick(reg: Registration, file: string | undefined) {
    const pending = new Set(journal.queue(reg.appId).map((run) => run.type));
    const events: Omit<WorkerEvent, "id">[] = [];
    const next = collect(reg, file, pending, events);
    if (reg.subscription && !pending.has("event")) {
      const hit = nextEvent(host.store, reg.subscription, reg.cursor!);
      if (hit) {
        next.cursor = hit.cursor;
        if (hit.data) events.push({ type: "event", data: hit.data });
      }
    }
    if (!events.length && next.next === reg.next) {
      // Nothing matched. No side effect is possible, so a restart can safely
      // rescan this range. Don't write every unrelated state revision to disk.
      if (next.cursor !== undefined) reg.cursor = next.cursor;
      return;
    }
    // Consuming a cursor, advancing the clock and making its notification
    // durable are a single commit. A crash cannot skip or replay the edge.
    journal.persist(next, events);
    if (!next.next) delete reg.next;
    Object.assign(reg, next);
    notify();
    drain();
  }
  async function validate(reg: Registration) {
    try {
      const source = await workerSource(host, reg);
      if (source.owner !== reg.owner) throw new Error("Worker owner changed.");
      return source;
    } catch (error) {
      if (current(reg)) cancel(reg, `App no longer eligible: ${reason(error)}`, true);
      return;
    }
  }
  async function eligible(reg: Registration) {
    // Stat, don't load every app every second. Dispatch always checks the
    // actual owner and content hash, even after a successful sample.
    const key = await stamp(reg.path);
    if (!current(reg)) return;
    const owner = host.store.trajectoryById(reg.owner);
    if (!owner || owner.retired_at || (reg.task && host.store.task(reg.task).status === "closed")) {
      cancel(reg, "App owner retired or task closed.", true);
      return;
    }
    if (stamps.get(reg) !== key) {
      if (!(await validate(reg))) return;
      stamps.set(reg, key);
    }
    return !owner.held;
  }
  async function sample(reg: Registration) {
    if (!(await eligible(reg)) || !current(reg) || reg.paused) return;
    const file = reg.spec.file ? await stamp(filePath(reg)) : undefined;
    if (current(reg) && !reg.paused) tick(reg, file);
  }
  async function invoke(reg: Registration, id: number, controller: AbortController) {
    const source = await validate(reg);
    const { signal } = controller;
    if (!source || !runnable(reg) || signal.aborted) return;
    const event = journal.claim(id, reg);
    if (!event) return;
    const timeout = deadline(controller, source.spec.timeout);
    try {
      notify();
      await runWorker(host, reg, source.code, event, signal);
      signal.throwIfAborted();
      journal.finish(reg.appId, id, "completed");
    } catch (error) {
      const status = closed ? "interrupted" : signal.aborted || held(reg) ? "stopped" : "failed";
      journal.finish(reg.appId, id, status, reason(signal.reason ?? error));
    } finally {
      clearTimeout(timeout);
    }
  }
  function dispatch(reg: Registration, id: number) {
    const admission = journal.admission(reg.appId);
    if (admission === "wait") return;
    if (admission === "limit") {
      pause(reg, "60 runs in 15 minutes. Check for a trigger loop before resuming.");
      return;
    }
    const controller = new AbortController();
    const done = invoke(reg, id, controller)
      .catch((error) => {
        if (current(reg)) pause(reg, reason(error));
      })
      .finally(() => {
        active.delete(reg.appId);
        notify();
        drain();
      });
    active.set(reg.appId, { controller, done });
  }
  function drain() {
    if (closed || !installed.size || active.size >= 4) return;
    for (const { app, id } of journal.ready()) {
      if (active.size >= 4) break;
      const reg = installed.get(app);
      if (reg && !active.has(app) && runnable(reg)) dispatch(reg, id);
    }
  }
  function reconcile() {
    if (closed) return;
    for (const appId of active.keys()) {
      const reg = installed.get(appId);
      if (reg && held(reg)) abort(reg, "App owner stopped.");
    }
  }
  function scan() {
    reconcile();
    for (const reg of installed.values()) {
      if (checking.has(reg)) continue;
      checking.add(reg);
      sample(reg)
        .catch((error) => {
          if (current(reg)) pause(reg, reason(error));
        })
        .finally(() => {
          checking.delete(reg);
        });
    }
    drain();
  }
  function arm(reg: Registration) {
    const startup = reg.spec.startup && !reg.paused && !journal.queue(reg.appId).some((run) => run.type === "startup");
    if (startup) journal.persist(reg, [{ type: "startup" }]);
    else journal.persist(reg);
    installed.set(reg.appId, reg);
  }
  function request(reg: Registration, data: unknown) {
    if (!reg.spec.manual || reg.paused || held(reg)) return refuse(409, "This worker is not accepting requests.");
    if (journal.queue(reg.appId).filter((run) => run.type === "manual").length >= 32)
      return refuse(429, "Worker queue full.");
    const id = journal.enqueue(reg, "manual", data);
    notify();
    drain();
    return { id };
  }
  function grant(reg: Registration, expected?: number) {
    // Review covers the exact app bytes and the preferences the owner saw.
    // No yield between checking those preferences and persisting the grant.
    if (reg.settings) {
      const prefs = effective(reg.settings, journal.preferences(reg.appId));
      if (prefs.revision !== expected) return refuse(409, "App settings changed. Reopen settings before enabling.");
      setClock(reg, prefs);
    }
    arm(reg);
    notify();
    drain();
  }
  async function prepare(target: WorkerTarget, action: WorkerAction, expectedSettings?: number) {
    const before = epoch;
    const initial = installed.get(target.appId);
    const source = await workerSource(host, target);
    const fresh = action === "enable" ? await registration(host, target, source) : undefined;
    if (closed || before !== epoch) return refuse(409, "Worker registrations changed. Refresh before trying again.");
    let reg = installed.get(target.appId);
    if (reg && !matches(reg, target)) {
      if (reg !== initial) return refuse(409, "Another revision was enabled.");
      cancel(reg, "App changed.", true);
      reg = undefined;
    }
    if (fresh && !reg) {
      reg = fresh;
      grant(reg, expectedSettings);
    }
    return { reg, source };
  }
  async function control(
    target: WorkerTarget,
    action: WorkerAction,
    data?: unknown,
    expectedSettings?: number,
  ): Promise<WorkerResult> {
    // Emergency controls target the saved grant itself. They must work
    // even when permissions, syntax or a broken link prevent source review.
    if (!closed && ["stop", "disable", "pause"].includes(action)) {
      const saved = installed.get(target.appId);
      if (!saved || !matches(saved, target)) return refuse(409, "Worker registration changed.");
      return applyAction(saved, action, data);
    }
    const { reg, source } = await prepare(target, action, expectedSettings);
    if (closed || (reg && !current(reg))) return refuse(409, "Worker registrations changed.");
    if (action === "inspect")
      return { code: source.code, runs: journal.runs(target.appId), ...(reg ? { worker: info(reg) } : {}) };
    return applyAction(reg, action, data);
  }
  async function applyAction(
    reg: Registration | undefined,
    action: WorkerAction,
    data: unknown,
  ): Promise<WorkerResult> {
    if (!reg) return refuse(409, "Enable this worker first.");
    if (action === "run") return request(reg, data);
    if (action === "pause") await pause(reg);
    if (action === "stop") await cancel(reg, "Stopped by request.", false);
    if (action === "disable") await cancel(reg, "Worker disabled.", true);
    if (action === "resume") reg = resume(reg);
    return current(reg) ? { worker: info(reg) } : {};
  }
  async function settings(target: WorkerTarget, save?: unknown) {
    const { settings: spec } = await appSource(host, target);
    if (!spec) return refuse(400, "This app declares no settings.");
    const { appId } = target;
    const reg = installed.get(appId);
    if (closed || (reg && !matches(reg, target))) return refuse(409, "App changed. Refresh before editing settings.");
    const current = effective(spec, journal.preferences(appId));
    if (save === undefined) return withNext(current, reg);
    return changeSettings(appId, reg, current, save);
  }
  function withNext(data: AppSettings, reg?: Registration) {
    return reg?.next ? { ...data, next: reg.next } : data;
  }
  function changeSettings(appId: string, reg: Registration | undefined, current: AppSettings, save: unknown) {
    const { spec } = current;
    const prefs = preferences(spec, current.revision, save);
    const updated = effective(spec, prefs);
    const changed =
      reg && JSON.stringify(current.schedule) !== JSON.stringify(updated.schedule)
        ? { ...reg, settings: spec }
        : undefined;
    if (changed) setClock(changed, updated);
    journal.configure(appId, prefs, changed);
    settingsRevision++;
    if (changed) installed.set(appId, changed);
    notify();
    return withNext(updated, changed ?? reg);
  }
  return {
    settings,
    settingsRevision: () => settingsRevision,
    start() {
      if (timer || closed) return;
      for (const reg of journal.recover()) arm(reg);
      timer = setInterval(scan, 1000).unref();
      scan();
      if (installed.size) notify();
    },
    list: (): WorkerInfo[] => (cache ??= Array.from(installed.values(), info)),
    control,
    reconcile,
    remove(path: string) {
      epoch++;
      for (const reg of installed.values()) if (reg.path === path) cancel(reg, "App removed.", true);
    },
    removeTask(task: number) {
      for (const reg of installed.values()) if (reg.task === task) cancel(reg, "Task closed.", true);
    },
    async pause() {
      epoch++;
      journal.pauseAll();
      const pending = Array.from(installed.values(), (reg) => {
        reg.paused = true;
        return abort(reg, "Worker paused.");
      });
      notify();
      await Promise.all(pending);
    },
    async close() {
      closed = true;
      clearInterval(timer);
      await Promise.all(
        Array.from(active.values(), ({ controller, done }) => {
          controller.abort("Host shutdown.");
          return done;
        }),
      );
    },
  };
}
