import type { MuxStats } from "./core/network.ts";
import { fork, spawn } from "node:child_process";
import { WebSocket } from "ws";
import { isNative } from "./layout.ts";
import { authorization, maxPayload, type PeerConfig, watch } from "./network-link.ts";
import { sshConnector } from "./network-ssh.ts";

type Start = { peer: PeerConfig; primary: string | null };
type Frame = string | Uint8Array;
type Command = { write: Frame; charge: number } | { release: number } | { close: true };
type Notice =
  | { incremental: boolean; binary: boolean }
  | { read: Frame; at: number; charge: number }
  | { rtt: number }
  | { sent: number }
  | { failure: string | null };

// One process per socket. A blocked host can't delay pongs, SSH I/O, or the
// independent bulk path. Both directions charge even empty messages against
// the IPC budget. A release is *only* a buffer receipt, never an RPC ack.
function serve({ peer, primary }: Start, notify: (event: Notice) => void) {
  const tunnel = peer.ssh && sshConnector(peer.ssh, peer.url);
  const ws = new WebSocket(peer.url, {
    headers: {
      "X-Apple-Pi-Peer": peer.id,
      Authorization: authorization(peer),
      "X-Apple-Pi-Presence": "1",
      "X-Apple-Pi-Mux": "2",
      ...(primary && { "X-Apple-Pi-Bulk": primary }),
    },
    ...(tunnel ? { createConnection: tunnel.createConnection } : { handshakeTimeout: 10000 }),
    maxPayload: primary ? 256 * 1024 : maxPayload,
    perMessageDeflate: false,
    followRedirects: false,
  });
  let failure: string | null = null;
  function fail(reason: string) {
    failure ??= reason;
    ws.terminate();
  }
  watch(ws, (rtt) => notify({ rtt }));
  const handshake = setTimeout(() => fail("handshake-timeout"), 10000);
  ws.once("upgrade", ({ headers }) => {
    const incremental = headers["x-apple-pi-presence"] === "1";
    const binary = headers["x-apple-pi-mux"] === "2";
    if (primary && (!binary || headers["x-apple-pi-bulk"] !== primary)) return fail("invalid-upgrade");
    notify({ incremental, binary });
  });
  ws.once("error", (error) => {
    if (/^Unexpected server response: (401|403)$/.test(error.message)) failure = "authentication-or-duplicate";
  });
  let pending = 0;
  ws.on("message", (bytes, binary) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const read = binary ? (bytes as Buffer) : bytes.toString();
    const charge = Math.max(1024, Buffer.byteLength(read));
    pending += charge;
    if (pending > 2 * maxPayload) return fail("receive-overflow");
    if (typeof read === "string" && read.startsWith(primary ? "^" : "!")) clearTimeout(handshake);
    notify({ read, charge, at: Date.now() });
  });
  process.on("message", (message: Command) => {
    if ("close" in message) return ws.terminate();
    if ("release" in message) pending -= message.release;
    else if (ws.readyState === WebSocket.OPEN)
      ws.send(message.write, (error) => {
        if (error) fail("write-failed");
        else notify({ sent: message.charge });
      });
  });
  process.once("disconnect", () => ws.terminate());
  ws.once("close", async () => {
    clearTimeout(handshake);
    // A peer can close while the parent is partway through a large IPC write.
    // Node may wait forever for that partial message on disconnect(). Flush
    // our final notice, reap SSH and exit without reading another command.
    const flushed = Promise.withResolvers<void>();
    if (process.connected) process.send!({ failure }, () => flushed.resolve());
    else flushed.resolve();
    await Promise.all([tunnel?.close(), flushed.promise]);
    process.exit(0);
  });
}

