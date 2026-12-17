import { z } from "zod";
import { muxStats, type MuxStats } from "./core/network.ts";
import { engine, type Engine } from "./network-engine.ts";
import {
  maxPayload,
  parseConfig,
  publicPeer,
  presence,
  type Member,
  sessionLength,
  type PeerConfig,
} from "./network-link.ts";
import { peerNetwork, type Attach, type Network, type Receive, type RelayStatus } from "./network-rpc.ts";
export { readNetworkConfig, type HubConfig, type PeerConfig } from "./network-link.ts";
export type { Network } from "./network-rpc.ts";

export function connectNetwork(config: PeerConfig, receive: Receive, changed?: () => void): Network {
  const settings = parseConfig(config);
  if (settings.kind !== "peer") throw new Error("Expected a peer configuration.");
  return peerNetwork(publicPeer(settings), receive, (attach) => relay(settings, attach, changed));
}

const ids = z.array(z.uuid()).max(1024);
const capabilities = z.strictObject({ binary: ids, left: ids, detached: ids, bulk: z.record(z.uuid(), z.uuid()) });
type Remote = ReturnType<Attach>;

function backoff() {
  let delay = 250;
  return {
    reset() {
      delay = 250;
    },
    next() {
      const wait = delay * (1 + Math.random() / 2);
      delay = Math.min(delay * 2, 10000);
      return wait;
    },
  };
}
function send(socket: Engine, target: string, payload: Buffer, priority: number) {
  const frame = Buffer.allocUnsafe(sessionLength + 1 + payload.length);
  frame.write(target, 0, sessionLength, "ascii");
  frame[sessionLength] = priority;
  payload.copy(frame, sessionLength + 1);
  socket.write(frame, priority);
}

// Each connection receives its own ordered capability barriers. In particular
// never infer a bulk route from a primary update: it could already be obsolete
// on the other TCP connection. Bulk addresses rotate even on a bulk-only loss.
function secondary(
  peer: PeerConfig,
  primary: string,
  stats: MuxStats,
  lookup: (session: string) => Remote | undefined,
) {
  const addresses = new Map<string, string>();
  const sources = new Map<string, string>();
  const early = new Map<string, Buffer[]>();
  let queued = 0;
  const delay = backoff();
  let retry: NodeJS.Timeout | undefined;
  let socket: Engine;
  let closed = false;
  function detach(session: string) {
    const old = addresses.get(session);
    if (!old) return;
    for (const frame of early.get(session) ?? []) queued -= Math.max(1024, frame.length);
    early.delete(session);
    sources.delete(old);
    addresses.delete(session);
    lookup(session)?.capabilities(true, false);
  }
  function enable(session: string) {
    const remote = lookup(session);
    if (!remote || !addresses.has(session)) return;
    remote.capabilities(true, true);
    for (const frame of early.get(session) ?? []) {
      queued -= Math.max(1024, frame.length);
      remote.acceptBinary(frame, true);
    }
    early.delete(session);
  }
  function update(text: string) {
    if (!text.startsWith("^")) throw new Error("Unexpected secondary control.");
    const event = capabilities.parse(JSON.parse(text.slice(1)));
    for (const session of [...event.left, ...event.detached]) detach(session);
    for (const [session, address] of Object.entries(event.bulk)) {
      if (addresses.has(session) || sources.has(address) || addresses.size >= 1024)
        throw new Error("Invalid bulk binding.");
      addresses.set(session, address);
      sources.set(address, session);
    }
    if (!addresses.has(primary)) throw new Error("Missing bulk binding.");
    stats.bulk = true;
    delay.reset();
    for (const session of Object.keys(event.bulk)) enable(session);
  }
  function message(frame: Buffer | string) {
    if (typeof frame === "string") return update(frame);
    const session = sources.get(frame.toString("utf8", 0, sessionLength));
    if (!session || session === primary) return;
    const remote = lookup(session);
    const payload = frame.subarray(sessionLength + 1);
    if (remote) return remote.acceptBinary(payload, true);
    // Secondary announcement/data may beat the authenticated primary roster.
    // Delay dispatch until *both* arrive; a departure discards the whole queue.
    queued += Math.max(1024, payload.length);
    if (queued > 8 * 1024 * 1024) throw new Error("Bulk binding backlog.");
    const pending = early.get(session) ?? [];
    pending.push(payload);
    early.set(session, pending);
  }
  function start() {
    socket = engine({ peer, primary }, stats.secondary, {
      upgrade() {},
      message,
      lost() {
        stats.bulk = false;
        for (const session of addresses.keys()) detach(session);
      },
    });
    void socket.stopped.then(() => {
      if (!closed)
        retry = setTimeout(() => {
          stats.bulkReconnects++;
          start();
        }, delay.next());
    });
  }
  start();
  return {
    enable,
    buffered: () => socket.buffered(),
    write(session: string, payload: Buffer, priority: number) {
      const target = addresses.get(session);
      if (!target || !stats.bulk) throw new Error("Bulk disconnected.");
      send(socket, target, payload, priority);
    },
    close() {
      closed = true;
      clearTimeout(retry);
      return socket.close();
    },
  };
}

