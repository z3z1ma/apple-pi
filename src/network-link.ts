import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { WebSocket } from "ws";
import { z } from "zod";
import type { Peer } from "./core/network.ts";

const label = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}]+$/u)
  .refine((s) => s.isWellFormed() && s === s.trim());
export const peerIdentity = { id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), owner: label, host: label, user: label };
const token = z.string().regex(/^[a-zA-Z0-9_+/=.-]{43,256}$/);
export const relayOrigin = z.string().refine((value) => {
  if (!URL.canParse(value)) return false;
  const u = new URL(value);
  return (
    [u.origin, u.origin + "/"].includes(value) &&
    (u.protocol === "wss:" || (u.protocol === "ws:" && u.hostname === "127.0.0.1"))
  );
});
const hubSchema = z.strictObject({
  kind: z.literal("hub"),
  peers: z.array(z.strictObject({ ...peerIdentity, token })).max(1024),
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
  .strictObject({ kind: z.literal("peer"), ...peerIdentity, token, url: relayOrigin, ssh: ssh.optional() })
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
const roster = z.array(z.strictObject({ ...peerIdentity, session: z.uuid() })).max(1024);
export const presence = z.union([roster, z.strictObject({ joined: roster, left: z.array(z.uuid()).max(1024) })]);
export type Member = z.infer<typeof roster>[number];

export function watch(socket: WebSocket, report: (rtt: number) => void) {
  let sent = 0;
  let alive = true;
  const timer = setInterval(() => {
    if (!alive) return socket.terminate();
    alive = false;
    sent = performance.now();
    if (socket.readyState === WebSocket.OPEN) socket.ping();
  }, 15000);
  socket.on("pong", () => {
    if (!alive) report(performance.now() - sent);
    alive = true;
  });
  socket.on("error", () => socket.terminate());
  socket.once("close", () => clearInterval(timer));
}
