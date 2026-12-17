import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { parentPort, workerData } from "node:worker_threads";
import { connectNetwork, type Network } from "../src/network-transport.ts";

// High entropy data prevents a deflate shortcut around the shaped link.
const payload = createHash("shake256", { outputLength: 65536 }).update("WAN lab").digest();
function record(op: string, sequence: number) {
  const data = Buffer.from(payload.subarray(0, op === "bulk" ? 65536 : 16384));
  data.writeUInt32BE(sequence);
  return data;
}

export async function* receive(_from: unknown, body: unknown, signal: AbortSignal) {
  const request = body as { op: string; freeze?: number };
  if (request.freeze) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, request.freeze);
  if (request.op === "hold") {
    yield "ready";
    if (!signal.aborted) await once(signal, "abort");
  } else if (request.op === "bulk" || request.op === "media") {
    for (let i = 0; !signal.aborted; i++) {
      yield record(request.op, i);
      if (request.op === "media") await wait(40);
    }
  } else yield "pong";
}

// Isolate the target app loop from the driver and the WAN clock. This is a
// genuine synchronous host stall, not a delayed response from an async handler.
if (workerData?.labTarget && parentPort) {
  const client = connectNetwork(workerData.labTarget, receive);
  parentPort.once("message", async () => {
    await client.close();
    parentPort!.close();
  });
}

export async function hold(client: Network, id: string) {
  const iter = client.request(id, { op: "hold" })[Symbol.asyncIterator]();
  assert.equal((await iter.next()).value, "ready");
  return iter;
}

export async function ping(client: Network, freeze = 0) {
  const start = performance.now();
  const result = await Array.fromAsync(client.request("p1", { kind: "mail", body: { kind: "directory" }, freeze }));
  assert.deepEqual(result, ["pong"]);
  return performance.now() - start;
}

export async function sample(client: Network, count: number) {
  const times: number[] = [];
  for (let i = 0; i < count; i++) times.push(await ping(client));
  times.sort((a, b) => a - b);
  const pct = (n: number) => times[Math.ceil(n * count) - 1]!;
  return { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: pct(1) };
}

export async function contention(client: Network, samples: number, mib: number, browsers: number) {
  let finished = false;
  let bulkBytes = 0;
  let mediaBytes = 0;
  const ready = Promise.withResolvers<void>();
  let started = 0;
  const start = performance.now();
  async function drain(op: "bulk" | "media") {
    const path = op === "bulk" ? "/api/transcript" : "/api/browsers/abc/stream";
    const request = { op, kind: "owner", body: { path, method: "GET" } };
    let seq = 0;
    for await (const data of client.requestBytes!("p1", request)) {
      assert.ok(Buffer.isBuffer(data) && data.equals(record(op, seq++)), "Missing, reordered or corrupt payload");
      if (seq === 1 && ++started === browsers + 1) ready.resolve();
      if (op === "bulk") bulkBytes += data.length;
      else mediaBytes += data.length;
      if (finished && bulkBytes >= mib * 2 ** 20) return;
    }
    throw new Error("Load stream ended prematurely");
  }
  const measure = async () => {
    await ready.promise;
    const latency = await sample(client, samples);
    finished = true;
    return latency;
  };
  const [latency] = await Promise.all([
    measure(),
    drain("bulk"),
    ...Array.from({ length: browsers }, () => drain("media")),
  ]);
  const elapsedMs = performance.now() - start;
  return {
    latency,
    elapsedMs,
    bulkBytes,
    mediaBytes,
    payloadMbps: ((bulkBytes + mediaBytes) * 8) / (1000 * elapsedMs),
  };
}
