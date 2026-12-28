import { appFetchPath } from "../../core/app-fetch.ts";
import * as api from "../api.ts";
import type { FrameCommand, FrameReply, FrameRequest } from "./frame-client.ts";

type App = Parameters<typeof appFetchPath>[0];

// Neither the URL nor the RequestInit crossing the sandbox is authoritative. Build a
// new request to the host's app dispatcher; only api.request supplies credentials.
function apiPath(view: App, path: string) {
  const url = new URL(path);
  if (
    url.protocol !== location.protocol ||
    url.origin !== location.origin ||
    url.username ||
    url.password ||
    !url.pathname.startsWith("/api/") ||
    /^\/api\/(?:network|devices|session|apps\/fetch)(?:\/|$)/.test(url.pathname)
  )
    throw new TypeError("Apps can only fetch local workspace API paths.");
  return appFetchPath(view, url);
}

function request(view: App, data: FrameRequest, signal: AbortSignal) {
  const { method, body } = data;
  if (method !== "GET" && method !== "POST" && method !== "HEAD") throw new TypeError("Invalid API method.");
  if (body !== null && !(body instanceof ArrayBuffer)) throw new TypeError("Invalid API request body.");
  const headers = new Headers();
  const supplied = new Headers(data.headers);
  for (const name of ["accept", "content-type", "apple-pi-roster"]) {
    const value = supplied.get(name);
    if (value !== null) headers.set(name, value);
  }
  return api.request(apiPath(view, data.path), {
    method,
    headers,
    body,
    signal,
    redirect: "error",
    mode: "same-origin",
    credentials: "omit",
    cache: "no-store",
  });
}

const visible = new Set([
  "content-type",
  "content-length",
  "content-disposition",
  "cache-control",
  "etag",
  "x-revision",
  "x-request-sha256",
  "x-wire-sha256",
  "x-apple-pi-as-of",
]);

// One port per response. Send headers immediately, then read one chunk per
// downstream pull, including for binary files and streams of unknown length.
export async function frameFetch(view: App | undefined, data: FrameRequest, port: MessagePort, lifetime: AbortSignal) {
  const controller = new AbortController();
  const send = (reply: FrameReply, transfer: Transferable[] = []) => port.postMessage(reply, transfer);
  // Responses discarded after looking at their status need not keep a host
  // stream alive indefinitely. Never time out an outstanding read (e.g. watch).
  let idle: number | undefined;
  function awaitPull() {
    idle = window.setTimeout(() => fail(new Error("App response body left unread.")), 5 * 60_000);
  }
  function close() {
    clearTimeout(idle);
    lifetime.removeEventListener("abort", close);
    port.close();
    controller.abort();
  }
  function fail(reason: unknown) {
    if (controller.signal.aborted) return;
    send({ type: "error", error: reason instanceof Error ? reason.message : String(reason) });
    close();
  }
  if (lifetime.aborted) return close();
  lifetime.addEventListener("abort", close);
  port.addEventListener("close", close);
  port.onmessageerror = close;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let pulling = false;
  port.onmessage = async ({ data }: MessageEvent<FrameCommand>) => {
    if (data?.type !== "pull" || !reader || pulling) return close();
    clearTimeout(idle);
    pulling = true;
    try {
      const part = await reader.read();
      if (controller.signal.aborted) return;
      if (part.done) {
        send({ type: "end" });
        close();
      } else {
        send({ type: "chunk", bytes: part.value }, [part.value.buffer]);
        awaitPull();
      }
    } catch (error) {
      fail(error);
    } finally {
      pulling = false;
    }
  };
  try {
    if (!view) throw new TypeError("Only an app page can fetch workspace data.");
    const response = await request(view, data, controller.signal);
    if (controller.signal.aborted) return;
    // Some browsers expose an empty stream even when Response forbids a body.
    if (data.method !== "HEAD" && ![204, 205, 304].includes(response.status)) reader = response.body?.getReader();
    const headers = [...response.headers].filter(([name]) => visible.has(name));
    send({ type: "response", status: response.status, statusText: response.statusText, headers, body: !!reader });
    if (!reader) close();
    else {
      reader.closed.catch(fail);
      awaitPull();
    }
  } catch (error) {
    fail(error);
  }
}
