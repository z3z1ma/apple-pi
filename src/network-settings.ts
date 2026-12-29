import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { z } from "zod";
import type { BrowserSession } from "./browser-contract.ts";
import type { Peer } from "./core/network.ts";
import { mcpChange } from "./mcp-config.ts";
import { offerListener, remoteListener } from "./network-oauth.ts";
import type { Network } from "./network-rpc.ts";
import { refuse } from "./server-http.ts";

// Absent on the ordinary workspace wire format. Older destinations reject
// this extension instead of interpreting a sensitive request as a generic one.
export const settingsScope = z.strictObject({ browser: z.uuid(), ticket: z.uuid().optional() });
type Scope = z.infer<typeof settingsScope>;
const browsers = new WeakMap<BrowserSession, string>();
const channels = new WeakMap<Peer, string>();
function correlation<T extends object>(map: WeakMap<T, string>, object: T) {
  const id = map.get(object) ?? randomUUID();
  map.set(object, id);
  return id;
}

export function settingsLimit(path: string) {
  if (path === "/api/provider-login") return 32 * 1024;
  if (path === "/api/mcp-settings" || path.startsWith("/api/mcp/")) return 4 * 1024 * 1024;
  if (path === "/api/model-settings") return 1024 * 1024;
  return undefined;
}

export function settingsPath(method: string, path: string) {
  if (path === "/api/mcp-settings" || path === "/api/model-settings") return true;
  if (method === "GET") return path === "/api/providers";
  return path === "/api/provider-login" || /^\/api\/mcp\/[\w-]{1,64}\?revision=[0-9a-f]{64}$/.test(path);
}

function authorizing(body: string) {
  try {
    return mcpChange(JSON.parse(body)).action === "authorize";
  } catch {
    return refuse(400, "Invalid connection settings.");
  }
}
export function settingsRequest(
  method: string,
  path: string,
  body: string,
  session: BrowserSession | undefined,
  peer: Peer,
) {
  if (!settingsPath(method, path)) return;
  if (!session) return refuse(403, "Open Settings from a local owner window.");
  const offer =
    method === "POST" && path === "/api/mcp-settings" && authorizing(body) ? offerListener(peer) : undefined;
  return { scope: { browser: correlation(browsers, session), ticket: offer?.ticket }, close: () => offer?.close() };
}

// The local HTTP hop uses one synthetic owner session for every peer. Carry
// per-request context by a single-use local handle, never by browser-supplied
// headers or a forwarded bearer token. Nothing is retained after the response.
function context(network: Network, peer: Peer, scope: Scope) {
  return {
    signal: network.lifetime(peer),
    owner: `${correlation(channels, peer)}:${scope.browser}`,
    listen: scope.ticket ? remoteListener(network, peer, scope.ticket) : () => refuse(400, "Missing sign-in request."),
  };
}
const requests = new Map<string, ReturnType<typeof context>>();
export function bindSettings(network: Network, peer: Peer, scope: Scope) {
  const id = randomUUID();
  requests.set(id, context(network, peer, scope));
  return { id, close: () => requests.delete(id) };
}
export function remoteSettings(request: IncomingMessage) {
  const id = request.headers["x-apple-pi-settings"];
  if (typeof id !== "string") return;
  const remote = requests.get(id);
  requests.delete(id);
  return remote ?? refuse(403, "Unknown settings request.");
}
