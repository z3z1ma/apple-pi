import { fork, spawn, type ChildProcess } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { transcriptLines } from "./transcript-read.ts";
import { isNative } from "./layout.ts";
import { openStore, type Store, type StoredEntry } from "./store.ts";

type Input = Parameters<Store["addInference"]>[0];
type Outcome = Parameters<Store["setInferenceOutcome"]>;
type Append = {
  kind: "append";
  id: string;
  seq: number;
  entries: StoredEntry["entry"][];
  outcome?: Outcome | undefined;
};
type Request =
  | Append
  | { kind: "inference"; input: Input }
  | { kind: "wire"; args: Parameters<Store["setWireSha256"]> };
type Receipt = { before: number; text: string; rows: Omit<StoredEntry, "entry">[] };
type Reply = { value: Receipt | number | null } | { error: string };
type Response = { replies: Reply[]; commitMs: number };

function apply(store: Store, request: Request) {
  if (request.kind === "inference") return store.addInference(request.input);
  if (request.kind === "wire") {
    if (!store.setWireSha256(...request.args).changes) throw new Error("Missing inference.");
    return null;
  }
  const { id, seq, entries, outcome } = request;
  const before = store.transcriptBytes(id);
  const added = entries.map((entry, i) => store.addEntry(id, seq + i, entry));
  if (outcome && !store.setInferenceOutcome(...outcome).changes) throw new Error("Missing response inference.");
  const text = transcriptLines(added);
  // Store the expected size in the same commit. A crash between COMMIT and
  // mirroring the JSONL is detected by writeMissing on the next startup.
  store.setTranscriptBytes(id, before + Buffer.byteLength(text));
  return { before, text, rows: added.map(({ seq, source, stack_version_id }) => ({ seq, source, stack_version_id })) };
}

function batchWriter(db: DatabaseSync, path: string, owner: string) {
  const store = openStore(path, db);
  const owned = db.prepare(
    "SELECT 1 FROM hosts WHERE rowid=(SELECT max(rowid) FROM hosts) AND id=? AND stopped_at IS NULL",
  );
  function execute(request: Request): Reply {
    db.exec("SAVEPOINT job");
    try {
      const value = apply(store, request);
      db.exec("RELEASE job");
      return { value };
    } catch (error) {
      db.exec("ROLLBACK TO job; RELEASE job");
      return { error: (error as Error).message };
    }
  }
  return (requests: Request[]): Response => {
    const start = performance.now();
    try {
      const replies = store.transaction(() => {
        // A disconnected child must not modify a database reclaimed by another host.
        if (!owned.get(owner)) throw new Error("Writer no longer owns this workspace.");
        return requests.map(execute);
      });
      return { replies, commitMs: performance.now() - start };
    } catch (error) {
      return {
        replies: requests.map(() => ({ error: (error as Error).message })),
        commitMs: performance.now() - start,
      };
    }
  };
}

/** @public Also launched by the bundled native entry point. */
export function runWriter(path: string, owner: string) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA wal_autocheckpoint=0");
  process.once("disconnect", () => {
    db.close();
    process.exit(0);
  });
  const send = (data: object) => {
    if (process.connected)
      process.send!(data, (error: Error | null) => {
        if (error) process.exit(1);
      });
  };
  if (owner === "wal") {
    const checkpoint = db.prepare("PRAGMA wal_checkpoint(PASSIVE)");
    process.on("message", () => {
      const start = performance.now();
      send({ ...checkpoint.get(), ms: performance.now() - start });
    });
  } else {
    const write = batchWriter(db, path, owner);
    process.on("message", (requests: Request[]) => send(write(requests)));
  }
}
if (import.meta.main && !isNative) runWriter(process.argv[2]!, process.argv[3]!);

function start(path: string, owner: string, env: NodeJS.ProcessEnv) {
  const args = [path, owner];
  const options = { env, serialization: "advanced", stdio: ["ignore", "ignore", "inherit", "ipc"] } as const;
  const child = isNative
    ? spawn(process.execPath, ["__writer", ...args], { ...options, stdio: [...options.stdio] })
    : fork(import.meta.filename, args, { execArgv: [], ...options, stdio: [...options.stdio] });
  child.unref();
  return child;
}

function checkpoints(store: Store, env: NodeJS.ProcessEnv) {
  const stats = { checkpoints: 0, checkpointMaxMs: 0, walFrames: 0, walPending: 0, checkpointErrors: 0 };
  let worker: ChildProcess | undefined;
  let busy = false;
  function launch() {
    const child = start(store.path, "wal", env);
    const failed = () => {
      if (worker !== child) return;
      worker = undefined;
      busy = false;
      stats.checkpointErrors++;
      store.backgroundWrites(false);
    };
    child
      .on("error", failed)
      .on("exit", failed)
      .on("message", ({ ms, log, checkpointed }: { ms: number; log: number; checkpointed: number }) => {
        if (worker !== child) return;
        busy = false;
        stats.checkpoints++;
        stats.checkpointMaxMs = Math.max(stats.checkpointMaxMs, ms);
        stats.walFrames = log;
        stats.walPending = log - checkpointed;
      });
    child.channel?.unref?.();
    store.backgroundWrites(true);
    return child;
  }
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    try {
      (worker ??= launch()).send(1);
    } catch {
      worker?.kill();
      worker = undefined;
      busy = false;
      stats.checkpointErrors++;
      store.backgroundWrites(false);
    }
  }, 2000).unref();
  return {
    stats,
    close() {
      clearInterval(timer);
      worker?.kill();
      worker = undefined;
    },
  };
}

