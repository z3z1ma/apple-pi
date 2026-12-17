// Read-only, opt-in previews of *bounded UUID record windows*. Not a generic
// HTTP cache: never serve one in place of a normal request, even on failure.
import type { ServerResponse } from "node:http";
import type { Peer } from "./core/network.ts";
import type { Network } from "./network-rpc.ts";
import { send } from "./server-http.ts";

const pageLimit = 256 * 1024;
const maxPages = 32;
const ttl = 120_000;
const windowPath =
  /^\/api\/trajectories\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\/entries\?count=50(?:&(?:at|before|after|around)=[^&]{1,256})?$/i;
interface Page {
  session: Peer;
  at: number;
  started: number;
  bytes: Buffer;
  expiry: NodeJS.Timeout;
}
const caches = new WeakMap<Network, Map<string, Page>>();

function drop(cache: Map<string, Page>, key: string) {
  clearTimeout(cache.get(key)?.expiry);
  cache.delete(key);
}

// Called only after local browser authorization and a fresh owner check in
// tunnel(). A replacement channel, even with the same ID, cannot reuse data.
export function ownerPage(network: Network, session: Peer, method: string, path: string) {
  if (method !== "GET" || !windowPath.test(path) || session.owner !== network.self.owner) return;
  const cache = caches.get(network) ?? new Map<string, Page>();
  caches.set(network, cache);
  const key = `${session.id}:${path}`;
  const started = performance.now();
  const current = () =>
    (network.peer ? network.peer(session.id) : network.peers().find((p) => p.id === session.id)) === session;
  function preview(response: ServerResponse) {
    const page = cache.get(key);
    if (!page || page.session !== session || !current() || Date.now() - page.at >= ttl)
      return send(response, 204, "application/json", "");
    cache.delete(key);
    cache.set(key, page);
    response.setHeader("x-apple-pi-as-of", new Date(page.at).toISOString());
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("content-security-policy", "sandbox; default-src 'none'");
    send(response, 200, "application/json", page.bytes);
  }
  let size = 0;
  const parts: Buffer[] = [];
  function append(bytes: Buffer) {
    if (!bytes.length) return;
    size += bytes.length;
    if (size <= pageLimit) parts.push(bytes);
    else parts.length = 0;
  }
  function finish(ok: boolean) {
    if (!current() || (cache.get(key)?.started ?? -1) > started) return;
    drop(cache, key);
    if (!ok || !size || size > pageLimit) return;
    if (cache.size >= maxPages) drop(cache, cache.keys().next().value!);
    const expiry = setTimeout(() => cache.delete(key), ttl).unref();
    cache.set(key, { session, started, at: Date.now(), bytes: Buffer.concat(parts), expiry });
  }
  return { preview, append, finish };
}
