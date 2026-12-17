// No external endpoints or user configuration. See docs/network-benchmark.md.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";
import { WebSocket } from "ws";
import { buildRelay } from "../src/hub-binary.ts";
import { authorization } from "../src/network-link.ts";
import { connectNetwork } from "../src/network-transport.ts";
import { contention, hold, ping, receive, sample } from "../test/network-lab-load.ts";
import { wan } from "../test/network-wan.ts";
import { serveHub } from "../test/relay.ts";

const limits = {
  peers: [3, 1, 1024],
  streams: [0, 0, 10000],
  browsers: [2, 0, 16],
  samples: [12, 1, 10000],
  rtt: [40, 0, 1000],
  mbps: [100, 1, 10000],
  loss: [0, 0, 1],
  seed: [42, 0, 4294967295],
  mib: [2, 1, 4096],
  freeze: [5000, 1, 60000],
  timeout: [120, 1, 7200],
  "max-p95": [0, 0, 60000],
  "max-p99": [0, 0, 60000],
};
const { values } = parseArgs({
  options: {
    ...Object.fromEntries(Object.keys(limits).map((name) => [name, { type: "string" }])),
    faults: { type: "boolean", default: false },
  },
});
const options = { faults: values.faults };
for (const [key, [fallback, min, max]] of Object.entries(limits)) {
  const n = Number(values[key] ?? fallback);
  if (n < min || n > max || !Number.isFinite(n) || (key !== "loss" && !Number.isInteger(n)))
    throw new Error(`Expected --${key} between ${min} and ${max}`);
  options[key] = n;
}
// Leave room per directed pair for the foreground workload and fault probes.
const localCount = Math.max(options.peers === 1 ? 1 : 2, Math.ceil(Math.sqrt(options.streams / 40)) + 1);
if (localCount + Number(options.faults) > options.peers)
  throw new Error("Increase --peers for this stream count or fault run (faults need one spare observer).");
if (options.peers === 1 && (options["max-p95"] || options["max-p99"]))
  throw new Error("Latency budgets need two peers.");

const token = () => randomBytes(32).toString("base64url");
const config = {
  kind: "hub",
  peers: Array.from({ length: options.peers }, (_, i) => ({
    id: `p${i}`,
    host: `h${i}`,
    owner: "lab",
    user: "lab",
    token: token(),
  })),
};
const binary = buildRelay();
const metrics = [];
const observers = new Map();
const clients = [];
const scope = new AsyncDisposableStack();
let hub;
let link;
let peakRss = 0;
const start = performance.now();
const rss = [];
const sampler = setInterval(() => {
  peakRss = Math.max(peakRss, process.memoryUsage.rss());
  if (rss.length < (performance.now() - start) / 1000) rss.push(process.memoryUsage.rss());
}, 100);
scope.defer(() => clearInterval(sampler));

async function until(condition) {
  while (!condition()) {
    if (scope.disposed) throw new Error("Lab closed");
    await wait(10);
  }
}
function connect(i) {
  const client = connectNetwork({ kind: "peer", url: hub.url, ...config.peers[i] }, receive);
  // p1 lives in the target worker; keep the driver array dense.
  if (i === 0) clients[0] = client;
  else clients.push(client);
  scope.defer(() => client.close());
}

// Exercise the real SSH connector, but replace its executable with a private
// loopback-only stdio bridge. The worker cannot find a system ssh binary.
function target() {
  const peer = { kind: "peer", url: link.url, ...config.peers[1] };
  const env = { ...process.env };
  if (options.faults) {
    const dir = mkdtempSync(join(tmpdir(), "wan-lab-"));
    scope.defer(() => rmSync(dir, { recursive: true, force: true }));
    env.PATH = dir;
    peer.ssh = { host: "lab.invalid" };
    writeFileSync(
      join(dir, "ssh"),
      `#!${process.execPath}
const socket = require("node:net").connect(${new URL(link.url).port},"127.0.0.1");
process.stdin.pipe(socket).pipe(process.stdout);
socket.on("close", () => process.exit());`,
      { mode: 0o700 },
    );
  }
  const thread = new Worker(new URL("../test/network-lab-load.ts", import.meta.url), {
    env,
    workerData: { labTarget: peer },
  });
  const exited = once(thread, "exit").catch(deadline.reject);
  scope.defer(async () => {
    thread.postMessage("close");
    const timer = setTimeout(() => thread.terminate(), 3000);
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  });
}