type Job = { request: Request; at: number; size: number; finish: (reply: Reply) => void };
// Keep at most one IPC batch outstanding. The SDK awaits each receipt before
// dispatching a provider request or running a tool. Never replay on ambiguous
// disconnect: an unacknowledged batch may already be in the WAL.
export function createWriter(store: Store, owner: string, env: NodeJS.ProcessEnv) {
  const wal = checkpoints(store, env);
  const stats = {
    completed: 0,
    failed: 0,
    rejected: 0,
    batches: 0,
    maxBatch: 0,
    waitTotalMs: 0,
    commitTotalMs: 0,
    waitMaxMs: 0,
    commitMaxMs: 0,
    bytes: 0,
  };
  const queue: Job[] = [];
  let active: Job[] = [];
  let worker: ChildProcess | undefined;
  let scheduled = false;
  let closing = false;
  const drained = Promise.withResolvers<void>();
  function launch() {
    const child = start(store.path, owner, env);
    child.on("message", ({ replies, commitMs }: Response) => {
      if (worker !== child) return;
      child.channel?.unref?.();
      stats.commitTotalMs += commitMs;
      stats.commitMaxMs = Math.max(stats.commitMaxMs, commitMs);
      active.forEach((job, i) => job.finish(replies[i]!));
      active = [];
      pump();
    });
    function exited() {
      if (worker !== child) return;
      worker = undefined;
      for (const job of [...active, ...queue])
        job.finish({ error: "Writer exited before acknowledgement. Check committed state before retrying." });
      active = [];
      queue.length = 0;
      if (closing) drained.resolve();
    }
    child.on("error", () => {
      if (child.pid === undefined) exited();
      else child.kill("SIGKILL");
    });
    child.once("exit", exited);
    child.channel?.unref?.();
    return child;
  }
  function disconnect() {
    if (!worker) return drained.resolve();
    if (worker.connected) {
      worker.ref();
      worker.disconnect();
    }
  }
  function pump() {
    if (active.length) return;
    if (!queue.length) {
      if (closing) disconnect();
      return;
    }
    collect();
    sendBatch();
  }
  function collect() {
    let size = 0;
    while (queue.length && active.length < 16 && size < 256 * 1024) {
      const job = queue.shift()!;
      size += job.size;
      const wait = performance.now() - job.at;
      stats.waitTotalMs += wait;
      stats.waitMaxMs = Math.max(stats.waitMaxMs, wait);
      active.push(job);
    }
    stats.batches++;
    stats.maxBatch = Math.max(stats.maxBatch, active.length);
  }
  function sendBatch() {
    try {
      const child = (worker ??= launch());
      child.channel?.ref?.();
      child.send(active.map((job) => job.request));
    } catch (error) {
      // A synchronous IPC serialization failure has no callback. It must not
      // escape the scheduled pump or leave shutdown waiting for a receipt.
      worker?.channel?.unref?.();
      for (const job of active) job.finish({ error: (error as Error).message });
      active = [];
      setImmediate(pump);
    }
  }
  function enqueue<T>(request: Request, size: number) {
    return new Promise<T>((resolve, reject) => {
      if (closing) return reject(new Error("Writer is closed."));
      if (queue.length >= 256 || (stats.bytes > 0 && stats.bytes + size > 64 * 1024 * 1024)) {
        stats.rejected++;
        return reject(new Error("Durable writer backlog is full."));
      }
      stats.bytes += size;
      queue.push({
        request,
        at: performance.now(),
        size,
        finish(reply) {
          stats.bytes -= size;
          if ("error" in reply) {
            stats.failed++;
            reject(new Error(reply.error));
          } else {
            stats.completed++;
            resolve(reply.value as T);
          }
        },
      });
      if (!scheduled && !active.length) {
        scheduled = true;
        setImmediate(() => {
          scheduled = false;
          pump();
        });
      }
    });
  }
  store.backgroundWrites(true);
  worker = launch();
  return {
    inference: (input: Input) =>
      enqueue<number>(
        { kind: "inference", input: { created_at: new Date().toISOString(), ...input } },
        Buffer.byteLength(JSON.stringify(input)),
      ),
    wire: (...args: Parameters<Store["setWireSha256"]>) => enqueue<null>({ kind: "wire", args }, 128),
    append: (id: string, seq: number, entries: Append["entries"], outcome?: Outcome) =>
      enqueue<Receipt>({ kind: "append", id, seq, entries, outcome }, Buffer.byteLength(JSON.stringify(entries))),
    metrics: () => ({ ...stats, ...wal.stats, queued: queue.length, running: active.length }),
    close() {
      if (!closing) {
        closing = true;
        wal.close();
        pump();
      }
      return drained.promise;
    },
  };
}
