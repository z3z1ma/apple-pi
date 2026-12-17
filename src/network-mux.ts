import { randomBytes } from "node:crypto";
import {
  decode,
  expandedSize,
  fragments,
  pack,
  readText,
  unpack,
  type Packet,
  type RecordKind,
} from "./network-codec.ts";
import type { PeerStream, Receive } from "./network-rpc.ts";
import { classify, Credit, type Priority, type Budget, type Scheduler } from "./network-schedule.ts";

const maxCalls = 64;
const maxQueued = 128;
const busy = "Network peer busy.";
function limit(priority: Priority) {
  return priority === 1 ? maxCalls : maxCalls - 8;
}

// Keep compressed bytes AND their promised expansion charged until consumed.
// A fixed charge also bounds empty records and partially opened calls.
class Assembly {
  kind: RecordKind | undefined;
  parts: Buffer[] = [];
  size = 0;
  charge = 0;
  push(packet: Packet, call: Call, budget: Budget, max: number) {
    const { index, kind, payload, more } = packet;
    if (index !== this.parts.length || (this.kind && this.kind !== kind)) throw new Error("Invalid network fragment.");
    const expansion = index === 0 ? (expandedSize(kind, payload) ?? 0) : 0;
    if (Math.max(this.size + payload.length, expansion) > max) throw new Error("Network frame too large.");
    const charge = payload.length + expansion + (index === 0 ? 256 : 0);
    budget.take(charge, call.priority);
    call.retained += charge;
    this.charge += charge;
    this.kind = kind;
    this.size += payload.length;
    this.parts.push(payload);
    if (more) return;
    const value = this.parts.length === 1 ? payload : Buffer.concat(this.parts, this.size);
    call.assembly = new Assembly();
    return { kind, value, charge: this.charge };
  }
}

