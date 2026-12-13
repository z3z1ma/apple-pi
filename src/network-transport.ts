import { WebSocket } from "ws";
import {
  authorization,
  maxPayload,
  parseConfig,
  publicPeer,
  rosterSchema,
  sessionLength,
  watch,
  write,
  type PeerConfig,
} from "./network-link.ts";
import { sshConnector } from "./network-ssh.ts";
import { peerNetwork, type Attach, type Network, type Receive } from "./network-rpc.ts";
export { serveHub, readNetworkConfig, type HubConfig, type PeerConfig } from "./network-link.ts";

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

  function update(ws: WebSocket, json: string) {
    const roster = rosterSchema.parse(JSON.parse(json));
    const member = roster.find((p) => p.id === self.id);
    if (!member || JSON.stringify(publicPeer(member)) !== JSON.stringify(self)) throw new Error("Invalid roster.");
    const current = new Set(roster.map((p) => p.session));
    for (const [session, remote] of remotes) {
      if (!current.has(session)) {
        remotes.delete(session);
        remote.disconnect();
      }
    }
    for (const p of roster) {
      if (p.id !== self.id && !remotes.has(p.session)) {
        remotes.set(
          p.session,
          attach({
            peer: publicPeer(p),
            maxFrameBytes: maxPayload - sessionLength,
            write: (frame) => write(ws, p.session + frame),
          }),
        );
      }
    }
    delay = 250;
    online = true;
  }

  function disconnect() {
    const notify = online && !closed;
    online = false;
    for (const remote of remotes.values()) remote.disconnect();
    remotes.clear();
    if (notify) changed?.();
  }

  function connect() {
    retry = undefined;
    const tunnel = ssh && sshConnector(ssh, url);
    const ws = new WebSocket(url, {
      headers: { "X-Apple-Pi-Peer": self.id, Authorization: bearer },
      // Pipes do not implement socket timeouts. The roster deadline below
      // also bounds SSH startup and the HTTP upgrade.
      ...(tunnel ? { createConnection: tunnel.createConnection } : { handshakeTimeout: 10000 }),
      maxPayload,
      perMessageDeflate: false,
      followRedirects: false,
    });
    socket = ws;
    watch(ws);
    const handshake = setTimeout(() => ws.terminate(), 10000);
    ws.on("message", (bytes) => {
      if (closed) return;
      const text = bytes.toString();
      if (text.startsWith("!")) {
        try {
          update(ws, text.slice(1));
          clearTimeout(handshake);
        } catch {
          return ws.terminate();
        }
        changed?.();
      } else remotes.get(text.slice(0, sessionLength))?.accept(text.slice(sessionLength));
    });
    ws.once("close", async () => {
      clearTimeout(handshake);
      disconnect();
      await tunnel?.close();
      if (closed) return stopped.resolve();
      retry = setTimeout(connect, delay + (Math.random() * delay) / 2);
      delay = Math.min(delay * 2, 10000);
    });
  }
  connect();
  return {
    online: () => online,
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
