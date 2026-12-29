import { randomUUID } from "node:crypto";
import { z } from "zod";
import { multiplex } from "./network-mux.ts";
import { Scheduler } from "./network-schedule.ts";
import type { Peer } from "./core/network.ts";

// Distinguish an explicit peer response from a lost connection or receipt.
export class RemoteRefusal extends Error {}

export type Receive = (
  from: Peer,
  request: unknown,
  signal: AbortSignal,
  binary?: boolean,
) => AsyncIterable<string | Buffer>;

export interface RelayStatus {
  mux?: import("./core/network.ts").MuxStats;
  state: "connecting" | "online" | "offline" | "closed";
  transport: "ssh" | "tls" | "loopback";
  presence: "incremental" | "snapshot" | null;
  lastFailure: { at: string; reason: string } | null;
  retryAt: string | null;
  connectedAt: string | null;
  bufferedBytes: number;
}

export interface Network {
  self: Peer;
  peers(): Peer[];
  // Unlike an individual RPC, interactive sign-in spans multiple requests.
  lifetime(peer: Peer): AbortSignal;
  peer?(id: string): Peer | undefined;
  online(): boolean;
  diagnostics?(): {
    relay: RelayStatus | undefined;
    sessions: Map<string, ReturnType<ReturnType<typeof channel>["status"]>>;
  };
  request(to: string, request: unknown, signal?: AbortSignal): AsyncIterable<string>;
  requestBytes?(to: string, request: unknown, signal?: AbortSignal): AsyncIterable<string | Buffer>;
  close(): Promise<void>;
}

// Transport boundary: one authenticated, ordered, duplex stream per peer
// session. The adapter supplies identity (never taken from a frame), delivers
// frames to accept, and calls disconnect on loss, overload or shutdown. A new
// session always gets a fresh stream; the old one can never resume or replay.
export interface PeerStream {
  writeBinary?(frame: Buffer, priority: number, bulk: boolean): void;
  bufferedBytes?(bulk: boolean): number;
  peer: Peer;
  maxFrameBytes: number;
  write(frame: string): void;
}
export type Attach = (stream: PeerStream) => {
  accept(frame: string): void;
  disconnect(): void;
  acceptBinary(frame: Buffer, bulk: boolean): void;
  capabilities(binary: boolean, bulk: boolean): void;
};

export function peerNetwork(
  self: Peer,
  receive: Receive,
  connect: (attach: Attach) => Pick<Network, "online" | "close"> & { status?(): RelayStatus },
): Network {
  const scheduler = new Scheduler();
  const sessions = new Map<string, ReturnType<typeof channel>>();
  const link = connect((stream) => {
    const { id } = stream.peer;
    if (id === self.id || sessions.has(id)) throw new Error("Ambiguous network peer.");
    // A bounded error reply must fit even with JSON escaping.
    if (!Number.isSafeInteger(stream.maxFrameBytes) || stream.maxFrameBytes < 4096)
      throw new Error("Invalid frame limit.");
    const session = channel(stream, receive, scheduler);
    sessions.set(id, session);
    return {
      accept: session.accept,
      acceptBinary: session.acceptBinary,
      capabilities: session.capabilities,
      disconnect() {
        if (sessions.get(id) !== session) return;
        sessions.delete(id);
        session.disconnect();
      },
    };
  });
  return {
    self,
    online: () => link.online(),
    diagnostics: () => ({
      relay: link.status?.(),
      sessions: new Map(Array.from(sessions, ([id, session]) => [id, session.status()])),
    }),
    close: () => link.close(),
    peer: (id) => sessions.get(id)?.peer,
    lifetime(peer) {
      const channel = sessions.get(peer.id);
      return channel?.peer === peer ? channel.signal : AbortSignal.abort();
    },
    peers: () => Array.from(sessions.values(), (r) => r.peer),
    async *requestBytes(to, body, signal) {
      const remote = sessions.get(to);
      if (!remote) throw new Error(`Network peer ${to} is offline.`);
      yield* remote.requestBytes(body, signal);
    },
    async *request(to, body, signal) {
      const remote = sessions.get(to);
      if (!remote) throw new Error(`Network peer ${to} is offline.`);
      yield* remote.request(body, signal);
    },
  };
}