type Complete = NonNullable<ReturnType<Assembly["push"]>>;
class Call {
  id: string;
  bulk: boolean;
  priority: Priority;
  assembly = new Assembly();
  controller = new AbortController();
  started = performance.now();
  phase = "opening";
  phaseAt = this.started;
  enter(phase: string) {
    this.phase = phase;
    this.phaseAt = performance.now();
  }
  retained = 0;
  sentBytes = 0;
  receivedBytes = 0;
  codecMs = 0;
  scheduleMs = 0;
  constructor(id: string, bulk: boolean, priority: Priority) {
    this.id = id;
    this.bulk = bulk;
    this.priority = priority;
  }
  status() {
    return {
      stream: this.id.slice(0, 12),
      phase: this.phase,
      phaseMs: Math.round(performance.now() - this.phaseAt),
      priority: this.priority,
      bulk: this.bulk,
      elapsedMs: Math.round(performance.now() - this.started),
      sentBytes: this.sentBytes,
      receivedBytes: this.receivedBytes,
      queuedBytes: this.retained,
      codecMs: Math.round(this.codecMs),
      scheduleMs: Math.round(this.scheduleMs),
    };
  }
}
class Sender extends Call {
  credit = new Credit();
  partial: NodeJS.Timeout | undefined;
  dispatched = false;
  applicationMs = 0;
  override status() {
    const c = this.credit;
    return {
      ...super.status(),
      direction: "incoming",
      applicationMs: Math.round(this.applicationMs),
      unackedBytes: c.bytes,
      windowBytes: c.window,
      ackMs: Math.round(c.rttMs),
      bytesPerSecond: c.bytesPerSecond,
      creditWaitMs: Math.round(c.waitMs),
    };
  }
}
class Reader extends Call {
  queue: Complete[] = [];
  ended = false;
  error?: Error;
  wake?: () => void;
  consumerMs = 0;
  override status() {
    return { ...super.status(), direction: "outgoing", consumerMs: Math.round(this.consumerMs) };
  }
  finish(error?: Error) {
    this.ended = true;
    if (error) this.error = error;
    this.wake?.();
  }
  async *read(max: number, budget: Budget, ack: () => void) {
    while (true) {
      this.enter("response");
      const record = this.queue.shift();
      if (record) {
        const start = performance.now();
        this.enter("decode");
        const chunk = await unpack(record.kind, record.value, max);
        this.controller.signal.throwIfAborted();
        const ready = performance.now();
        this.codecMs += ready - start;
        this.retained -= record.charge;
        budget.release(record.charge);
        this.enter("consumer");
        yield chunk;
        this.consumerMs += performance.now() - ready;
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

// A call never migrates, even if another lane becomes available. The two maps
// are independent namespaces; a remote open cannot close a local request.
export function multiplex(
  stream: PeerStream,
  receive: Receive,
  scheduler: Scheduler,
  Refusal: new (message: string) => Error,
  observed: (success: boolean) => void,
) {
  const { peer, maxFrameBytes: max } = stream;
  const tx = scheduler.sending.peer(),
    rx = scheduler.receiving.peer();
  const outgoing = new Map<string, Reader>(),
    incoming = new Map<string, Sender>();
  let binary = false,
    bulk = false,
    closed = false;
  const recent: (ReturnType<Reader["status"]> | ReturnType<Sender["status"]>)[] = [];
  function status() {
    return {
      binary,
      bulk,
      incoming: incoming.size,
      outgoing: outgoing.size,
      queuedBytes: rx.used,
      sendingBytes: tx.used,
      streams: [
        ...Array.from(incoming.values(), (c) => c.status()),
        ...Array.from(outgoing.values(), (c) => c.status()),
      ],
      recentStreams: recent.slice(),
    };
  }
  function release(call: Reader | Sender) {
    rx.release(call.retained);
    call.retained = 0;
    call.assembly = new Assembly();
    recent.unshift(call.status());
    if (recent.length > 8) recent.pop();
  }
  function control(call: { id: string; bulk: boolean }, kind: "cancel" | "ack" | "end" | "error", message = "") {
    if (!available(call.bulk)) return;
    // The adapter closes the lane synchronously if its reserved P0 capacity
    // is exhausted. Do not let that second failure mask the original loss.
    try {
      for (const frame of fragments(call.id, kind, message, max)) stream.writeBinary!(frame, 0, call.bulk);
    } catch (error) {
      if (available(call.bulk)) throw error;
    }
  }
  async function send(call: Call, kind: RecordKind, value: string | Buffer) {
    const start = performance.now();
    const { signal } = call.controller;
    signal.throwIfAborted();
    call.enter("scheduler");
    await scheduler.send({
      peer: peer.id,
      priority: call.priority,
      signal,
      frames: fragments(call.id, kind, value, max),
      buffered: () => stream.bufferedBytes?.(call.bulk) ?? 0,
      write: (frame) => {
        stream.writeBinary!(frame, call.priority, call.bulk);
        call.sentBytes += frame.length;
      },
    });
    call.scheduleMs += performance.now() - start;
  }
  function stop(reader: Reader, error?: Error) {
    if (!outgoing.delete(reader.id)) return;
    reader.controller.abort(error);
    reader.queue = [];
    release(reader);
    if (!reader.ended) control(reader, "cancel");
    reader.finish(error);
  }
  async function open(reader: Reader, json: string, bytes: boolean, size: number) {
    tx.take(size, reader.priority);
    try {
      await send(reader, bytes ? "openBytes" : "open", json);
    } finally {
      tx.release(size);
    }
  }
  async function* request(body: unknown, bytes: boolean, signal?: AbortSignal) {
    signal?.throwIfAborted();
    // Wrapping the body preserves the distinction between missing and null.
    const json = JSON.stringify({ body });
    const size = Buffer.byteLength(json);
    if (size > max) throw new Error("Network frame too large.");
    const priority = classify(body, size);
    if (outgoing.size >= limit(priority)) throw new Error("Too many network requests.");
    const reader = new Reader(randomBytes(16).toString("hex"), bulk && priority >= 3, priority);
    outgoing.set(reader.id, reader);
    const abort = () => stop(reader, new DOMException("Network request aborted.", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    try {
      await open(reader, json, bytes, size);
      yield* reader.read(max, rx, () => control(reader, "ack"));
      observed(true);
    } finally {
      signal?.removeEventListener("abort", abort);
      stop(reader);
    }
  }
  function queue(reader: Reader, packet: Packet) {
    if (reader.queue.length >= maxQueued) throw new Error("Network response buffer full.");
    const record = reader.assembly.push(packet, reader, rx, max);
    if (record) {
      reader.queue.push(record);
      reader.wake?.();
    }
  }
  function response(packet: Packet, lane: boolean) {
    const reader = outgoing.get(packet.id);
    if (reader?.bulk !== lane || reader.ended) return;
    reader.receivedBytes += packet.payload.length;
    try {
      if (packet.kind === "error") return reader.finish(new Refusal(readText("error", packet.payload).slice(0, 512)));
      if (packet.kind === "end") {
        if (reader.assembly.size) throw new Error("Incomplete network response.");
        return reader.finish();
      }
      queue(reader, packet);
    } catch (error) {
      stop(reader, error as Error);
    }
  }
  function drop(call: Sender) {
    if (incoming.get(call.id) !== call) return;
    incoming.delete(call.id);
    clearTimeout(call.partial);
    tx.release(call.credit.bytes);
    release(call);
  }
  function cancel(call: Sender) {
    call.controller.abort();
    call.credit.cancel();
    // A request may still hold application resources until its iterator exits.
    // Keep its slot and budget so repeated open/cancel cannot bypass admission.
    if (!call.dispatched) drop(call);
  }
  async function data(call: Sender, value: string | Buffer) {
    const kind = typeof value === "string" ? "text" : "bytes";
    const size = typeof value === "string" && !value.isWellFormed() ? value.length * 2 : Buffer.byteLength(value);
    if (size > max) throw new Error("Network frame too large.");
    const charge = size + 256;
    tx.take(charge, call.priority);
    call.credit.sent(charge);
    const start = performance.now();
    call.enter("encode");
    const record: { kind: RecordKind; value: string | Buffer } =
      call.priority === 4 ? await pack(kind, value) : { kind, value };
    call.codecMs += performance.now() - start;
    await send(call, record.kind, record.value);
    call.enter("credit");
    await call.credit.drain(call.controller.signal);
  }
  async function respond(call: Sender, body: unknown, bytes: boolean) {
    const { signal } = call.controller;
    let start = performance.now();
    try {
      call.enter("application");
      for await (const chunk of receive(peer, body, signal, bytes)) {
        signal.throwIfAborted();
        call.applicationMs += performance.now() - start;
        await data(call, chunk);
        call.enter("application");
        start = performance.now();
      }
      call.applicationMs += performance.now() - start;
      if (!signal.aborted) control(call, "end");
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 512) : "Remote request failed";
      if (!signal.aborted) control(call, "error", message);
    } finally {
      drop(call);
    }
  }
  function dispatch(call: Sender, record: Complete) {
    clearTimeout(call.partial);
    const { body } = JSON.parse(readText(record.kind, record.value));
    call.priority = classify(body, record.value.length);
    if (incoming.size > limit(call.priority)) throw new Error(busy);
    observed(false);
    call.dispatched = true;
    void respond(call, body, record.kind === "openBytes");
  }
  function expire(call: Sender) {
    call.partial = setTimeout(() => {
      cancel(call);
      control(call, "error", busy);
    }, 30000).unref();
  }
  function opening(packet: Packet, lane: boolean) {
    let call = incoming.get(packet.id);
    if (!call) {
      if (packet.index !== 0) return;
      const priority = packet.more ? 4 : 1;
      if (incoming.size >= limit(priority)) return control({ id: packet.id, bulk: lane }, "error", busy);
      call = new Sender(packet.id, lane, priority);
      incoming.set(call.id, call);
      if (packet.more) expire(call);
    }
    if (call.bulk !== lane || call.dispatched) return;
    call.receivedBytes += packet.payload.length;
    try {
      const record = call.assembly.push(packet, call, rx, max);
      if (record) dispatch(call, record);
    } catch {
      cancel(call);
      control(call, "error", busy);
    }
  }
  function available(lane: boolean) {
    return binary && (!lane || bulk);
  }
  function accept(frame: Buffer, lane: boolean) {
    if (!available(lane)) return;
    const packet = decode(frame, max);
    if (!packet) return;
    switch (packet.kind) {
      case "open":
      case "openBytes":
        return opening(packet, lane);
      case "cancel":
      case "ack": {
        const call = incoming.get(packet.id);
        if (call?.bulk !== lane) return;
        if (packet.kind === "cancel") cancel(call);
        else tx.release(call.credit.ack());
        return;
      }
      default:
        return response(packet, lane);
    }
  }
  function capabilities(enabled: boolean, secondary: boolean) {
    binary = !closed && enabled && !!stream.writeBinary;
    bulk = binary && secondary;
    for (const call of incoming.values()) if (!available(call.bulk)) cancel(call);
    for (const reader of outgoing.values())
      if (!available(reader.bulk)) stop(reader, new Error("Network peer disconnected."));
  }
  return {
    status,
    request,
    enabled: () => binary,
    accept,
    capabilities,
    disconnect() {
      closed = true;
      capabilities(false, false);
    },
  };
}
