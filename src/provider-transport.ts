import { MessageChannel, type MessagePort, Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import type { AgentSession } from "@earendil-works/pi-coding-agent";

const workerName = "apple-pi-provider-http";
const capacity = 256 * 1024;
const chunkSize = 64 * 1024;
type RequestJob = { port: MessagePort; url: string; init: RequestInit };
type Frame =
  | { kind: "headers"; init: ResponseInit; empty: boolean }
  | { kind: "data"; bytes: Uint8Array; received: number; gap: number; buffered: number }
  | { kind: "end" }
  | { kind: "failure"; error: Error };

// Worker only. A fixed read-ahead window absorbs short host stalls; once full, stop pulling from fetch.
// Charge tiny chunks at least 1 KiB so a drip feed can't build an unbounded number of JS objects.
// The only extra storage is one fetch read (possibly split) and one packet in transit per reader demand.
function readAhead(body: ReadableStream<Uint8Array>) {
  const source = body.getReader();
  let remaining: Uint8Array | undefined;
  let received = performance.now();
  let gap = 0;
  const stream = new ReadableStream<Frame>(
    {
      async pull(controller) {
        if (!remaining?.length) {
          try {
            const next = await source.read();
            if (next.done) {
              controller.close();
              return;
            }
            remaining = next.value;
            const now = performance.now();
            gap = now - received;
            received = now;
          } catch (error) {
            // Queue the failure behind already received bytes. controller.error() would discard them.
            controller.enqueue({ kind: "failure", error: error as Error });
            controller.close();
            return;
          }
        }
        const available = controller.desiredSize!;
        const bytes = remaining.slice(0, Math.min(chunkSize, available));
        remaining = remaining.subarray(bytes.length);
        // Report charged queue capacity (including the minimum per packet), not process memory.
        const buffered = Math.min(capacity, capacity - available + Math.max(1024, bytes.length));
        controller.enqueue({ kind: "data", bytes, received, gap, buffered });
      },
      cancel: () => source.cancel(),
    },
    { highWaterMark: capacity, size: (f) => (f.kind === "data" ? Math.max(1024, f.bytes.length) : 1) },
  );
  return stream.getReader();
}

async function run({ port, url, init }: RequestJob) {
  const abort = new AbortController();
  port.once("close", () => abort.abort());
  try {
    const response = await fetch(url, { ...init, signal: abort.signal });
    const { status, statusText, body } = response;
    const headers = Array.from(response.headers);
    port.postMessage({ kind: "headers", init: { status, statusText, headers }, empty: !body } satisfies Frame);
    if (!body) return;
    const reader = readAhead(body);
    port.on("message", async () => {
      const { value } = await reader.read();
      port.postMessage(value ?? { kind: "end" }, value?.kind === "data" ? [value.bytes.buffer as ArrayBuffer] : []);
    });
  } catch (error) {
    port.postMessage({ kind: "failure", error: error as Error } satisfies Frame);
  }
}
if (!isMainThread && workerData === workerName) parentPort!.on("message", run);

function counters() {
  return {
    httpStarted: 0,
    httpActive: 0,
    httpComplete: 0,
    httpCancelled: 0,
    httpFailed: 0,
    httpBypassed: 0,
    httpBytes: 0,
    httpChunks: 0,
    httpWorkerExits: 0,
    httpWindowFull: 0,
    maxReceivedGapMs: 0,
    maxReceiveToReadMs: 0,
    maxBufferedBytes: 0,
  };
}

function request(worker: Worker, url: string, init: RequestInit, stats: ReturnType<typeof counters>) {
  const { signal, headers, ...input } = init;
  signal?.throwIfAborted();
  const { port1: port, port2 } = new MessageChannel();
  const response = Promise.withResolvers<Response>();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let closed = false;
  function finish(reason: "httpComplete" | "httpFailed" | "httpCancelled", error?: unknown) {
    if (closed) return;
    closed = true;
    stats[reason]++;
    stats.httpActive--;
    signal?.removeEventListener("abort", cancel);
    port.close();
    if (error !== undefined) {
      if (controller) controller.error(error);
      else response.reject(error);
    }
  }
  const cancel = () => finish("httpCancelled", signal?.reason ?? new DOMException("Aborted", "AbortError"));
  function receive(frame: Frame) {
    if (closed) return;
    switch (frame.kind) {
      case "headers": {
        const body = frame.empty
          ? null
          : new ReadableStream<Uint8Array>(
              {
                start(c) {
                  controller = c;
                },
                pull() {
                  port.postMessage("read");
                },
                cancel() {
                  finish("httpCancelled");
                },
              },
              { highWaterMark: 0 },
            );
        response.resolve(new Response(body, frame.init));
        if (!body) finish("httpComplete");
        return;
      }
      case "data":
        stats.httpBytes += frame.bytes.length;
        stats.httpChunks++;
        if (frame.buffered === capacity) stats.httpWindowFull++;
        stats.maxReceivedGapMs = Math.max(stats.maxReceivedGapMs, frame.gap);
        stats.maxReceiveToReadMs = Math.max(stats.maxReceiveToReadMs, performance.now() - frame.received);
        stats.maxBufferedBytes = Math.max(stats.maxBufferedBytes, frame.buffered);
        controller!.enqueue(frame.bytes);
        return;
      case "end":
        controller!.close();
        finish("httpComplete");
        return;
      case "failure":
        finish("httpFailed", frame.error);
    }
  }
  stats.httpStarted++;
  stats.httpActive++;
  signal?.addEventListener("abort", cancel, { once: true });
  port.once("close", () => finish("httpFailed", new Error("Provider connection closed unexpectedly")));
  port.on("message", receive);
  try {
    worker.postMessage(
      { port: port2, url, init: { ...input, headers: Array.from(new Headers(headers)) } } satisfies RequestJob,
      [port2],
    );
  } catch (error) {
    finish("httpFailed", error);
  }
  return response.promise;
}

// Preserve custom networking, including the native Bun runtime and explicitly configured proxies.
function supported(input: Parameters<typeof fetch>[0], init: RequestInit | undefined): init is RequestInit {
  return (
    !(input instanceof Request) &&
    init?.method === "POST" &&
    !("dispatcher" in init) &&
    !("agent" in init) &&
    (typeof init.body === "string" || init.body instanceof Uint8Array || init.body instanceof ArrayBuffer)
  );
}

export function createProviderTransport() {
  const stats = counters();
  let worker: Worker | undefined;
  function launch() {
    const thread = new Worker(new URL(import.meta.url), { workerData: workerName });
    const reset = () => {
      if (worker === thread) {
        worker = undefined;
        stats.httpWorkerExits++;
      }
    };
    // The request port closes on worker death, rejecting the affected requests. Never replay a POST here.
    thread.on("error", reset);
    thread.on("exit", reset);
    thread.unref();
    return thread;
  }
  const transport: typeof fetch = async (input, init) => {
    if (!supported(input, init)) {
      stats.httpBypassed++;
      return fetch(input, init);
    }
    return request((worker ??= launch()), String(input), init, stats);
  };
  return {
    fetch: transport,
    wrap(stream: AgentSession["agent"]["streamFunction"]): AgentSession["agent"]["streamFunction"] {
      return (model, context, options) => {
        if (model.api !== "openai-responses" && model.api !== "openai-codex-responses")
          return stream(model, context, options);
        if (
          process.versions.bun ||
          options?.fetch ||
          Object.keys(process.env).some((key) => /^(?:https?|all)_proxy$/i.test(key) && process.env[key])
        ) {
          stats.httpBypassed++;
          return stream(model, context, options);
        }
        // SDK still owns auth, retry, headers, payload hooks, SSE parsing and Codex WebSocket selection.
        return stream(model, context, { ...options, fetch: transport });
      };
    },
    snapshot: () => ({ ...stats }),
    async close() {
      const thread = worker;
      worker = undefined;
      await thread?.terminate();
    },
  };
}
