// npm run bench:host. Seed through the production store, then start a fresh host over the closed fixture.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, statSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { serveHub } from "./relay.ts";
import { Worker } from "node:worker_threads";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { transcriptLines } from "../src/transcript-read.ts";
import { restoreSession } from "../src/session-restore.ts";
import { openStore } from "../src/store.ts";
import {
  call,
  humanToken,
  say,
  scriptedProvider,
  send,
  serve,
  startHost,
  tempDir,
  until,
  type Step,
} from "./harness.ts";

const { values } = parseArgs({
  options: {
    agents: { type: "string" },
    depth: { type: "string" },
    bytes: { type: "string" },
    streams: { type: "string" },
    slow: { type: "string" },
    rounds: { type: "string" },
    large: { type: "boolean" },
    strict: { type: "boolean" },
    remote: { type: "boolean" },
  },
});
function option(
  name: "agents" | "depth" | "bytes" | "streams" | "slow" | "rounds",
  small: number,
  large: number,
  max: number,
) {
  const n = Number(values[name] ?? (values.large ? large : small));
  assert(Number.isSafeInteger(n) && n > 0 && n <= max, `--${name} must be an integer in [1, ${max}]`);
  return n;
}
const agents = option("agents", 16, 10000, 10000),
  depth = option("depth", 32, 1000, 100000),
  bytes = option("bytes", 512, 10000, 50000),
  streams = option("streams", 4, 50, 50),
  slow = option("slow", 1, 3, 12),
  rounds = option("rounds", 1, 4, 20);
assert(depth % 2 === 0 && bytes >= 64, "Use even depth and at least 64 bytes per entry");
assert(agents > streams, "Reserve Bench0 for historical queries: agents must exceed streams");
const entries = agents * depth,
  payload = entries * bytes;
assert(entries <= 10000000 && payload <= 100e9, "Fixture exceeds large profile limits");
assert(
  values.large || (payload <= 64e6 && entries <= 50000 && agents <= 2500 && streams <= 8 && rounds <= 3),
  "Explicit --large required; specify ALL overrides to avoid large defaults",
);
const config = { agents, depth, bytes, entries, payload, streams, slow, rounds, remote: !!values.remote };
const state = tempDir("bench-state-"),
  work = tempDir("bench-work-"),
  file = join(state, "workspace.db");
function checkSpace(required: number) {
  const fs = statfsSync(state);
  assert(
    fs.bavail * fs.bsize > required + 1e9,
    `Need more than ${Math.ceil(required / 1e9) + 1} GB free on scratch volume`,
  );
}
function seed() {
  checkSpace(payload * 4 + entries * 4000);
  const store = openStore(file);
  const epoch = Date.now() - depth * 1000;
  const filler = "history line: index record command worker latency ".repeat(Math.ceil(bytes / 20));
  try {
    for (let a = 0; a < agents; a++) {
      const id = randomUUID();
      store.addTrajectory(
        { id, name: `Bench${a}`, started_by: null, cwd: work },
        { base_seq: -1, messages: [], origin: "start", note: null },
      );
      const dir = join(state, "trajectories", id);
      mkdirSync(dir, { recursive: true });
      const transcript = join(dir, "transcript.jsonl");
      for (let base = 0; base < depth; base += 256) {
        checkSpace(100e6);
        const lines = store.transaction(() => {
          const batch = [];
          for (let seq = base; seq < Math.min(base + 256, depth); seq++) {
            const stamp = epoch + seq * 1000;
            const text = `agent ${a} step ${seq} ${filler}`.slice(0, seq % 2 ? 48 : bytes * 2 - 48);
            const message =
              seq % 2
                ? fauxAssistantMessage(text, { timestamp: stamp })
                : { role: "user" as const, content: [{ type: "text" as const, text }], timestamp: stamp };
            batch.push(
              store.addEntry(id, seq, {
                type: "message",
                id: `e${seq}`,
                parentId: seq ? `e${seq - 1}` : null,
                timestamp: new Date(stamp).toISOString(),
                message,
              }),
            );
          }
          return transcriptLines(batch);
        });
        appendFileSync(transcript, lines);
      }
      store.setTranscriptBytes(id, statSync(transcript).size);
      store.addStackVersion({
        trajectory_id: id,
        base_seq: depth - 1,
        messages: [],
        origin: "edit",
        note: "Benchmark working set",
      });
      if ((a + 1) % 100 === 0) console.error(`Seeded ${a + 1}/${agents}`);
    }
  } finally {
    store.close();
  }
}
function summary(input: number[]) {
  assert(input.length > 0);
  const ordered = input.toSorted((a, b) => a - b);
  const p = (fraction: number) => ordered[Math.ceil(ordered.length * fraction) - 1]!;
  return { n: input.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) };
}
const clock = () => performance.now();
async function loopback() {
  const peer = (id: string) => ({
    id,
    owner: "bench",
    user: "bench",
    host: id,
    token: randomBytes(32).toString("hex"),
  });
  const target = peer("target"),
    probe = peer("probe"),
    echo = peer("echo");
  const binary = join(
    import.meta.dirname,
    "../hub/target/release",
    process.platform === "win32" ? "apple-pi-hub.exe" : "apple-pi-hub",
  );
  const hub = await serveHub({ kind: "hub", peers: [target, probe, echo] }, 0, binary);
  const endpoint = { kind: "peer", url: hub.url } as const;
  return {
    host: { ...target, ...endpoint },
    client: { probe: { ...probe, ...endpoint }, echo: { ...echo, ...endpoint } },
    close: hub.close,
  };
}
const started = clock();
console.error("Seeding temporary database", config);
seed();
const seeded = clock();
const dbBytes = statSync(file).size;
const wake: number[] = [],
  roster: number[] = [],
  reports: number[] = [],
  gaps: number[] = [];
