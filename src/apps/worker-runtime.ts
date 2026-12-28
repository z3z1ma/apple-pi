import { on } from "node:events";
import { readFileSync } from "node:fs";
import { QuickJS, type Deferred } from "quickjs-wasi";
import { endpoints, workspaceClient } from "../core/api.ts";
import type { WorkerEvent } from "../core/page-api.d.ts";
import { appClient } from "../core/app-client.ts";
import { nonvisualClient } from "../core/nonvisual-client.ts";
import { isNative, resourceFile } from "../layout.ts";

export type WorkerInput = {
  parent: number;
  code: string;
  event: WorkerEvent;
  tools: readonly string[];
  controls: readonly string[];
};
export type WorkerMessage = { id: number; payload: string } | { error?: string };
export type WorkerReply = { id: number } & ({ error: string } | { meta: string; bytes: Uint8Array });

function asset(file: string) {
  return readFileSync(
    isNative ? resourceFile(`quickjs/${file}`) : new URL(import.meta.resolve(`quickjs-wasi/${file}`)),
  );
}

// Serialized into the guest. Unlike a page, a worker only receives bounded,
// buffered API responses. There is no ambient network or host module loader.
function fetchClient(send: (payload: string) => Promise<{ meta: string; bytes: ArrayBuffer }>) {
  return async (path: string, { method = "GET", headers, body }: RequestInit = {}) => {
    const fields = new Headers(headers);
    const contentType = fields.get("content-type");
    const accept = fields.get("accept");
    const { meta, bytes } = await send(JSON.stringify({ path, method, contentType, accept, body: body ?? undefined }));
    const response = JSON.parse(meta);
    const text = () => new TextDecoder().decode(bytes);
    return {
      ...response,
      ok: response.status >= 200 && response.status < 300,
      headers: new Headers(response.headers),
      text: async () => text(),
      json: async () => JSON.parse(text()),
      arrayBuffer: async () => bytes,
    };
  };
}

// Evaluate the client separately so errors point to lines in the author's script.
function script(vm: QuickJS, { code, tools, controls, event }: WorkerInput) {
  vm.evalCode(
    `const applePi=(${nonvisualClient})((${fetchClient})(send),${JSON.stringify(tools)},${JSON.stringify(controls)},${workspaceClient},${JSON.stringify(endpoints)},${appClient});
    delete globalThis.send;`,
    "apple-pi-client",
  ).dispose();
  return vm.evalCode(
    `(async(event)=>{"use strict";${code}\n})(JSON.parse(${JSON.stringify(JSON.stringify(event))}))`,
    "apple-pi-worker",
  );
}

function diagnostic(message: string, stack?: string) {
  const line = stack?.match(/apple-pi-worker:(\d+)/)?.[1];
  return line ? `Worker line ${line}: ${message}` : message;
}

// Check the parent during CPU-bound code too: IPC disconnect alone needs a
// turn of the child event loop, which a runaway guest might never yield.
function watchdog(parent: number) {
  let next = 0;
  return () => {
    if (Date.now() < next) return false;
    next = Date.now() + 1000;
    try {
      process.kill(parent, 0);
    } catch {
      process.exit(1);
    }
    return false;
  };
}

function answer(vm: QuickJS, pending: Map<number, Deferred>, reply: WorkerReply) {
  const task = pending.get(reply.id)!;
  pending.delete(reply.id);
  if ("error" in reply) vm.newError(reply.error).consume((error) => task.reject(error));
  else
    vm.newObject().consume((result) => {
      vm.newString(reply.meta).consume((meta) => vm.setProp(result, "meta", meta));
      vm.newArrayBuffer(reply.bytes).consume((bytes) => vm.setProp(result, "bytes", bytes));
      task.resolve(result);
    });
}

async function execute(invocation: WorkerInput) {
  let unhandled = 0;
  const vm = await QuickJS.create({
    wasm: asset("quickjs.wasm"),
    extensions: ["url", "headers", "encoding"].map((name) => ({ name, wasm: asset(`${name}.so`) })),
    memoryLimit: 128 * 1024 * 1024,
    interruptHandler: watchdog(invocation.parent),
    onUnhandledRejection(_promise, _reason, handled) {
      unhandled += handled ? -1 : 1;
    },
  });
  const pending = new Map<number, Deferred>();
  let id = 0;
  const send = vm.newFunction("send", (input) => {
    if (!input?.isString) throw new Error("Invalid worker request.");
    if (pending.size >= 8 || id >= 1024) throw new Error("Too many worker requests (8 concurrent, 1024 total).");
    const payload = input.toString();
    if (Buffer.byteLength(payload) > 8 * 1024 * 1024) throw new Error("Worker request exceeds 8 MiB.");
    const task = vm.newPromise();
    pending.set(++id, task);
    process.send!({ id, payload } satisfies WorkerMessage);
    return task.handle;
  });
  vm.setProp(vm.global, "send", send);
  const replies = on(process, "message");
  const main = script(vm, invocation);
  vm.executePendingJobs();
  while (main.promiseState === 0) {
    if (!pending.size) throw new Error("Worker is awaiting a promise with no pending work.");
    const { value } = await replies.next();
    answer(vm, pending, value![0]);
    vm.executePendingJobs();
  }
  const result = await vm.resolvePromise(main);
  if ("error" in result) {
    const { error } = result;
    const stack = error.isError ? error.getProp("stack").toString() : undefined;
    throw new Error(diagnostic(error.toString(), stack));
  }
  if (unhandled > 0) throw new Error("Unhandled promise rejection in worker.");
  if (pending.size) throw new Error("Worker finished with outstanding requests. Await all work.");
}

/** @public Also launched by the generated native entry point. */
export function runAppWorker() {
  process.once("disconnect", () => process.exit(1));
  process.once("message", async (invocation: WorkerInput) => {
    try {
      await execute(invocation);
      process.send!({} satisfies WorkerMessage);
    } catch (error) {
      process.send!({
        error: diagnostic(
          String(error).replace(/^Error: /, ""),
          error instanceof Error ? error.stack : undefined,
        ).slice(0, 4096),
      } satisfies WorkerMessage);
    }
  });
}
if (import.meta.main && !isNative) runAppWorker();
