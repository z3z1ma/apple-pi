import { randomUUID } from "node:crypto";
import { endpointList, readPattern } from "../core/api.ts";
import type { WorkerTarget } from "../core/page-api.d.ts";
import { refuse } from "../server-http.ts";

export type Invocation = WorkerTarget & { runId: number };
export type WorkerFetch = (target: Invocation, path: string, init: RequestInit) => Promise<Response>;
const streams = endpointList.filter((e) => e.result === "stream").map(readPattern);

// A one-use, host-internal rendezvous. Neither the guest nor its process
// sees a bearer token. The token has no standing with identify(), even on
// loopback, and only binds an exact request to the already-admitted run.
export function workerTransport(origin: () => string) {
  const pending = new Map<string, { target: Invocation; url: string; signal: AbortSignal | null | undefined }>();
  const request: WorkerFetch = async (target, path, init) => {
    const url = new URL(path, origin());
    if (
      url.origin !== origin() ||
      url.username ||
      url.password ||
      !url.pathname.startsWith("/api/") ||
      /^\/api\/(network|devices|session|apps\/fetch)(?:\/|$)/.test(url.pathname)
    )
      throw new TypeError("Expected a local workspace API path.");
    if (streams.some((pattern) => pattern.test(url.pathname)))
      throw new TypeError("Use worker triggers instead of subscribing to a stream.");
    const token = randomUUID();
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    pending.set(token, { target, url: url.href, signal: init.signal });
    try {
      return await fetch(url, { ...init, headers, redirect: "error" });
    } finally {
      pending.delete(token);
    }
  };
  function take(token: string | undefined, url: URL) {
    const call = token ? pending.get(token) : undefined;
    if (!call) return;
    pending.delete(token!);
    if (url.href !== call.url || call.signal?.aborted) return refuse(403, "Expired worker request.");
    return call;
  }
  return { request, take };
}