const actors = Array.from({ length: streams }, (_, i) => `Bench${i + 1}`);
const scripts: Record<string, Step[]> = Object.fromEntries([...actors, "Work", "Branch0"].map((name) => [name, []]));
const { faux } = scriptedProvider(scripts, { tokensPerSecond: 500, tokenSize: { min: 16, max: 16 } });
await using cleanup = new AsyncDisposableStack();
const relay = values.remote ? await loopback() : undefined;
if (relay) cleanup.defer(relay.close);
const boot = clock();
const host = await startHost(state, work, faux, relay?.host);
const bootMs = clock() - boot;
// Measure the isolated restore and one dirty roster row independently from HTTP, queuing and SDK dispatch.
const restore: number[] = [],
  dirtyRoster: number[] = [];
const dormant = host.store.requireTrajectory("Bench0");
assert.equal(host.store.trajectorySummaries().length, agents);
for (let i = 0; i < 32; i++) {
  const start = clock();
  const session = restoreSession(host.store, dormant, false);
  restore.push(clock() - start);
  assert.equal(session.nextSeq, depth);
  host.store.setTrajectoryState(dormant.id, i % 2 ? "idle" : "running");
  const before = clock();
  const summaries = host.store.trajectorySummaries();
  dirtyRoster.push(clock() - before);
  assert.equal(summaries.find((t) => t.id === dormant.id)?.state, i % 2 ? "idle" : "running");
}
const server = await serve(host, 0, () => {});
const token = await humanToken(server);
const client = new Worker(new URL("./long-perf-client.ts", import.meta.url), {
  workerData: { url: server.url, token, slow, remote: relay?.client, pageSize: Math.min(depth, 50) },
});
const ready = Promise.withResolvers<void>();
const done = Promise.withResolvers<{
  samples: { control: number[]; page: number[]; search: number[] };
  reads: { bytes: number; chunks: number };
  rpc?: { total: number[]; baseline: number[]; added: number[] };
}>();
client.on("message", (m) => (m === "ready" ? ready.resolve() : done.resolve(m)));
client.on("error", (error) => {
  ready.reject(error);
  done.reject(error);
});
done.promise.catch(() => {});
const loop = monitorEventLoopDelay({ resolution: 1 });
const committed: { name: string; seq: number; id: string }[] = [];
let failed = "";
const last = new Map<string, number>();
host.subscribe((event) => {
  if (event.type === "entry") {
    committed.push({ name: event.trajectory, seq: event.entry.seq, id: event.entry.entry.id });
    if (event.entry.entry.type !== "message") return;
    const m = event.entry.entry.message;
    if (m.role === "assistant" && ["aborted", "error"].includes(m.stopReason))
      failed = `${event.trajectory}: ${m.errorMessage ?? m.stopReason}`;
  }

  if (event.type === "partial" && actors.includes(event.trajectory) && event.event) {
    const now = clock(),
      prior = last.get(event.trajectory);
    if (prior !== undefined) gaps.push(now - prior);
    last.set(event.trajectory, now);
  }
});
async function report() {
  const before = clock();
  const result = await host.report("score", AbortSignal.timeout(180000), {}, 160, 8);
  assert(result.length > 0);
  reports.push(clock() - before);
}
async function round(index: number) {
  const barrier = Promise.withResolvers<void>();
  let waiting = 0;
  last.clear();
  const requests = actors.map(async (name) => {
    const before = clock();
    scripts[name]!.push(async () => {
      wake.push(clock() - before);
      waiting++;
      await barrier.promise;
      return fauxAssistantMessage(`stream ${index} ${name} ` + "delta ".repeat(400));
    });
    await send(host, name, `round ${index}`);
  });
  try {
    await Promise.all(requests);
    await until(
      () => {
        assert(!failed, failed);
        return waiting === streams;
      },
      "all provider requests at barrier",
      60000,
    );
  } finally {
    barrier.resolve();
  }
  const branch = `Branch${index}`;
  scripts[branch] = [call("yield", {})];
  scripts.Work!.push(
    call("bash", { command: "printf bench-ok" }),
    call("checkpoint", { memory: `round ${index}` }),
    call("fork", () => ({
      name: branch,
      from: "Work",
      entry: host.entries("Work").at(-1)!.entry.id,
      message: "finish this branch",
    })),
    say("work complete"),
  );
  const background = Promise.all([report(), report()]);
  await send(host, "Work", `round ${index}`);
  await Promise.all([
    background,
    until(
      () => {
        assert(!failed, failed);
        return (
          host.store.trajectory(branch) &&
          [...actors, "Work", branch].every(
            (name) => host.store.trajectory(name)?.state === "idle" && scripts[name]!.length === 0,
          )
        );
      },
      "streams, checkpoint, command and fork",
      180000,
    ),
  ]);
  assert.equal(last.size, streams);
  const before = clock();
  host.state();
  roster.push(clock() - before);
}
function verify() {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const lookup = db.prepare(
      "SELECT e.id FROM entries e JOIN trajectories t ON e.trajectory_id=t.id WHERE t.name=? AND e.seq=?",
    );
    for (const { name, seq, id } of committed) assert.equal(lookup.get(name, seq)?.id, id);
    const count = (sql: string) => db.prepare(`SELECT count(*) AS n FROM ${sql}`).get()!.n;
    assert.equal(count("entries"), entries + committed.length);
    assert.equal(count("commands WHERE exit_code=0"), rounds);
    assert.equal(count("stack_versions WHERE note LIKE 'checkpoint %'"), rounds);
    assert.equal(count("trajectories WHERE parent_id IS NOT NULL"), rounds);
    assert.equal(count("inferences WHERE stop_reason IN ('stop','toolUse')"), (streams + 5) * rounds);
  } finally {
    db.close();
  }
}
let stopped = false;
async function stop() {
  if (stopped) return;
  stopped = true;
  await client.terminate();
  try {
    await host.stop();
  } finally {
    await server.close();
  }
}
try {
  await host.call(null, "spawn", { name: "Work", message: "" });
  await ready.promise;
  loop.enable();
  await delay(10);
  const start = clock();
  for (let i = 0; i < rounds; i++) await round(i);
  const elapsedMs = clock() - start;
  await delay(10);
  loop.disable();
  client.postMessage("stop");
  const { samples, reads, rpc } = await done.promise;
  assert.equal(!!rpc, !!values.remote);
  const response = await fetch(`${server.url}api/diagnostics/performance`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  const diagnostics = await response.json();
  assert.equal(diagnostics.writer.failed + diagnostics.writer.rejected + diagnostics.writer.checkpointErrors, 0);
  assert.equal(diagnostics.events.active, slow + 1);
  assert.equal(diagnostics.streams.error + diagnostics.streams.aborted + diagnostics.streams.incomplete, 0);
  assert.equal(diagnostics.streams.started, (streams + 5) * rounds);
  const ms = {
    control: summary(samples.control),
    page: summary(samples.page),
    search: summary(samples.search),
    ...(rpc ? { remote: summary(rpc.total), echo: summary(rpc.baseline), remoteAdded: summary(rpc.added) } : {}),
    report: summary(reports),
    wakeToProvider: summary(wake),
    firstWake: summary(wake.slice(0, streams)),
    ...(rounds > 1 ? { laterWake: summary(wake.slice(streams)) } : {}),
    state: summary(roster),
    restore: summary(restore),
    dirtyRoster: summary(dirtyRoster),
    previewGap: summary(gaps),
    loop: {
      n: loop.count,
      p50: loop.percentile(50) / 1e6,
      p95: loop.percentile(95) / 1e6,
      p99: loop.percentile(99) / 1e6,
      max: loop.max / 1e6,
    },
  };
  const targets = {
    controlP95: [ms.control.p95, 5],
    controlP99: [ms.control.p99, 20],
    loopP99: [ms.loop.p99, 10],
    pageP95: [ms.page.p95, 20],
    ...(ms.remoteAdded ? { remoteAddedP95: [ms.remoteAdded.p95, 10] } : {}),
    restoreP95: [ms.restore.p95, 25],
    streamUpdateP99: [Number(diagnostics.streams.p99UpdateMs), 20],
    ...(agents === 2500 ? { rosterP95: [ms.dirtyRoster.p95, 1] } : {}),
  };
  assert(Object.values(targets).every((pair) => Number.isFinite(pair[0])));
  const missed = Object.entries(targets)
    .filter(([, pair]) => pair[0]! >= pair[1]!)
    .map(([name]) => name);
  await stop();
  verify();
  console.log(
    JSON.stringify(
      {
        node: process.version,
        platform: process.platform,
        config,
        seedMs: seeded - started,
        dbBytes,
        bootMs,
        elapsedMs,
        committed: committed.length,
        reads,
        ms,
        targets,
        missed,
        diagnostics,
      },
      null,
      2,
    ),
  );
  if (values.strict && missed.length) process.exitCode = 1;
} finally {
  await stop();
}
