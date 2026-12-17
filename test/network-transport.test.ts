import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { networkHealth, observeDirectory, offlineHint } from "../src/network-health.ts";
import { muxStats } from "../src/core/network.ts";
import { engine } from "../src/network-engine.ts";
import { authorization, publicPeer } from "../src/network-link.ts";
import { connectNetwork, readNetworkConfig, type HubConfig } from "../src/network-transport.ts";
import { serveHub } from "./relay.ts";

const a = { id: "a", owner: "Alex", host: "laptop", user: "alex", token: "A".repeat(43) };
const b = { id: "b", owner: "Alex", host: "linux", user: "ubuntu", token: "B".repeat(43) };
const c = { id: "c", owner: "Charles", host: "linux", user: "chuck", token: "C".repeat(43) };
const config: HubConfig = { kind: "hub", peers: [a, b, c] };
const wait = { timeout: 5000, interval: 5 };

async function setup(t: TestContext) {
  const hub = await serveHub(config, 0);
  t.after(() => hub.close());
  function attach(peer: typeof a, receive: Parameters<typeof connectNetwork>[1]) {
    const network = connectNetwork({ ...peer, kind: "peer", url: hub.url }, receive);
    t.after(() => network.close());
    return network;
  }
  return { hub, attach };
}

async function* echo(_from: unknown, request: unknown) {
  yield JSON.stringify(request);
}

test("network config is strict, rejects ambiguous identities and never echoes secrets", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "network-link-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "peers.json");
  function read(obj: unknown) {
    writeFileSync(file, JSON.stringify(obj));
    return readNetworkConfig(file);
  }
  assert.deepEqual(read(config), config);
  for (const pair of [
    { ...b, id: a.id },
    { ...b, token: a.token },
    { ...b, host: a.host, user: a.user },
  ]) {
    assert.throws(() => read({ ...config, peers: [a, pair] }), /Repeated/);
  }
  const client = { kind: "peer", ...a, url: "wss://hub.example" };
  assert.deepEqual(read(client), client);
  for (const url of [
    "ws://hub.example",
    "wss://alice@hub.example",
    "ws://127.0.0.1:4000/?token=secret",
    "https://hub.example",
  ]) {
    assert.throws(() => read({ ...client, url }), /Invalid network configuration/);
  }
  writeFileSync(file, `${a.token} bad json`);
  assert.throws(() => readNetworkConfig(file), { message: "Cannot read network configuration JSON." });
});

test("upgrades authenticate the full tuple; neither origin-bearing nor duplicate sessions join", async (t) => {
  const { hub, attach } = await setup(t);
  const local = attach(a, echo);
  await t.waitFor(() => assert.ok(local.online()), wait);
  async function reject(peer: typeof a, extra = {}) {
    const socket = new WebSocket(hub.url, {
      headers: { "X-Apple-Pi-Peer": peer.id, Authorization: authorization(peer), ...extra },
    });
    await assert.rejects(once(socket, "open"), /401/);
  }
  await reject(a);
  await reject({ ...b, token: a.token });
  await reject({ ...b, owner: c.owner });
  await reject(b, { Origin: "https://example.org" });
  assert.deepEqual(local.peers(), []);
  assert.ok(local.online());
});

test("hub stamps the real sender and rotates sessions; forged control traffic cannot change the roster", async (t) => {
  const { hub, attach } = await setup(t);
  const senders: string[] = [];
  const receiver = attach(a, async function* (from) {
    senders.push(from.id);
    yield "ok";
  });
  await t.waitFor(() => assert.ok(receiver.online()), wait);
  const raw = new WebSocket(hub.url, { headers: { "X-Apple-Pi-Peer": c.id, Authorization: authorization(c) } });
  t.after(() => raw.terminate());
  const [message] = await once(raw, "message");
  const text = String(message);
  assert.ok(text.startsWith("!"));
  assert.ok(!text.includes(c.token));
  const session = JSON.parse(text.slice(1)).find((peer: typeof a) => peer.id === "a").session;
  const open = () => JSON.stringify({ type: "open", id: randomUUID(), from: publicPeer(b), body: {} });
  raw.send("![]");
  raw.send(session + "![]");
  raw.send(session + open());
  await t.waitFor(() => assert.deepEqual(senders, ["c"]), wait);
  assert.deepEqual(receiver.peers(), [publicPeer(c)]);
  await receiver.close();
  const next = attach(a, async function* (from) {
    senders.push(from.id);
    yield "new";
  });
  await t.waitFor(() => assert.ok(next.online()), wait);
  raw.send(session + open());
  const other = attach(b, echo);
  await t.waitFor(() => assert.equal(other.peers().length, 2), wait);
  assert.deepEqual(await Array.fromAsync(other.request("a", {})), ["new"]);
  assert.deepEqual(senders, ["c", "b"]);
});

