// Only the local, signed-in human can open a workspace tunnel. Recheck the
// authenticated peer's owner on BOTH ends. No source browser or peer credentials
// cross this boundary; the destination issues its own local-only capability.
import { once } from "node:events";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod";
import { postSchema } from "./network-mail.ts";
import { decodeAttachment, sendAttachment } from "./attachments.ts";
import { apiTarget } from "./core/app-fetch.ts";
import { maxCanvasBody } from "./canvas-store.ts";
import { browserMediaType } from "./browser-contract.ts";
import { sharedAdvice } from "./core/network-decisions.ts";
import { liveRequest } from "./core/collaboration.ts";
import { visibilityModes, type Peer } from "./core/network.ts";
import { peerIdentity } from "./network-link.ts";
import { offlineHint } from "./network-health.ts";
import type { HostNetwork } from "./host-network.ts";
import { hostPattern } from "./peer-address.ts";
import { browserFrames, workspaceChunks } from "./network-browser-frames.ts";
import type { BrowserSession } from "./browser-contract.ts";
import { bindSettings, settingsLimit, settingsPath, settingsRequest, settingsScope } from "./network-settings.ts";
import { oauthRequest, handleOAuth } from "./network-oauth.ts";
import { ownerPage } from "./network-owner-pages.ts";
import { streamOwners } from "./network-owner-stream.ts";
import { acceptsJson, readBody, readJson, refuse, send } from "./server-http.ts";

const target = z.string().regex(new RegExp(hostPattern));
const visibility = z.strictObject({
  id: z.uuid(),
  visibility: z.enum([...visibilityModes, "default"]),
  audience: z
    .union([z.strictObject({ owner: peerIdentity.owner }), z.strictObject({ peer: z.strictObject(peerIdentity) })])
    .optional(),
});
const message = postSchema.extend({ peer: target });
const workspace = z.strictObject({
  method: z.enum(["GET", "POST"]),
  path: z.string().max(32768),
  json: z.boolean(),
  body: z.string(),
  settings: settingsScope.optional(),
});
const responseFields = ["content-type", "content-disposition", "x-revision", "x-request-sha256", "x-wire-sha256"];
const head = z.strictObject({ status: z.int().min(200).max(599), headers: z.record(z.string(), z.string()) });
const maxBody = 20 * 1024 * 1024;

function localPath(origin: string, { path, method, settings }: z.infer<typeof workspace>) {
  const url = new URL(path, origin);
  if (url.origin !== origin || !url.pathname.startsWith("/api/") || url.pathname + url.search !== path)
    throw new Error("Invalid workspace path.");
  if (settings) {
    if (!settingsPath(method, path)) throw new Error("Invalid settings path.");
    return url;
  }
  checkWorkspacePath(url, method);
  return url;
}

function checkWorkspacePath(url: URL, method: string) {
  // No further tunnels. Code-room participation is bound to the authenticated caller below.
  if (
    url.pathname.startsWith("/api/network") &&
    ![
      "/api/network",
      "/api/network/share",
      "/api/network/live-local",
      "/api/network/code-room",
      "/api/network/canvas-room",
    ].includes(url.pathname)
  )
    throw new Error("Nested network routing is disabled.");
  const target = apiTarget(url.pathname);
  if (/^\/api\/(devices|supervisor|mcp)/.test(target)) throw new Error("This API is local only.");
  if (["/api/providers", "/api/provider-login", "/api/model-settings"].includes(target))
    throw new Error("Provider login is local only.");
  if (method !== "GET" && url.pathname === "/api/session") throw new Error("Session exchange is local only.");
}

function browserStream(method: string, path: string) {
  return method === "GET" && /^\/api\/browsers\/[^/]+\/stream$/.test(path.split("?", 1)[0]!);
}

function loopback(
  url: URL,
  input: z.infer<typeof workspace>,
  token: string,
  signal: AbortSignal,
  packed: boolean,
  from: Peer,
  handle?: string,
) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = httpRequest(
      url,
      {
        method: input.method,
        agent: false,
        signal,
        headers: {
          authorization: `Bearer ${token}`,
          ...(handle && { "x-apple-pi-settings": handle }),
          "x-apple-pi-room-source": from.id,
          accept: packed ? browserMediaType : input.json ? "application/json" : "*/*",
          "content-type": "application/json",
        },
      },
      resolve,
    );
    request.on("error", reject);
    request.end(input.method === "POST" ? input.body : undefined);
  });
}

