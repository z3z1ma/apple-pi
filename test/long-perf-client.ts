// Separate event loop: probes can arrive while the host is blocked. Each lane has one request in flight.
import assert from "node:assert/strict";
import { Agent, get } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import type { PeerConfig } from "../src/network-transport.ts";
import { parentPort, workerData } from "node:worker_threads";

const { url, token, slow, pageSize }: { url: string; token: string; slow: number; pageSize: number } = workerData;
const headers = { authorization: `Bearer ${token}` };
const signal = AbortSignal.timeout(300000);
const samples = { control: [] as number[], page: [] as number[], search: [] as number[] };
let draining = false;
const reads = { bytes: 0, chunks: 0 };
function subscribe(stall: boolean) {
  return new Promise<void>((resolve, reject) => {
    const req = get(`${url}api/events`, { headers, signal }, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`event subscription: ${res.statusCode}`));
      if (!stall)
        res.on("data", (chunk: Buffer) => {
          reads.bytes += chunk.length;
          reads.chunks++;
        });
      // No consumer at all on slow sockets. Keep them held open until worker termination.
      resolve();
    });
    req.on("error", reject);
  });
}
// Independent persistent connections. Do not measure a client-side dispatch queue shared with reports.
function read(path: string, agent: Agent) {
  return new Promise<unknown>((resolve, reject) => {
    get(`${url}api/${path}`, { headers, signal, agent }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        text += chunk;
      });
      res.on("error", reject);
      res.on("end", () => {
        try {
          assert.equal(res.statusCode, 200, path);
          resolve(JSON.parse(text));
        } catch (error) {
          reject(error);
        }
      });
    }).on("error", reject);
  });
}
async function probe(lane: keyof typeof samples, path: string, pause: number) {
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  do {
    const before = performance.now();
    const value = await read(path, agent);
    samples[lane].push(performance.now() - before);
    if (lane === "page") assert(Array.isArray(value) && value.length === pageSize);
    if (lane === "search") assert.deepEqual(value, []);
    await delay(pause);
  } while (!draining);
  agent.destroy();
}
// Same hub, request and reply bytes for both paths. The echo lives here, not on the loaded host.
async function connect({ probe, echo }: { probe: PeerConfig; echo: PeerConfig }) {
  const { connectNetwork } = await import("../src/network-transport.ts");
  let cached = "";
  async function* baseline() {
    yield cached;
  }
  const mirror = connectNetwork(echo, baseline);
  const caller = connectNetwork(probe, baseline);
  const body = {
    kind: "mail",
    body: { kind: "directory", filters: { term: "Bench0", exact: true, offset: 0, limit: 1, compact: true } },
  };
  const request = async (id: string) => (await Array.fromAsync(caller.request(id, body, signal))).join("");
  const timeout = AbortSignal.timeout(15000);
  while (caller.peers().length !== 2 || mirror.peers().length !== 2) {
    timeout.throwIfAborted();
    await delay(10);
  }
  cached = await request("target");
  assert.equal(JSON.parse(cached).agents[0]?.name, "Bench0");
  assert.equal(await request("echo"), cached);
  async function elapsed(id: string) {
    const start = performance.now();
    const result = await request(id);
    const ms = performance.now() - start;
    assert.equal(result, cached);
    return ms;
  }
  return async () => {
    const total: number[] = [],
      baseline: number[] = [],
      added: number[] = [];
    do {
      const direct = await elapsed("echo");
      const remote = await elapsed("target");
      baseline.push(direct);
      total.push(remote);
      added.push(remote - direct);
      await delay(10);
    } while (!draining);
    await Promise.all([mirror.close(), caller.close()]);
    return { total, baseline, added };
  };
}
const remote = workerData.remote ? await connect(workerData.remote) : undefined;
await Promise.all([subscribe(false), ...Array.from({ length: slow }, () => subscribe(true))]);
const agent = "trajectories/Bench0";
await (await fetch(`${url}api/${agent}/entries?count=${pageSize}`, { headers, signal })).arrayBuffer();
parentPort!.once("message", () => {
  draining = true;
});
parentPort!.postMessage("ready");
const [rpc] = await Promise.all([
  remote?.(),
  probe("control", "session", 5),
  probe("page", `${agent}/entries?count=${pageSize}`, 15),
  probe("search", `${agent}/entry-mentions?q=absentmarker`, 100),
]);
assert(reads.bytes > 0);
parentPort!.postMessage({ samples, reads, rpc });