test("a paused stream has bounded credit without blocking other calls or the reverse direction", async (t) => {
  const { attach } = await setup(t);
  const left = attach(a, echo);
  let produced = 0;
  let cancelled = false;
  const right = attach(b, async function* (from, request, signal) {
    if (request !== "stream") {
      yield JSON.stringify(from);
      return;
    }
    signal.addEventListener("abort", () => {
      cancelled = true;
    });
    while (true) yield String(++produced);
  });
  await t.waitFor(() => assert.equal(left.peers().length, 1), wait);
  const stream = left.request("b", "stream")[Symbol.asyncIterator]();
  assert.equal((await stream.next()).value, "1");
  const payload = { body: '\0🌎\n{}"'.repeat(65536) };
  const results = await Promise.all([
    Array.fromAsync(right.request("a", payload)),
    Array.fromAsync(left.request("b", {})),
  ]);
  assert.deepEqual(results, [[JSON.stringify(payload)], [JSON.stringify(publicPeer(a))]]);
  assert.equal(produced, 8);
  for (let i = 2; i <= 32; i++) assert.equal((await stream.next()).value, String(i));
  await stream.return?.();
  await t.waitFor(() => assert.ok(cancelled), wait);
});

test("abort interrupts an idle response; errors are per request, bounded and do not leak stacks", async (t) => {
  const { attach } = await setup(t);
  const left = attach(a, echo);
  let cancelled = false;
  attach(b, async function* (_from, body, signal) {
    if (body === "fail") throw new Error("x".repeat(600));
    yield "";
    await once(signal, "abort");
    cancelled = true;
  });
  await t.waitFor(() => assert.equal(left.peers().length, 1), wait);
  const controller = new AbortController();
  const stream = left.request("b", null, controller.signal)[Symbol.asyncIterator]();
  assert.equal((await stream.next()).value, "");
  const read = stream.next();
  controller.abort();
  await assert.rejects(read, { name: "AbortError" });
  await t.waitFor(() => assert.ok(cancelled), wait);
  await assert.rejects(Array.fromAsync(left.request("b", "fail")), { message: "x".repeat(512) });
  await assert.rejects(Array.fromAsync(left.request("missing", "x")), /offline/);
});

test("hub loss tears down both ends, then live peers reconnect without replaying work", async (t) => {
  const { hub, attach } = await setup(t);
  const left = attach(a, echo);
  let calls = 0,
    aborted = false;
  const right = attach(b, async function* (_from, body, signal) {
    calls++;
    yield "started";
    if (body === "block") {
      await once(signal, "abort");
      aborted = true;
    }
  });
  await t.waitFor(() => assert.equal(left.peers().length, 1), wait);
  const stream = left.request("b", "block")[Symbol.asyncIterator]();
  assert.equal((await stream.next()).value, "started");
  const port = Number(new URL(hub.url).port);
  const idle = connect(port, "127.0.0.1");
  await once(idle, "connect");
  // Closing an incomplete request can produce either EOF or a TCP reset.
  idle.on("error", (error: NodeJS.ErrnoException) => assert.equal(error.code, "ECONNRESET"));
  idle.write("GET / HTTP/1.1\r\n");
  await hub.close();
  await assert.rejects(stream.next(), /disconnected/);
  await t.waitFor(() => assert.ok(aborted && !right.online() && !left.online()), wait);
  assert.deepEqual(left.peers(), []);
  const restarted = await serveHub(config, port);
  t.after(() => restarted.close());
  await t.waitFor(() => assert.equal(left.peers().length, 1), wait);
  assert.deepEqual(await Array.fromAsync(left.request("b", "new")), ["started"]);
  assert.equal(calls, 2);
});

const caller = { trajectory: null, cwd: process.cwd(), position: () => ({ seq: 0, entryId: null, callId: null }) };