export function ownerApi(origin: string, token: string, connection: HostNetwork) {
  return async function* serve(input: unknown, signal: AbortSignal, binary = false, from: Peer) {
    const network = connection.network();
    const oauth = oauthRequest.safeParse(input);
    if (oauth.success) return yield* handleOAuth(network, from, oauth.data, signal);
    const parsed = workspace.safeParse(input);
    if (!parsed.success) throw new Error("Invalid workspace request.");
    const url = localPath(origin, parsed.data);
    if (url.pathname === "/api/network") url.searchParams.set("local", "1");
    const media = browserStream(parsed.data.method, url.pathname);
    const handle = parsed.data.settings && bindSettings(network, from, parsed.data.settings);
    const response = await loopback(url, parsed.data, token, signal, media && binary, from, handle?.id).finally(() =>
      handle?.close(),
    );
    try {
      const headers = Object.fromEntries(
        responseFields.flatMap((key) =>
          typeof response.headers[key] === "string" ? [[key, response.headers[key]]] : [],
        ),
      );
      yield JSON.stringify({ status: response.statusCode, headers });
      const body: AsyncIterable<Buffer> =
        media && response.statusCode === 200
          ? browserFrames(response, headers["content-type"] === browserMediaType)
          : response;
      yield* workspaceChunks(body, binary);
    } finally {
      response.destroy();
    }
  };
}

function writeHead(response: ServerResponse, chunk: string | Buffer) {
  if (typeof chunk !== "string") throw new Error("Expected a workspace response header.");
  const { status, headers } = head.parse(JSON.parse(chunk));
  for (const key of responseFields) if (headers[key]) response.setHeader(key, headers[key]);
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("content-security-policy", "sandbox; default-src 'none'");
  response.writeHead(status === 401 ? 502 : status);
  response.flushHeaders();
}

function readPreview(page: ReturnType<typeof ownerPage>, response: ServerResponse) {
  if (!page) return refuse(400, "Expected a record window.");
  return page.preview(response);
}

function workspaceBody(request: IncomingMessage, path: string) {
  return request.method === "POST" ? readBody(request, settingsLimit(path) ?? maxBody) : "";
}

async function tunnel(
  connection: HostNetwork,
  peer: string,
  path: string,
  request: IncomingMessage,
  response: ServerResponse,
  session: BrowserSession | undefined,
) {
  const method = request.method;
  if (method !== "GET" && method !== "POST") return refuse(405, "Expected GET or POST.");
  const controller = new AbortController();
  response.once("close", () => controller.abort());
  const body = await workspaceBody(request, path);
  const network = connection.network();
  const remote = network.peers().find((p) => p.id === peer);
  if (!remote) return refuse(503, "The remote workspace is offline.");
  if (remote.owner !== network.self.owner) return refuse(403, "Only the owner can open this workspace.");
  const page = ownerPage(network, remote, method, path);
  if (request.headers["x-apple-pi-preview"] === "1") return readPreview(page, response);
  const settings = settingsRequest(method, path, body, session, remote);
  const call = {
    kind: "owner",
    body: { method, path, json: acceptsJson(request), body, settings: settings?.scope },
  };
  // The legacy request shape is strict: convey packed-media opt-in through the
  // negotiated RPC mode, not a new field that would break mixed versions.
  const binary = request.headers.accept === browserMediaType || !browserStream(method, path);
  const stream =
    binary && network.requestBytes
      ? network.requestBytes(peer, call, controller.signal)
      : network.request(peer, call, controller.signal);
  return pipeWorkspace(stream, response, controller.signal, page).finally(() => settings?.close());
}
function writeChunk(response: ServerResponse, chunk: string | Buffer, page: ReturnType<typeof ownerPage>) {
  const bytes = typeof chunk === "string" ? Buffer.from(chunk, "base64") : chunk;
  page?.append(bytes);
  return response.write(bytes);
}
function completePage(response: ServerResponse, signal: AbortSignal) {
  return response.statusCode === 200 && !signal.aborted && response.getHeader("content-type") === "application/json";
}
async function pipeWorkspace(
  stream: AsyncIterable<string | Buffer>,
  response: ServerResponse,
  signal: AbortSignal,
  page: ReturnType<typeof ownerPage>,
) {
  try {
    for await (const chunk of stream) {
      if (!response.headersSent) writeHead(response, chunk);
      else if (!writeChunk(response, chunk, page)) await once(response, "drain", { signal });
    }
    if (!response.headersSent) throw new Error("Missing workspace response.");
    page?.finish(completePage(response, signal));
    response.end();
  } catch {
    page?.finish(false);
    if (response.headersSent) {
      response.destroy();
      return;
    }
    refuse(502, "Remote workspace disconnected. Check the destination before repeating a change.");
  }
}