/** @public Also launched by the bundled native entry point. */
export function runNetworkEngine() {
  if (!process.connected) throw new Error("Network engine requires IPC.");
  process.once("message", (settings: Start) =>
    serve(settings, (event) => {
      if (process.connected)
        process.send!(event, (error: Error | null) => {
          if (error && process.connected) process.disconnect!();
        });
    }),
  );
}
if (import.meta.main && !isNative) runNetworkEngine();

function launch() {
  const { PATH, HOME, SSH_AUTH_SOCK, NODE_EXTRA_CA_CERTS, SSL_CERT_FILE, SSL_CERT_DIR, SystemRoot } = process.env;
  const options = {
    env: { PATH, HOME, SSH_AUTH_SOCK, NODE_EXTRA_CA_CERTS, SSL_CERT_FILE, SSL_CERT_DIR, SystemRoot },
    serialization: "advanced" as const,
    stdio: ["ignore", "ignore", "ignore", "ipc"] as ("ignore" | "ipc")[],
  };
  return isNative
    ? spawn(process.execPath, ["__network"], options)
    : fork(import.meta.filename, [], { ...options, execArgv: [] });
}

type Hooks = {
  upgrade(incremental: boolean, binary: boolean): void;
  message(frame: string | Buffer): void;
  lost(reason: string | null): void;
};
export type Engine = ReturnType<typeof engine>;
export function engine(start: Start, stats: MuxStats["primary"], hooks: Hooks) {
  const child = launch();
  const stopped = Promise.withResolvers<void>();
  let closing = false;
  let watchdog: NodeJS.Timeout | undefined;
  let pending = 0;
  stats.lastRttMs = null;
  function lost(reason: string | null) {
    if (closing) return;
    closing = true;
    watchdog = setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    stats.bufferedBytes = 0;
    if (reason === "receive-overflow") stats.overflows++;
    hooks.lost(reason);
  }
  function send(message: Command | Start) {
    if (!child.connected) return;
    child.send(message, (error: Error | null) => {
      if (error) child.kill();
    });
  }
  function close(reason: string | null = null) {
    if (!closing) {
      lost(reason);
      send({ close: true });
    }
    return stopped.promise;
  }
  child.once("error", () => lost("engine-error"));
  child.once("close", () => {
    lost("engine-exit");
    clearTimeout(watchdog);
    stopped.resolve();
  });
  child.on("message", (event: Notice) => {
    if (closing) return;
    if ("failure" in event) return lost(event.failure);
    if ("sent" in event) stats.bufferedBytes = pending -= event.sent;
    else if ("rtt" in event) {
      stats.lastRttMs = event.rtt;
      stats.maxRttMs = Math.max(stats.maxRttMs, event.rtt);
    } else if ("incremental" in event) hooks.upgrade(event.incremental, event.binary);
    else {
      stats.receivedFrames++;
      stats.receivedBytes += Buffer.byteLength(event.read);
      stats.maxDispatchMs = Math.max(stats.maxDispatchMs, Date.now() - event.at);
      try {
        hooks.message(
          typeof event.read === "string"
            ? event.read
            : Buffer.from(event.read.buffer, event.read.byteOffset, event.read.byteLength),
        );
        send({ release: event.charge });
      } catch {
        void close(typeof event.read === "string" && event.read.startsWith("!") ? "invalid-roster" : "invalid-frame");
      }
    }
  });
  send(start);
  return {
    close,
    stopped: stopped.promise,
    buffered: () => pending,
    write(write: string | Buffer, priority = 1) {
      if (closing) return;
      const size = Buffer.byteLength(write);
      const charge = Math.max(size, 1024);
      if ((priority >= 2 || size > 65536) && pending + charge > 1.5 * maxPayload) {
        stats.overflows++;
        throw new Error("Network peer busy.");
      }
      if (pending + charge > 2 * maxPayload) {
        stats.overflows++;
        void close("send-overflow");
        return;
      }
      stats.sentFrames++;
      stats.sentBytes += size;
      stats.bufferedBytes = pending += charge;
      send({ write, charge });
    },
  };
}
