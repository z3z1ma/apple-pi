import { WebSocket } from "ws";
import {
  authorization,
  maxPayload,
  parseConfig,
  publicPeer,
  presence,
  type Member,
  sessionLength,
  watch,
  write,
  type PeerConfig,
} from "./network-link.ts";
import { sshConnector } from "./network-ssh.ts";
import { peerNetwork, type Attach, type Network, type Receive, type RelayStatus } from "./network-rpc.ts";
export { readNetworkConfig, type HubConfig, type PeerConfig } from "./network-link.ts";

export type { Network } from "./network-rpc.ts";

export function connectNetwork(config: PeerConfig, receive: Receive, changed?: () => void): Network {
  const settings = parseConfig(config);
  if (settings.kind !== "peer") throw new Error("Expected a peer configuration.");
  return peerNetwork(publicPeer(settings), receive, (attach) => relay(settings, attach, changed));
}

function relay(settings: PeerConfig, attach: Attach, changed?: () => void) {
  const { url, ssh } = settings;
  const bearer = authorization(settings);
  const self = publicPeer(settings);
  const remotes = new Map<string, ReturnType<Attach>>();
  let online = false;
  let closed = false;
  let socket: WebSocket;
  let retry: NodeJS.Timeout | undefined;
  let delay = 250;
  const stopped = Promise.withResolvers<void>();

  const members = new Map<string, Member>();
  const status: RelayStatus = {
    state: "connecting",
    transport: ssh ? "ssh" : url.startsWith("wss:") ? "tls" : "loopback",
    connectedAt: null,
    retryAt: null,
    lastFailure: null,
    presence: null,
    bufferedBytes: 0,
  };

  function remove(session: string) {
    const member = members.get(session);
    if (!member || member.id === self.id) throw new Error("Invalid departure.");
    members.delete(session);
    remotes.get(session)?.disconnect();
    remotes.delete(session);
  }

  function join(ws: WebSocket, p: Member) {
    if (members.has(p.session) || members.size >= 1024) throw new Error("Invalid session.");
    if (p.id === self.id) {
      if (online || JSON.stringify(publicPeer(p)) !== JSON.stringify(self)) throw new Error("Invalid identity.");
    } else {
      remotes.set(
        p.session,
        attach({
          peer: publicPeer(p),
          maxFrameBytes: maxPayload - sessionLength,
          write: (frame) => write(ws, p.session + frame),
        }),
      );
    }
    members.set(p.session, p);
  }

  function snapshot(ws: WebSocket, roster: Member[]) {
    const current = new Set(roster.map((p) => p.session));
    if (current.size !== roster.length || roster.filter((p) => p.id === self.id).length !== 1)
      throw new Error("Invalid roster.");
    for (const session of members.keys()) if (!current.has(session)) remove(session);
    for (const p of roster) {
      const previous = members.get(p.session);
      if (!previous) join(ws, p);
      else if (JSON.stringify(previous) !== JSON.stringify(p)) throw new Error("Session identity changed.");
    }
  }

  function update(ws: WebSocket, json: string) {
    const event = presence.parse(JSON.parse(json));
    if (Array.isArray(event)) snapshot(ws, event);
    else {
      if (!online || status.presence !== "incremental") throw new Error("Unexpected presence update.");
      for (const session of event.left) remove(session);
      for (const p of event.joined) join(ws, p);
    }
    delay = 250;
    online = true;
    status.state = "online";
    status.connectedAt ??= new Date().toISOString();
  }

  function disconnect() {
    const notify = online && !closed;
    online = false;
    for (const remote of remotes.values()) remote.disconnect();
    remotes.clear();
    members.clear();
    status.state = closed ? "closed" : "offline";
    status.connectedAt = null;
    status.retryAt = null;
    if (notify) changed?.();
  }

  function connect() {
    retry = undefined;
    status.state = "connecting";
    status.retryAt = null;
    status.presence = null;
    const tunnel = ssh && sshConnector(ssh, url);
    const ws = new WebSocket(url, {
      headers: { "X-Apple-Pi-Peer": self.id, Authorization: bearer, "X-Apple-Pi-Presence": "1" },
      // Pipes do not implement socket timeouts. The roster deadline below
      // also bounds SSH startup and the HTTP upgrade.
      ...(tunnel ? { createConnection: tunnel.createConnection } : { handshakeTimeout: 10000 }),
      maxPayload,
      perMessageDeflate: false,
      followRedirects: false,
    });
    socket = ws;
    watch(ws);
    let failure: string | undefined;
    ws.once("upgrade", (response) => {
      status.presence = response.headers["x-apple-pi-presence"] === "1" ? "incremental" : "snapshot";
    });
    ws.once("error", (error) => {
      // Never retain the server's response body, raw socket errors, paths or credentials.
      if (/^Unexpected server response: (401|403)$/.test(error.message)) failure = "authentication-or-duplicate";
    });
    const handshake = setTimeout(() => {
      failure = "handshake-timeout";
      ws.terminate();
    }, 10000);
    ws.on("message", (bytes) => {
      if (closed) return;
      const text = bytes.toString();
      if (text.startsWith("!")) {
        try {
          update(ws, text.slice(1));
          clearTimeout(handshake);
        } catch {
          failure = "invalid-roster";
          return ws.terminate();
        }
        changed?.();
      } else remotes.get(text.slice(0, sessionLength))?.accept(text.slice(sessionLength));
    });
    ws.once("close", async () => {
      clearTimeout(handshake);
      if (!closed)
        status.lastFailure = {
          at: new Date().toISOString(),
          reason: failure ?? (online ? "disconnected" : "connection-failed"),
        };
      disconnect();
      await tunnel?.close();
      if (closed) return stopped.resolve();
      const wait = delay + (Math.random() * delay) / 2;
      status.retryAt = new Date(Date.now() + wait).toISOString();
      retry = setTimeout(connect, wait);
      delay = Math.min(delay * 2, 10000);
    });
  }
  connect();
  return {
    online: () => online,
    status: () => ({ ...status, bufferedBytes: socket.bufferedAmount }),
    close() {
      closed = true;
      clearTimeout(retry);
      disconnect();
      if (retry) stopped.resolve();
      else socket.terminate();
      return stopped.promise;
    },
  };
}
