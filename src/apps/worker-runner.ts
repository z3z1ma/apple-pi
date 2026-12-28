import { fork, spawn } from "node:child_process";
import { extname } from "node:path";
import { z } from "zod";
import type { WorkerEvent, WorkerTarget } from "../core/page-api.d.ts";
import type { Host } from "../host.ts";
import { isNative } from "../layout.ts";
import type { Invocation } from "./worker-fetch.ts";
import type { WorkerInput, WorkerMessage, WorkerReply } from "./worker-runtime.ts";

// Never let a worker supply RequestInit, an origin, app identity or credentials.
const request = z.strictObject({
  path: z.string().startsWith("/api/"),
  method: z.enum(["GET", "POST"]),
  body: z.string().optional(),
  contentType: z.string().nullable(),
  accept: z.string().nullable(),
});

async function bytes(response: Response) {
  const chunks = [];
  let size = 0;
  if (response.body) {
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > 16 * 1024 * 1024) throw new Error("Worker response exceeds 16 MiB.");
      chunks.push(chunk);
    }
  }
  return Buffer.concat(chunks, size);
}

async function exchange(host: Host, target: Invocation, signal: AbortSignal, payload: string) {
  const parsed = request.safeParse(JSON.parse(payload));
  if (!parsed.success) throw new TypeError("Workers can GET or POST a local /api/ path with a string body.");
  const { path, method, body, accept, contentType } = parsed.data;
  const headers = new Headers({ accept: accept ?? "application/json" });
  if (contentType) headers.set("content-type", contentType);
  signal.throwIfAborted();
  const response = await host.workerFetch(target, path, { method, headers, body: body ?? null, signal });
  const { status, statusText } = response;
  const meta = JSON.stringify({ status, statusText, headers: [...response.headers] });
  return { meta, bytes: await bytes(response) };
}

function start() {
  const options = { env: {}, serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"] } as const;
  if (isNative) return spawn(process.execPath, ["__app_worker"], { ...options, stdio: [...options.stdio] });
  const url = new URL(`./worker-runtime${extname(import.meta.filename)}`, import.meta.url);
  return fork(url, [], { ...options, stdio: [...options.stdio], execArgv: [] });
}

// A process per invocation, never per registration. Even an infinite loop can't
// block the scheduler. A disconnect without an explicit result is not success.
export async function runWorker(
  host: Host,
  target: WorkerTarget,
  code: string,
  event: WorkerEvent,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  const { appId, path, revision, task } = target;
  const caller = { appId, path, revision, ...(task === undefined ? {} : { task }), runId: event.id };
  const child = start();
  const controller = new AbortController();
  const pending = new Set<Promise<void>>();
  let result: { error?: string } | undefined;
  function stop() {
    controller.abort();
    child.kill("SIGKILL");
  }
  function failed(error: Error | null) {
    if (error && !controller.signal.aborted) {
      result = { error: error.message };
      stop();
    }
  }
  async function call(id: number, payload: string) {
    let reply: WorkerReply;
    try {
      reply = { id, ...(await exchange(host, caller, controller.signal, payload)) };
    } catch (error) {
      reply = { id, error: error instanceof Error ? error.message : String(error) };
    }
    if (!controller.signal.aborted) child.send(reply, failed);
  }
  const closed = new Promise<string>((resolve) =>
    child.once("close", (code, signal) => resolve(String(signal ?? code))),
  );
  child.on("error", failed);
  child.on("message", (message: WorkerMessage) => {
    if (controller.signal.aborted) return;
    if ("id" in message) {
      const task = call(message.id, message.payload).catch(failed);
      pending.add(task);
      task.finally(() => pending.delete(task));
    } else {
      result = message;
      stop();
    }
  });
  signal.addEventListener("abort", stop, { once: true });
  const { tools, controls } = host.appApi;
  try {
    child.send({ code, event, tools, controls, parent: process.pid } satisfies WorkerInput, failed);
  } catch (error) {
    failed(error as Error);
  }
  const status = await closed;
  signal.removeEventListener("abort", stop);
  controller.abort();
  await Promise.all(pending);
  signal.throwIfAborted();
  if (!result) throw new Error(`Worker exited without a result (${status}).`);
  if (result.error !== undefined) throw new Error(result.error);
}