// New peers advertise the wire version in requests and successful replies.
// Earlier peers ignore extra keys and send no version (compatible baseline).
const version = 1;
const maxCalls = 64;
const windowSize = 8;
const windowBytes = 256 * 1024;
const id = z.uuid();
const frameSchema = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("open"), version: z.int().optional(), body: z.unknown().optional() }),
  z.object({ id, type: z.literal("data"), text: z.string() }),
  z.object({ id, type: z.enum(["ack", "cancel"]) }),
  z.object({ id, type: z.literal("end"), version: z.int().optional() }),
  z.object({ id, type: z.literal("error"), message: z.string().max(512) }),
]);
type Frame = z.infer<typeof frameSchema>;

// A consumer releases credit only when it resumes after a yield. Queues never
// grow with the length of the stream, and one paused call cannot stall others.
class Producer {
  controller = new AbortController();
  sizes: number[] = [];
  bytes = 0;
  wake?: () => void;
  ack() {
    this.bytes -= this.sizes.shift() ?? 0;
    this.wake?.();
  }
  cancel() {
    this.controller.abort();
    this.wake?.();
  }
  async stream(source: AsyncIterable<string | Buffer>, write: (text: string) => number) {
    for await (const text of source) {
      if (this.controller.signal.aborted) break;
      await this.sent(write(typeof text === "string" ? text : text.toString("base64")));
      if (this.controller.signal.aborted) break;
    }
  }
  async sent(size: number) {
    this.sizes.push(size);
    this.bytes += size;
    while (!this.controller.signal.aborted && (this.sizes.length >= windowSize || this.bytes >= windowBytes)) {
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}

class Consumer {
  queue: string[] = [];
  ended = false;
  error?: Error;
  wake?: () => void;
  finish(error?: Error) {
    this.ended = true;
    if (error) this.error = error;
    this.wake?.();
  }
  async *read(take: (size: number) => void, ack: () => void) {
    while (true) {
      const text = this.queue.shift();
      if (text !== undefined) {
        take(Buffer.byteLength(text));
        yield text;
        if (!this.ended) ack();
      } else if (this.error) throw this.error;
      else if (this.ended) return;
      else
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
    }
  }
}

// Each side has its own request namespace, scoped to one authenticated remote
// session. No peer can acknowledge, satisfy or cancel another peer's request.
function channel(stream: PeerStream, receive: Receive, scheduler: Scheduler) {
  const { peer, maxFrameBytes } = stream;
  const outgoing = new Map<string, Consumer>();
  const incoming = new Map<string, Producer>();
  const lifetime = new AbortController();
  let connected = true;
  let incomingBytes = 0;
  let queuedBytes = 0;
  const connectedAt = new Date().toISOString();
  let lastSuccessfulRequest: string | null = null;
  let protocol: number | "legacy" | null = null;
  function compatible(value: number | undefined) {
    protocol = value ?? "legacy";
    return value === undefined || value === version;
  }
  const mux = multiplex(stream, receive, scheduler, RemoteRefusal, (success) => {
    protocol = version;
    if (success) lastSuccessfulRequest = new Date().toISOString();
  });
  function status() {
    const stats = mux.status();
    return {
      connectedAt,
      lastSuccessfulRequest,
      protocol,
      compatible: protocol === null ? null : protocol === version || protocol === "legacy",
      ...stats,
      incoming: incoming.size + stats.incoming,
      outgoing: outgoing.size + stats.outgoing,
      queuedBytes: queuedBytes + stats.queuedBytes,
    };
  }

  function send(frame: Frame) {
    const json = JSON.stringify(frame);
    const bytes = Buffer.byteLength(json);
    if (bytes > maxFrameBytes) throw new Error("Network frame too large.");
    if (connected) stream.write(json);
    return bytes;
  }

  async function respond(call: string, body: unknown, size: number, remoteVersion?: number) {
    if (!compatible(remoteVersion)) {
      send({ id: call, type: "error", message: "Incompatible network protocol." });
      return;
    }
    if (incoming.has(call)) return;
    if (incoming.size >= maxCalls || incomingBytes + size > 2 * maxFrameBytes) {
      send({ id: call, type: "error", message: "Network peer busy." });
      return;
    }
    const producer = new Producer();
    const { signal } = producer.controller;
    incoming.set(call, producer);
    incomingBytes += size;
    try {
      await producer.stream(receive(peer, body, signal), (text) => send({ id: call, type: "data", text }));
      if (!signal.aborted) send({ id: call, type: "end", version });
    } catch (error) {
      // Applications expose only public refusals here, never raw internal exceptions.
      const message = error instanceof Error ? error.message.slice(0, 512) : "Remote request failed";
      if (!signal.aborted) send({ id: call, type: "error", message });
    } finally {
      incoming.delete(call);
      incomingBytes -= size;
    }
  }

  function stop(call: string, consumer: Consumer, error?: Error) {
    if (!outgoing.delete(call)) return;
    if (!consumer.ended) send({ id: call, type: "cancel" });
    for (const text of consumer.queue) queuedBytes -= Buffer.byteLength(text);
    consumer.queue.length = 0;
    consumer.finish(error);
  }

  async function* legacy(body: unknown, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!connected) throw new Error("Network peer disconnected.");
    if (outgoing.size >= maxCalls) throw new Error("Too many network requests.");
    const call = randomUUID();
    const consumer = new Consumer();
    outgoing.set(call, consumer);
    const abort = () => stop(call, consumer, new DOMException("Network request aborted.", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    try {
      send({ id: call, type: "open", version, body });
      yield* consumer.read(
        (size) => {
          queuedBytes -= size;
        },
        () => send({ id: call, type: "ack" }),
      );
    } finally {
      signal?.removeEventListener("abort", abort);
      stop(call, consumer);
    }
  }

  function response(frame: Frame) {
    const consumer = outgoing.get(frame.id);
    if (!consumer || consumer.ended) return;
    if (frame.type === "end") {
      if (!compatible(frame.version)) return consumer.finish(new Error("Incompatible network protocol."));
      lastSuccessfulRequest = new Date().toISOString();
    }
    if (frame.type !== "data")
      return consumer.finish(frame.type === "error" ? new RemoteRefusal(frame.message) : undefined);
    const size = Buffer.byteLength(frame.text);
    if (consumer.queue.length >= windowSize || queuedBytes + size > 2 * maxFrameBytes) {
      return stop(frame.id, consumer, new Error("Network response buffer full."));
    }
    queuedBytes += size;
    consumer.queue.push(frame.text);
    consumer.wake?.();
  }

  function accept(json: string) {
    if (!connected || Buffer.byteLength(json) > maxFrameBytes) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return;
    }
    const frame = frameSchema.safeParse(parsed).data;
    if (!frame) return;
    switch (frame.type) {
      case "open":
        void respond(frame.id, frame.body, Buffer.byteLength(json), frame.version);
        break;
      case "ack":
        incoming.get(frame.id)?.ack();
        break;
      case "cancel":
        incoming.get(frame.id)?.cancel();
        break;
      default:
        response(frame);
    }
  }
  function disconnect() {
    connected = false;
    lifetime.abort();
    mux.disconnect();
    for (const producer of incoming.values()) producer.cancel();
    for (const [call, consumer] of outgoing) {
      if (!consumer.ended) stop(call, consumer, new Error("Network peer disconnected."));
    }
  }
  async function* request(body: unknown, signal?: AbortSignal) {
    if (!mux.enabled()) return yield* legacy(body, signal);
    for await (const chunk of mux.request(body, false, signal)) {
      if (typeof chunk !== "string") throw new Error("Unexpected binary response.");
      yield chunk;
    }
  }
  async function* requestBytes(body: unknown, signal?: AbortSignal) {
    if (!mux.enabled()) return yield* legacy(body, signal);
    yield* mux.request(body, true, signal);
  }
  return {
    peer,
    signal: lifetime.signal,
    request,
    requestBytes,
    accept,
    disconnect,
    status,
    acceptBinary: mux.accept,
    capabilities: mux.capabilities,
  };
}