test("network reports authenticated sessions, failures and retries without operations, bodies or credentials", async (t) => {
  const { attach } = await setup(t);
  const local = attach(a, echo);
  const health = networkHealth(() => local);
  const inspect = async () => JSON.parse((await health.run(caller, {})).text);
  await t.waitFor(() => assert.ok(local.online()), wait);
  const denied = attach(a, echo);
  await t.waitFor(() => assert.ok(denied.diagnostics!().relay?.retryAt), wait);
  assert.equal(denied.diagnostics!().relay?.lastFailure?.reason, "authentication-or-duplicate");
  assert.match(offlineHint(denied)!, /credentials/);
  const remote = attach(b, echo);
  await t.waitFor(() => assert.equal(local.peers().length, 1), wait);
  assert.equal((await inspect()).relay.presence, "incremental");
  assert.equal((await inspect()).peers[0].directory, null);
  await observeDirectory(local.peer!("b")!, () => Array.fromAsync(local.request("b", "private text")));
  const result = await inspect();
  const peer = result.peers[0];
  assert.equal(peer.alias, "ubuntu@linux");
  assert.equal(peer.directory.available, true);
  assert.equal(peer.protocol, 1);
  assert.equal(peer.compatible, true);
  assert.ok(peer.lastSuccessfulRequest);
  assert.equal(peer.outgoing, 0);
  await assert.rejects(
    observeDirectory(local.peer!("b")!, async () => {
      throw new Error("private detail");
    }),
  );
  assert.equal((await inspect()).peers[0].directory.available, false);
  assert.doesNotMatch(JSON.stringify([result, await inspect()]), new RegExp([a.token, b.token, "private"].join("|")));
  await remote.close();
  await t.waitFor(() => assert.equal(local.peers().length, 0), wait);
  attach(b, echo);
  await t.waitFor(() => assert.equal(local.peers().length, 1), wait);
  assert.equal((await inspect()).peers[0].directory, null);
  assert.equal((await inspect()).peers[0].protocol, null);
});

test("bulk IPC pressure leaves capacity for small calls and control traffic", async (t) => {
  const { hub } = await setup(t);
  const stats = muxStats().primary;
  const opened = Promise.withResolvers<void>();
  const socket = engine({ peer: { ...a, kind: "peer", url: hub.url }, primary: null }, stats, {
    upgrade() {},
    message() {
      opened.resolve();
    },
    lost() {},
  });
  t.after(() => socket.close());
  await opened.promise;
  // Don't yield: the IPC receipt for these writes cannot have arrived yet.
  const block = "x".repeat(16 * 1024 * 1024);
  for (let i = 0; i < 3; i++) socket.write(block);
  assert.throws(() => socket.write("x".repeat(65537)), /busy/);
  assert.throws(() => socket.write(Buffer.alloc(1024), 4), /busy/);
  socket.write("control", 0);
  assert.equal(stats.sentFrames, 4);
  assert.equal(stats.overflows, 2);
});

test("a snapshot-only relay never receives binary traffic or a second connection", async (t) => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const session = randomUUID();
  let connections = 0;
  server.on("connection", (socket) => {
    connections++;
    socket.send(
      "!" +
        JSON.stringify([
          { ...publicPeer(a), session: randomUUID() },
          { ...publicPeer(b), session },
        ]),
    );
    socket.on("message", (bytes, binary) => {
      assert.equal(binary, false);
      const text = bytes.toString();
      assert.ok(text.startsWith(session));
      const { type, id } = JSON.parse(text.slice(session.length));
      if (type !== "open") return;
      socket.send(session + JSON.stringify({ id, type: "data", text: "legacy" }));
      socket.send(session + JSON.stringify({ id, type: "end" }));
    });
  });
  const net = connectNetwork({ ...a, kind: "peer", url: `ws://127.0.0.1:${address.port}` }, echo);
  t.after(async () => {
    await net.close();
    server.close();
  });
  await t.waitFor(() => assert.ok(net.online()), wait);
  assert.deepEqual(await Array.fromAsync(net.requestBytes!("b", {})), ["legacy"]);
  assert.equal(net.diagnostics!().relay?.presence, "snapshot");
  assert.equal(net.diagnostics!().relay?.mux?.binary, false);
  assert.equal(connections, 1);
});