function cursor(url: URL, key: string) {
  const value = url.searchParams.get(key);
  if (value === null) return;
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) return refuse(400, "Invalid transcript cursor.");
  return Number(value);
}
async function live(connection: HostNetwork, request: IncomingMessage, local: boolean) {
  const schema = z.strictObject({ peer: local ? z.null() : z.strictObject(peerIdentity), body: liveRequest });
  const { peer, body } = schema.parse(await readJson(request, 128 * 1024));
  try {
    return await connection.mail.collaborate(peer, body);
  } catch {
    return refuse(409, "Shared conversation unavailable or changed.");
  }
}
// A workspace opened from A on B may participate as B in sessions offered by A.
// The owner tunnel constructs its own headers; no client-selected onward target.
async function directory(connection: HostNetwork, url: URL, source: string | undefined) {
  const local = url.searchParams.has("local");
  function visible<T extends { host: Peer }>(rooms: T[]) {
    return source ? rooms.filter((room) => room.host.id === source && "access" in room) : local ? [] : rooms;
  }
  return {
    ...(await connection.mail.browserDirectory(local)),
    codeRooms: visible(connection.rooms.list()),
    canvasRooms: visible(connection.canvases.list()),
    ...(source && { codeRoomSource: source }),
    sharing: connection.mail.sharing(),
    relayIssue: offlineHint(connection.network()),
  };
}
async function resource(connection: HostNetwork | undefined, url: URL, request: IncomingMessage) {
  const route = `${request.method} ${url.pathname}`;
  const source = peerIdentity.id.optional().parse(request.headers["x-apple-pi-room-source"]);
  if (route === "GET /api/network") return connection ? directory(connection, url, source) : null;
  if (!connection) return refuse(404, "Standalone Apple Pi.");
  if (route === "POST /api/network/live-local") return live(connection, request, true);
  if (route === "POST /api/network/live") return live(connection, request, false);
  if (route === "POST /api/network/canvas-room")
    return connection.canvases.browser(await readJson(request, maxCanvasBody), source);
  if (route === "POST /api/network/code-room")
    return connection.rooms.browser(await readJson(request, 1024 * 1024), source);
  if (request.method === "POST") return writeRemote(connection, request, route);
  return readRemote(connection, url, route);
}
async function writeRemote(connection: HostNetwork, request: IncomingMessage, route: string) {
  if (route === "POST /api/network/perspectives")
    return connection.perspectives.browser(await readJson(request, 1024 * 1024));
  if (route === "POST /api/network/share") {
    const { id, visibility: access, audience } = visibility.parse(await readJson(request, 8192));
    connection.mail.share(id, access, audience);
    return {};
  }
  if (route === "POST /api/network/decisions") {
    const { peer, ...advice } = sharedAdvice
      .extend({ peer: target.nullable() })
      .parse(await readJson(request, 1024 * 1024));
    try {
      const contribution =
        peer === null
          ? connection.decisions.reply(advice)
          : await connection.decisions.contribute(connection.mail.routes.host(peer), advice);
      return { contribution };
    } catch {
      return refuse(409, "Advice not confirmed. Refresh this decision or retry the same contribution.");
    }
  }
  if (route === "POST /api/network/send") {
    const input = message.parse(await readJson(request, 128 * 1024));
    return connection.mail.post({ ...input, peer: connection.mail.routes.host(input.peer) });
  }
  return refuse(404, "Unknown network route.");
}
function readRemote(connection: HostNetwork, url: URL, route: string) {
  const peer = connection.mail.routes.host(target.parse(url.searchParams.get("peer")));
  const id = z.uuid().parse(url.searchParams.get("id"));
  if (route === "GET /api/network/orbit") return connection.mail.orbit(peer, id);
  if (route === "GET /api/network/decisions") return connection.decisions.list(peer, id);
  if (route === "GET /api/network/transcript")
    return connection.mail.transcript(peer, id, cursor(url, "after"), cursor(url, "before"));
  return refuse(404, "Unknown network route.");
}

async function readCopy(connection: HostNetwork, url: URL, response: ServerResponse) {
  const peer = connection.mail.routes.host(target.parse(url.searchParams.get("peer")));
  const id = z.uuid().parse(url.searchParams.get("id"));
  const attachment = z.uuid().parse(url.searchParams.get("attachment"));
  const seq = cursor(url, "seq"),
    contribution = cursor(url, "contribution");
  if ((seq === undefined) === (contribution === undefined)) return refuse(400, "Choose one publication.");
  try {
    const copy =
      seq === undefined
        ? await connection.decisions.attachment(peer, id, contribution!, attachment)
        : await connection.mail.attachment(peer, id, seq, attachment);
    sendAttachment(response, decodeAttachment(copy));
  } catch {
    return refuse(404, "Shared file unavailable. Refresh to check access.");
  }
}

export async function networkBrowser(
  connection: HostNetwork | undefined,
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
  session: BrowserSession | undefined,
) {
  if (connection && url.pathname === "/api/network/attachment" && request.method === "GET")
    return readCopy(connection, url, response);
  if (connection && url.pathname === "/api/network/owners" && request.method === "GET") {
    const network = connection.network();
    if (url.search === "?mine=1") {
      // A large roster can exceed the HTTP request-line limit. Derive the
      // bound from live authenticated channels rather than client input.
      const mine = network
        .peers()
        .filter((p) => p.owner === network.self.owner)
        .map((p) => p.id);
      return streamOwners(network, mine, response);
    }
    const peers = z
      .array(target)
      .min(1)
      .max(64)
      .parse([...new Set(url.searchParams.getAll("peer"))]);
    return streamOwners(network, [...new Set(peers.map(connection.mail.routes.host))], response);
  }
  const route = /^\/api\/network\/owner\/([^/]+)(\/api\/.*)$/.exec(url.pathname);
  if (route && connection)
    return tunnel(
      connection,
      connection.mail.routes.host(decodeURIComponent(route[1]!)),
      route[2]! + url.search,
      request,
      response,
      session,
    );
  const value = await resource(connection, url, request);
  send(response, 200, "application/json", JSON.stringify(value));
}
