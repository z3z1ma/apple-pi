import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { decode, fragments } from "../src/network-codec.ts";
import { peerNetwork, type Attach, type Receive } from "../src/network-rpc.ts";
import { Credit, Scheduler } from "../src/network-schedule.ts";
import { connectNetwork } from "../src/network-transport.ts";
import { serveHub } from "./relay.ts";

const a = { id: "a", owner: "Ada", user: "ada", host: "left" };
const b = { ...a, id: "b", host: "right" };
const history = { kind: "owner", body: { method: "GET", path: "/api/transcript" } };
const media = { kind: "owner", body: { method: "GET", path: "/api/browsers/abc/stream" } };
const max = 2 ** 21;
function pair(receive: Receive) {
  const frames: { priority: number; bulk: boolean; frame: Buffer }[] = [];
  let blocked = false;
  function side(self: typeof a, peer: typeof a, other: () => ReturnType<Attach>) {
    let link!: ReturnType<Attach>;
    const net = peerNetwork(self, receive, (attach) => {
      link = attach({
        peer,
        maxFrameBytes: max,
        write: (frame) => queueMicrotask(() => other().accept(frame)),
        bufferedBytes: (bulk) => (blocked && bulk ? max : 0),
        writeBinary(frame, priority, bulk) {
          frames.push({ frame, priority, bulk });
          queueMicrotask(() => other().acceptBinary(frame, bulk));
        },
      });
      return { online: () => true, close: async () => link.disconnect() };
    });
    const status = () => net.diagnostics!().sessions.get(peer.id)!;
    return { link, net, status };
  }
  const left = side(a, b, (): ReturnType<Attach> => right.link);
  const right = side(b, a, () => left.link);
  function negotiate(binary: boolean, bulk: boolean) {
    left.link.capabilities(binary, bulk);
    right.link.capabilities(binary, bulk);
  }
  negotiate(true, true);
  return {
    left,
    right,
    frames,
    negotiate,
    block: () => {
      blocked = true;
    },
  };
}

test("negotiated text preserves chunk boundaries, raw bytes require opt-in, only historical data is compressed", async () => {
  const bytes = Buffer.alloc(180000, 0x89);
  const { left, right, frames, negotiate } = pair(async function* (from, _body, _signal, binary) {
    assert.equal(from.id, "a");
    yield "header";
    yield binary ? bytes : "x".repeat(50000) + "\ud800";
  });
  const { net } = left;
  assert.deepEqual(await Array.fromAsync(net.requestBytes!("b", history)), ["header", bytes]);
  assert.ok(frames.some((f) => f.priority === 4 && decode(f.frame, max)?.kind === "deflateBytes"));
  assert.ok(frames.every((f) => f.bulk));
  frames.length = 0;
  assert.deepEqual(await Array.fromAsync(net.requestBytes!("b", media)), ["header", bytes]);
  assert.ok(frames.filter((f) => f.priority === 3).length > 5);
  assert.ok(frames.every((f) => f.bulk && f.frame.length <= 32768));
  const text = ["header", "x".repeat(50000) + "\ud800"];
  assert.deepEqual(await Array.fromAsync(net.request("b", media)), text);
  assert.equal(left.status().queuedBytes, 0);
  assert.equal(right.status().sendingBytes, 0);
  assert.equal(right.status().recentStreams.length, 3);
  assert.doesNotMatch(JSON.stringify(left.status()), /transcript|header/);
  negotiate(false, false);
  frames.length = 0;
  assert.deepEqual(await Array.fromAsync(net.requestBytes!("b", media)), text);
  assert.equal(frames.length, 0);
});

test("a blocked secondary is isolated; losing it aborts pending sends and active calls without replay", async () => {
  let started = 0;
  const { left, right, block, negotiate } = pair(async function* (_peer, body, signal) {
    started++;
    yield "ready";
    if (typeof body !== "string" && !signal.aborted) await once(signal, "abort");
  });
  const iter = left.net.request("b", media)[Symbol.asyncIterator]();
  assert.equal((await iter.next()).value, "ready");
  block();
  const pending = Array.fromAsync(left.net.request("b", history));
  await turn();
  assert.deepEqual(await Array.fromAsync(left.net.request("b", "ping")), ["ready"]);
  assert.equal(left.status().outgoing, 2);
  const rejected = assert.rejects(pending, /disconnected/);
  negotiate(true, false);
  negotiate(true, true);
  await rejected;
  await assert.rejects(iter.next(), /disconnected/);
  assert.equal(started, 2);
  assert.equal(left.status().outgoing, 0);
  assert.equal(right.status().incoming, 0);
  assert.equal(left.status().sendingBytes, 0);
  assert.equal(right.status().queuedBytes, 0);
});

