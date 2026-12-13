import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { isAbsolute } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import type { Peer } from "./core/network.ts";

const label = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}]+$/u)
  .refine((s) => s === s.trim());
const identity = { id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), owner: label, host: label, user: label };
const token = z.string().regex(/^[a-zA-Z0-9_+/=.-]{43,256}$/);
const url = z.string().refine((value) => {
  if (!URL.canParse(value)) return false;
  const u = new URL(value);
  return (
    [u.origin, u.origin + "/"].includes(value) &&
    (u.protocol === "wss:" || (u.protocol === "ws:" && u.hostname === "127.0.0.1"))
  );
});
const hubSchema = z.strictObject({
  kind: z.literal("hub"),
  peers: z
    .array(z.strictObject({ ...identity, token }))
    .min(1)
    .max(1024),
});
const ssh = z.strictObject({
  host: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,252}$/),
  config: z
    .string()
    .max(4096)
    .regex(/^[^\p{Cc}]+$/u)
    .refine(isAbsolute)
    .optional(),
});
const peerSchema = z
  .strictObject({ kind: z.literal("peer"), ...identity, token, url, ssh: ssh.optional() })
  .refine((peer) => !peer.ssh || /^ws:\/\/127\.0\.0\.1(?::[1-9]\d*)?\/?$/.test(peer.url));
export type HubConfig = z.infer<typeof hubSchema>;
export type PeerConfig = z.infer<typeof peerSchema>;

export function parseConfig(input: unknown): HubConfig | PeerConfig {
  const parsed = z.discriminatedUnion("kind", [hubSchema, peerSchema]).safeParse(input);
  if (!parsed.success)
    throw new Error("Invalid network configuration. Check role, peer identity, token and secure WebSocket origin.");
  const config = parsed.data;
  if (config.kind === "hub") {
    const machines = config.peers.map((p) => JSON.stringify([p.host, p.user]));
    if (new Set(machines).size !== machines.length) throw new Error("Repeated network host and user.");
    for (const field of ["id", "token"] as const) {
      if (new Set(config.peers.map((p) => p[field])).size !== config.peers.length)
        throw new Error(`Repeated network peer ${field}.`);
    }
  }
  return config;
}

export function readNetworkConfig(path: string) {
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("Cannot read network configuration JSON.");
  }
  return parseConfig(input);
}

export function publicPeer({ id, owner, host, user }: Peer): Peer {
  return Object.freeze({ id, owner, host, user });
}

// Bind the bearer to the entire identity. Even an accidental mismatch in owner
// must fail before this connection becomes visible or receives any traffic.
export function authorization(peer: Peer & { token: string }) {
  const key = JSON.stringify([publicPeer(peer), peer.token]);
  return `Bearer ${createHash("sha256").update(key).digest("base64url")}`;
}

export const maxPayload = 32 * 1024 * 1024;
export const sessionLength = 36;
export const rosterSchema = z.array(z.strictObject({ ...identity, session: z.uuid() })).max(1024);

// Bound the socket queue independently of stream flow control. Never silently
// drop a frame: end the overloaded link so both ends tear down its streams.
export function write(socket: WebSocket, text: string) {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount + Buffer.byteLength(text) > 2 * maxPayload) return socket.terminate();
  socket.send(text, (err) => {
    if (err) socket.terminate();
  });
}

export function watch(socket: WebSocket) {
  let alive = true;
  const timer = setInterval(() => {
    if (!alive) return socket.terminate();
    alive = false;
    if (socket.readyState === WebSocket.OPEN) socket.ping();
  }, 15000);
  socket.on("pong", () => {
    alive = true;
  });
  socket.on("error", () => socket.terminate());
  socket.once("close", () => clearInterval(timer));
}

interface Link {
  socket: WebSocket;
  peer: Peer;
  session: string;
}

function authenticate(req: IncomingMessage, peers: Map<string, Peer & { token: string }>) {
  const id = req.headers["x-apple-pi-peer"];
  if (typeof id !== "string" || req.headers.origin !== undefined) return;
  const peer = peers.get(id);
  if (!peer) return;
  const expected = Buffer.from(authorization(peer));
  const provided = Buffer.from(req.headers.authorization ?? "");
  return provided.length === expected.length && timingSafeEqual(provided, expected) ? publicPeer(peer) : undefined;
}

// The hub understands only live sessions. A data frame starts with the target
// session UUID; replace it with the authenticated source, never forward a
// claimed identity. Reconnecting rotates the UUID, fencing off stale traffic.
export async function serveHub(config: HubConfig, port: number) {
  const settings = parseConfig(config);
  if (settings.kind !== "hub") throw new Error("Expected a hub configuration.");
  const peers = new Map(settings.peers.map((p) => [p.id, p]));
  const links = new Map<string, Link>();
  const authenticated = new WeakMap<IncomingMessage, Peer>();
  const http = createServer({ headersTimeout: 10000 }, (_req, res) =>
    res.writeHead(426, { Connection: "close" }).end(),
  );
  const server = new WebSocketServer({
    server: http,
    path: "/",
    maxPayload,
    perMessageDeflate: false,
    verifyClient: ({ req }: { req: IncomingMessage }) => {
      const peer = authenticate(req, peers);
      if (!peer || links.values().some((link) => link.peer.id === peer.id)) return false;
      authenticated.set(req, peer);
      return true;
    },
  });
  let closing: Promise<void> | undefined;
  function announce() {
    if (closing) return;
    const roster = "!" + JSON.stringify(Array.from(links.values(), ({ peer, session }) => ({ ...peer, session })));
    for (const { socket } of links.values()) write(socket, roster);
  }
  server.on("connection", (socket, req) => {
    const peer = authenticated.get(req);
    if (!peer) return socket.terminate();
    watch(socket);
    const session = randomUUID();
    links.set(session, { socket, peer, session });
    announce();
    socket.on("message", (bytes, binary) => {
      if (binary) return socket.terminate();
      const text = bytes.toString();
      const target = links.get(text.slice(0, sessionLength));
      if (target && target.socket !== socket) write(target.socket, session + text.slice(sessionLength));
    });
    socket.once("close", () => {
      links.delete(session);
      announce();
    });
  });
  http.listen(port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Cannot bind network hub.");
  return {
    url: `ws://127.0.0.1:${address.port}`,
    close() {
      return (closing ??= new Promise<void>((resolve) => {
        server.close();
        http.close(() => resolve());
        http.closeAllConnections();
        for (const link of links.values()) link.socket.terminate();
      }));
    },
  };
}