function membership(peer: PeerConfig, attach: Attach, status: RelayStatus, stats: MuxStats) {
  const self = publicPeer(peer);
  const members = new Map<string, Member>();
  const remotes = new Map<string, Remote>();
  const binary = new Set<string>();
  let bulk: ReturnType<typeof secondary> | undefined;
  let own: string | undefined;
  const lookup = (session: string) => (binary.has(session) ? remotes.get(session) : undefined);
  function remove(session: string) {
    if (!members.delete(session) || session === own) throw new Error("Invalid departure.");
    binary.delete(session);
    remotes.get(session)?.disconnect();
    remotes.delete(session);
  }
  function join(socket: Engine, member: Member) {
    const { session } = member;
    if (members.has(session) || members.size >= 1024) throw new Error("Invalid session.");
    if (member.id === self.id) {
      if (own || JSON.stringify(publicPeer(member)) !== JSON.stringify(self)) throw new Error("Invalid identity.");
      own = session;
    } else
      remotes.set(
        session,
        attach({
          peer: publicPeer(member),
          maxFrameBytes: maxPayload - sessionLength,
          write: (frame) => socket.write(session + frame),
          bufferedBytes: (secondary) => (secondary ? (bulk?.buffered() ?? 0) : socket.buffered()),
          writeBinary(frame, priority, secondary) {
            if (!binary.has(session)) throw new Error("Session disconnected.");
            if (!secondary) return send(socket, session, frame, priority);
            if (!bulk) throw new Error("Bulk disconnected.");
            bulk.write(session, frame, priority);
          },
        }),
      );
    members.set(session, member);
  }
  function snapshot(socket: Engine, roster: Member[]) {
    const current = new Set(roster.map((p) => p.session));
    if (current.size !== roster.length || roster.filter((p) => p.id === self.id).length !== 1)
      throw new Error("Invalid roster.");
    for (const session of members.keys()) if (!current.has(session)) remove(session);
    for (const p of roster) {
      const previous = members.get(p.session);
      if (!previous) join(socket, p);
      else if (JSON.stringify(previous) !== JSON.stringify(p)) throw new Error("Session identity changed.");
    }
  }
  function update(socket: Engine, json: string) {
    const event = presence.parse(JSON.parse(json));
    if (Array.isArray(event)) snapshot(socket, event);
    else {
      if (!own || status.presence !== "incremental") throw new Error("Unexpected presence update.");
      for (const session of event.left) remove(session);
      for (const p of event.joined) join(socket, p);
    }
  }
  function negotiate(json: string) {
    if (!stats.binary || !own) throw new Error("Unexpected capabilities.");
    const event = capabilities.parse(JSON.parse(json));
    for (const session of event.binary) {
      if (!members.has(session)) throw new Error("Unknown session.");
      binary.add(session);
      lookup(session)?.capabilities(true, false);
      bulk?.enable(session);
    }
    if (!binary.has(own)) throw new Error("Missing capability.");
    bulk ??= secondary(peer, own, stats, lookup);
  }
  return {
    message(socket: Engine, frame: string | Buffer) {
      if (typeof frame !== "string") {
        lookup(frame.toString("utf8", 0, sessionLength))?.acceptBinary(frame.subarray(sessionLength + 1), false);
      } else if (frame.startsWith("!")) {
        update(socket, frame.slice(1));
        return !stats.binary;
      } else if (frame.startsWith("^")) {
        negotiate(frame.slice(1));
        return true;
      } else remotes.get(frame.slice(0, sessionLength))?.accept(frame.slice(sessionLength));
      return false;
    },
    async close() {
      for (const remote of remotes.values()) remote.disconnect();
      remotes.clear();
      binary.clear();
      await bulk?.close();
    },
  };
}

function relay(peer: PeerConfig, attach: Attach, changed?: () => void) {
  const stats = muxStats();
  const status: RelayStatus = {
    state: "connecting",
    transport: peer.ssh ? "ssh" : peer.url.startsWith("wss:") ? "tls" : "loopback",
    connectedAt: null,
    retryAt: null,
    lastFailure: null,
    presence: null,
    bufferedBytes: 0,
  };
  let closed = false;
  let retry: NodeJS.Timeout | undefined;
  const delay = backoff();
  let socket: Engine;
  let stopped: Promise<void>;
  function connect() {
    status.state = "connecting";
    status.retryAt = null;
    status.presence = null;
    const sessions = membership(peer, attach, status, stats);
    let cleanup: Promise<void>;
    socket = engine({ peer, primary: null }, stats.primary, {
      upgrade(incremental, binary) {
        status.presence = incremental ? "incremental" : "snapshot";
        stats.binary = binary;
      },
      message(frame) {
        if (!sessions.message(socket, frame)) return;
        delay.reset();
        status.state = "online";
        status.connectedAt ??= new Date().toISOString();
        changed?.();
      },
      lost(reason) {
        const online = status.state === "online";
        stats.binary = false;
        cleanup = sessions.close();
        status.connectedAt = null;
        if (closed) return;
        status.state = "offline";
        status.lastFailure = {
          at: new Date().toISOString(),
          reason: reason ?? (online ? "disconnected" : "connection-failed"),
        };
        if (online) changed?.();
      },
    });
    stopped = socket.stopped.then(async () => {
      await cleanup;
      if (closed) return;
      const wait = delay.next();
      status.retryAt = new Date(Date.now() + wait).toISOString();
      retry = setTimeout(() => {
        stats.reconnects++;
        connect();
      }, wait);
    });
  }
  connect();
  return {
    online: () => status.state === "online",
    status: () => ({
      ...status,
      mux: structuredClone(stats),
      bufferedBytes: stats.primary.bufferedBytes + stats.secondary.bufferedBytes,
    }),
    close() {
      closed = true;
      status.state = "closed";
      status.retryAt = null;
      clearTimeout(retry);
      void socket.close();
      return stopped;
    },
  };
}