test("partial opens never execute; malformed or wrong-lane fragments cannot complete them", async () => {
  let calls = 0;
  const { right } = pair(async function* () {
    calls++;
    yield "unsafe";
  });
  const id = "bc".repeat(16);
  const packets = Array.from(fragments(id, "open", JSON.stringify({ body: "x".repeat(70000) }), max));
  right.link.acceptBinary(packets[0]!, true);
  right.link.acceptBinary(packets[1]!, false);
  assert.equal(right.status().incoming, 1);
  right.link.acceptBinary(packets[2]!, true);
  assert.equal(right.status().incoming, 0);
  assert.equal(right.status().queuedBytes, 0);
  assert.equal(calls, 0);
});

test("subscription admission leaves interactive slots, and cancellation releases all budgets", async () => {
  const { left, right } = pair(async function* (_peer, body, signal) {
    yield "ok";
    if (typeof body !== "string" && !signal.aborted) await once(signal, "abort");
  });
  const abort = new AbortController();
  const watch = () => left.net.request("b", { kind: "directory-stream" }, abort.signal)[Symbol.asyncIterator]();
  const active = Array.from({ length: 56 }, watch);
  await Promise.all(active.map((x) => x.next()));
  await assert.rejects(watch().next(), /Too many/);
  assert.deepEqual(await Array.fromAsync(left.net.request("b", "send")), ["ok"]);
  abort.abort();
  await turn();
  assert.equal(left.status().outgoing, 0);
  assert.equal(right.status().incoming, 0);
  assert.equal(right.status().sendingBytes, 0);
});

test("aggregate budgets reserve interactive capacity across peers, not only per connection", () => {
  const scheduler = new Scheduler();
  for (const pool of [scheduler.receiving, scheduler.sending]) {
    const first = pool.peer(),
      second = pool.peer(),
      third = pool.peer();
    const mib = 1024 ** 2;
    first.take(60 * mib, 4);
    assert.throws(() => first.take(1, 3), /busy/);
    second.take(60 * mib, 4);
    third.take(4 * mib, 2);
    assert.throws(() => third.take(1, 4), /busy/);
    third.take(4 * mib, 1);
    assert.throws(() => first.take(1, 1), /busy/);
    first.release(60 * mib);
    assert.equal(pool.used, 68 * mib);
  }
});

test("bounded fragment scheduler alternates peers and streams while giving interactive traffic first turn", async () => {
  const order: string[] = [];
  const scheduler = new Scheduler();
  function send(peer: string, name: string, priority: 1 | 4) {
    return scheduler.send({
      peer,
      priority,
      signal: new AbortController().signal,
      buffered: () => 0,
      frames: fragments("ab".repeat(16), "bytes", Buffer.alloc(96000), max),
      write() {
        order.push(name);
      },
    });
  }
  await Promise.all([send("a", "one", 4), send("a", "two", 4), send("b", "three", 4), send("a", "action", 1)]);
  assert.equal(order[0], "action");
  assert.deepEqual(order.filter((x) => x !== "action").slice(0, 6), ["one", "three", "two", "three", "one", "three"]);
});

test("credit grows for delivered WAN throughput, then falls when ACK latency inflates", async (t) => {
  let now = 100;
  t.mock.method(performance, "now", () => now);
  const credit = new Credit();
  const signal = new AbortController().signal;
  async function cycle(delay: number) {
    const window = credit.window;
    while (!credit.full) credit.sent(32768);
    const ready = credit.drain(signal);
    now += delay;
    while (credit.bytes) credit.ack();
    await ready;
    return window;
  }
  for (let i = 0; i < 40; i++) await cycle(94);
  assert.equal(credit.window, 4 * 1024 ** 2);
  await cycle(900);
  await cycle(900);
  assert.ok(credit.window < 4 * 1024 ** 2);
  assert.ok(credit.waitMs >= 1800);
});

test("production relay negotiates independent lanes and preserves fragmented bidirectional traffic", async (t) => {
  const peers = [
    { ...a, token: "A".repeat(43) },
    { ...b, token: "B".repeat(43) },
  ];
  const hub = await serveHub({ kind: "hub", peers }, 0);
  t.after(() => hub.close());
  const data = randomBytes(2 ** 20);
  const [left, right] = peers.map((peer) => {
    const net = connectNetwork(
      { ...peer, kind: "peer", url: hub.url },
      async function* (_from, request, _signal, binary) {
        yield binary ? data : JSON.stringify(request);
      },
    );
    t.after(() => net.close());
    return net;
  });
  const session = () => left!.diagnostics!().sessions.get("b");
  await t.waitFor(() => assert.ok(session()?.bulk), { timeout: 10000, interval: 10 });
  const request = { kind: "owner", body: { method: "POST", body: "🌎".repeat(100000) } };
  const result = await Promise.all([
    Array.fromAsync(left!.requestBytes!("b", media)),
    Array.fromAsync(right!.request("a", request)),
    Array.fromAsync(left!.request("b", "ping")),
  ]);
  assert.deepEqual(result, [[data], [JSON.stringify(request)], ['"ping"']]);
  assert.ok(left!.diagnostics!().relay!.mux!.secondary.receivedBytes > data.length);
  assert.equal(session()?.queuedBytes, 0);
});