// Roster fillers are actual independently authenticated WebSockets, not a
// million unused pairwise RPC channels or one thousand local JS runtimes.
async function observe(peer) {
  const ws = new WebSocket(hub.url, {
    headers: { "X-Apple-Pi-Peer": peer.id, Authorization: authorization(peer), "X-Apple-Pi-Presence": "1" },
  });
  observers.set(ws, peer.id);
  ws.on("close", () => observers.delete(ws));
  ws.on("error", () => ws.terminate());
  const [snapshot] = await once(ws, "message");
  assert.ok(snapshot.toString().startsWith("!["));
}
async function converge() {
  for (let i = localCount; i < options.peers; i += 32) {
    await Promise.all(config.peers.slice(i, i + 32).map(observe));
  }
  await until(() => clients.every((c) => c.online() && c.peers().length === options.peers - 1));
}
async function park() {
  const pairs = clients.flatMap((c) =>
    config.peers
      .slice(0, localCount)
      .filter((p) => p.id !== c.self.id)
      .map((p) => [c, p.id]),
  );
  return Promise.all(Array.from({ length: options.streams }, (_, i) => hold(...pairs[i % pairs.length])));
}
async function restart() {
  const port = Number(new URL(hub.url).port);
  await hub.close();
  await until(() => !observers.size && clients.every((c) => !c.online()));
  hub = await serveHub(config, port, binary, (row) => metrics.push(row));
  await converge();
}
async function rotate() {
  const peer = config.peers[0];
  peer.token = token();
  writeFileSync(hub.path + ".new", JSON.stringify(config), { mode: 0o600 });
  renameSync(hub.path + ".new", hub.path);
  await until(() => clients[0].diagnostics().relay.lastFailure?.reason === "authentication-or-duplicate");
  await clients[0].close();
  connect(0);
  await until(() => clients[0].peers().length === options.peers - 1);
}
async function interrupt(action) {
  const c = clients[0];
  const session = c.peer("p1");
  const stream = await hold(c, "p1");
  const start = performance.now();
  const lost = assert.rejects(stream.next(), /disconnect|offline|closed/i);
  await Promise.all([lost, action()]);
  await until(() => clients[0].peer("p1") && clients[0].peer("p1") !== session);
  await ping(clients[0]);
  return performance.now() - start;
}
// Stop a destination reading TCP altogether, not just a paused RPC iterator.
// The request exceeds typical loopback socket buffers. Verify it really
// crossed the hub on resume, then cancel (the observer has no RPC handler).
async function stall(c) {
  const [ws, id] = observers.entries().next().value;
  ws.pause();
  const delivered = Promise.withResolvers();
  ws.on("message", (bytes) => {
    if (bytes.length > 8 * 1024 * 1024) delivered.resolve();
  });
  const stop = new AbortController();
  const pending = assert.rejects(Array.fromAsync(c.request(id, "x".repeat(8 * 1024 * 1024), stop.signal)), {
    name: "AbortError",
  });
  pending.catch(deadline.reject);
  await wait(100);
  const unrelatedMs = await ping(c);
  ws.resume();
  await delivered.promise;
  stop.abort();
  await pending;
  return unrelatedMs;
}
async function faults() {
  const c = clients[0];
  const before = c.peer("p1");
  const stalledPeerPingMs = await stall(c);
  assert.equal(c.peer("p1"), before, "Unrelated peer lost to slow reader");
  const freezeMs = await ping(c, options.freeze);
  assert.ok(freezeMs >= options.freeze - 1);
  assert.equal(c.peer("p1"), before, "Session lost during freeze");
  const sshMs = await interrupt(() => link.cut());
  const rotateMs = await interrupt(rotate);
  const restartMs = await interrupt(restart);
  return { stalledPeerPingMs, freezeMs, sshMs, rotateMs, restartMs };
}
async function exercise() {
  const c = clients[0];
  await until(() => c.diagnostics().sessions.get("p1")?.bulk);
  await ping(c);
  const before = c.peer("p1");
  const unloaded = await sample(c, options.samples);
  const parked = await park();
  const stalled = c
    .requestBytes("p1", { op: "bulk", kind: "owner", body: { path: "/api/transcript", method: "GET" } })
    [Symbol.asyncIterator]();
  assert.ok((await stalled.next()).value);
  const loaded = await contention(c, options.samples, options.mib, options.browsers);
  assert.equal(c.peer("p1"), before, "Session lost under load");
  assert.equal(observers.size, options.peers - localCount);
  let outstanding = 0;
  for (const client of clients) {
    for (const session of client.diagnostics().sessions.values()) outstanding += session.outgoing;
  }
  assert.equal(outstanding, options.streams + 1, "Held streams did not survive contention");
  const mux = c.diagnostics().relay.mux;
  assert.ok(mux.secondary.receivedBytes >= loaded.bulkBytes, "Bulk traffic was not isolated");
  await stalled.return();
  await Promise.all(parked.map((stream) => stream.return()));
  const overhead = { idleP95: unloaded.p95 - options.rtt, loadedP99: loaded.latency.p99 - unloaded.p50 };
  return { unloaded, loaded, overhead, mux, ...(options.faults && { recovery: await faults() }) };
}
async function run() {
  hub = await serveHub(config, 0, binary, (row) => metrics.push(row));
  scope.defer(() => hub.close());
  const start = performance.now();
  connect(0);
  if (options.peers > 1) {
    link = await wan(hub.url, options);
    scope.defer(() => link.close());
    target();
  }
  for (let i = 2; i < localCount; i++) connect(i);
  scope.defer(() => {
    for (const ws of observers.keys()) ws.terminate();
  });
  await converge();
  const joinMs = performance.now() - start;
  const report = options.peers > 1 ? await exercise() : {};
  return {
    options,
    localCount,
    joinMs,
    ...report,
    upload: link?.upload,
    download: link?.download,
    peakRss: Math.max(peakRss, process.memoryUsage.rss()),
    rss,
    metrics,
  };
}
const deadline = Promise.withResolvers();
const timer = setTimeout(() => deadline.reject(new Error("Benchmark timed out")), options.timeout * 1000);
try {
  const result = await Promise.race([run(), deadline.promise]);
  console.log(JSON.stringify(result));
  if (options["max-p95"]) assert.ok(result.overhead.idleP95 < options["max-p95"], "Idle p95 overhead budget missed");
  if (options["max-p99"])
    assert.ok(result.overhead.loadedP99 < options["max-p99"], "Loaded p99 overhead budget missed");
} finally {
  clearTimeout(timer);
  await scope.disposeAsync();
}
