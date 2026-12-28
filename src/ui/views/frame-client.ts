import type { workspaceClient, endpoints } from "../../core/api.ts";
export type FrameRequest = {
  type: "apple-pi:fetch";
  path: string;
  method: string;
  headers: [string, string][];
  body: ArrayBuffer | null;
};
export type FrameCommand = { type: "pull" | "cancel" };
export type FrameReply =
  | { type: "response"; status: number; statusText: string; headers: [string, string][]; body: boolean }
  | { type: "chunk"; bytes: Uint8Array }
  | { type: "end" }
  | { type: "error"; error: string };

// Serialized into the one-line document head by kit.ts. Keep this function self-contained
// (no captures, imports or line comments) and pass manifest data in, never host credentials.
export function frameClient(
  channel: MessagePort,
  tools: readonly string[],
  controls: readonly string[],
  client: typeof workspaceClient,
  catalog: typeof endpoints,
) {
  function exchange(request: FrameRequest, signal: AbortSignal) {
    return new Promise<Response>((resolve, reject) => {
      const { port1: port, port2 } = new MessageChannel();
      let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
      let pulled: (() => void) | undefined;
      const command = (type: FrameCommand["type"]) => port.postMessage({ type });
      function finish() {
        signal.removeEventListener("abort", abort);
        port.close();
        pulled?.();
      }
      function cancel() {
        command("cancel");
        finish();
      }
      function fail(reason: unknown) {
        cancel();
        stream?.error(reason);
        reject(reason);
      }
      function abort() {
        fail(signal.reason);
      }
      function body() {
        return new ReadableStream<Uint8Array>(
          {
            start(controller) {
              stream = controller;
            },
            pull() {
              return new Promise<void>((resolve) => {
                pulled = resolve;
                command("pull");
              });
            },
            cancel,
          },
          { highWaterMark: 0 },
        );
      }
      signal.addEventListener("abort", abort);
      port.onmessageerror = () => fail(new TypeError("Unreadable host response"));
      port.onmessage = ({ data }: MessageEvent<FrameReply>) => {
        switch (data.type) {
          case "response":
            try {
              resolve(new Response(data.body ? body() : null, data));
              if (!data.body) finish();
            } catch (error) {
              fail(error);
            }
            break;
          case "chunk":
            stream!.enqueue(data.bytes);
            pulled!();
            break;
          case "end":
            stream!.close();
            finish();
            break;
          case "error":
            fail(new TypeError(data.error));
            break;
        }
      };
      channel.postMessage(request, request.body ? [port2, request.body] : [port2]);
    });
  }

  /* Browsers can report a synthetic Response read failure as a generic TypeError, even on abort. */
  async function read<T>(value: Promise<T>, signal?: AbortSignal | null) {
    try {
      return await value;
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    }
  }

  const fetch: typeof window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { signal, headers, method, url: path } = request;
    signal.throwIfAborted();
    headers.delete("authorization");
    headers.delete("proxy-authorization");
    headers.delete("cookie");
    if (!headers.has("accept") && /^\/api\/(tools|controls)(\/|$)/.test(new URL(path).pathname))
      headers.set("accept", "application/json");
    const body = request.body
      ? await read(new Response(request.body.pipeThrough(new TransformStream(), { signal })).arrayBuffer(), signal)
      : null;
    signal.throwIfAborted();
    return exchange({ type: "apple-pi:fetch", method, path, headers: [...headers], body }, signal);
  };

  const { api, json } = client(fetch, catalog);
  async function result(path: string, init: RequestInit) {
    return json(await fetch(path, init), init.signal);
  }

  type Options = Pick<RequestInit, "signal">;
  function operation(path: string) {
    return async (params: unknown = {}, { signal }: Options = {}) =>
      result(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: signal ?? null,
      });
  }
  function group(path: string, names: readonly string[]) {
    return {
      ...Object.fromEntries(names.map((name) => [name, operation(`/api/${path}/${name}`)])),
      async list({ signal }: Options = {}) {
        const discovery = await result(`/api/${path}`, { signal: signal ?? null });
        return discovery[path];
      },
    };
  }
  const introspect = operation("/api/tools/introspect");
  const readSource = operation("/api/views/read");
  let reads = Promise.resolve();
  async function sql(query: string, params: unknown[] = []) {
    /* One query at a time per document, including when the previous query failed. */
    const args = { query, params: [...params] };
    const pending = reads.then(() => introspect(args));
    reads = pending.then(
      () => {},
      () => {},
    );
    const { rows, columns, error } = await pending;
    if (!Array.isArray(rows) || !Array.isArray(columns))
      throw new Error(error || "The host did not return columns and rows.");
    return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
  }
  async function sourceValue(source: object) {
    if ("file" in source || "files" in source) channel.postMessage({ type: "apple-pi:watch", source });
    const result = await readSource({ source });
    if ("error" in result) throw new Error(result.error);
    return result.value;
  }
  return {
    fetch,
    api,
    tools: group("tools", tools),
    controls: group("controls", controls),
    sql,
    file: (file: string, as?: string) => sourceValue({ file, as }),
    files: (files: string, as?: string) => sourceValue({ files, as }),
    run: (run: string, args: unknown[] = [], input?: unknown) => sourceValue({ run, args, input }),
    terminal: (terminal = {}) => sourceValue({ terminal }),
  };
}
