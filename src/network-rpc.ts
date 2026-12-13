import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Peer } from "./core/network.ts";
import { maxPayload, sessionLength } from "./network-link.ts";

export type Receive = (from: Peer, request: unknown, signal: AbortSignal) => AsyncIterable<string>;
const maxCalls = 64;
const windowSize = 8;
const windowBytes = 256 * 1024;
const id = z.uuid();
const frameSchema = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("open"), body: z.unknown().optional() }),
  z.object({ id, type: z.literal("data"), text: z.string() }),
  z.object({ id, type: z.enum(["ack", "cancel", "end"]) }),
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
  async stream(source: AsyncIterable<string>, write: (text: string) => number) {
    for await (const text of source) {
      if (this.controller.signal.aborted) break;
      await this.sent(write(text));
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
export function channel(peer: Peer, receive: Receive, write: (frame: string) => void) {
  const outgoing = new Map<string, Consumer>();
  const incoming = new Map<string, Producer>();
  let connected = true;
  let incomingBytes = 0;
  let queuedBytes = 0;

  function send(frame: Frame) {
    const json = JSON.stringify(frame);
    const bytes = Buffer.byteLength(json);
    if (bytes + sessionLength > maxPayload) throw new Error("Network frame too large.");
    if (connected) write(json);
    return bytes;
  }

  async function respond(call: string, body: unknown, size: number) {
    if (incoming.has(call)) return;
    if (incoming.size >= maxCalls || incomingBytes + size > 2 * maxPayload) {
      send({ id: call, type: "error", message: "Network peer busy." });
      return;
    }
    const producer = new Producer();
    const { signal } = producer.controller;
    incoming.set(call, producer);
    incomingBytes += size;
    try {
      await producer.stream(receive(peer, body, signal), (text) => send({ id: call, type: "data", text }));
      if (!signal.aborted) send({ id: call, type: "end" });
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

  async function* request(body: unknown, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!connected) throw new Error("Network peer disconnected.");
    if (outgoing.size >= maxCalls) throw new Error("Too many network requests.");
    const call = randomUUID();
    const consumer = new Consumer();
    outgoing.set(call, consumer);
    const abort = () => stop(call, consumer, new DOMException("Network request aborted.", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    try {
      send({ id: call, type: "open", body });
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
    if (frame.type !== "data") return consumer.finish(frame.type === "error" ? new Error(frame.message) : undefined);
    const size = Buffer.byteLength(frame.text);
    if (consumer.queue.length >= windowSize || queuedBytes + size > 2 * maxPayload) {
      return stop(frame.id, consumer, new Error("Network response buffer full."));
    }
    queuedBytes += size;
    consumer.queue.push(frame.text);
    consumer.wake?.();
  }

  function accept(json: string) {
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
        void respond(frame.id, frame.body, Buffer.byteLength(json));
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
    for (const producer of incoming.values()) producer.cancel();
    for (const [call, consumer] of outgoing) {
      if (!consumer.ended) stop(call, consumer, new Error("Network peer disconnected."));
    }
  }
  return { peer, request, accept, disconnect };
}
