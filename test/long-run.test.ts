import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { applyChanges } from "../src/changes.ts";
import type { HostState } from "../src/host.ts";
import {
  call,
  humanToken,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";
import { longAgent, manyAgents } from "./long-agent.ts";

const AGENTS = 2000;
const RUNNERS = Array.from({ length: 20 }, (_, i) => `Runner${i}`);

test("with two thousand agents, twenty run and settle: each settled agent gives its session back and wakes from the store into the same request; state stays fast and memory bounded", async () => {
  const { faux, requests, readings } = scriptedProvider(
    Object.fromEntries(RUNNERS.map((name) => [name, [say("first"), say("second")]])),
  );
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const states: number[] = [];
  const unsubscribe = host.subscribe(
    (event) => void (event.type === "state" && states.push(event.state.trajectories.length)),
  );
  try {
    const { store } = host;
    store.transaction(() => {
      for (let i = 0; i < AGENTS - 1; i++) {
        const id = randomUUID();
        const name = i < RUNNERS.length ? RUNNERS[i]! : `Seed${i}`;
        store.addTrajectory(
          { id, name, started_by: null, cwd: host.cwd },
          { base_seq: -1, messages: [], origin: "start", note: null },
        );
        if (i >= RUNNERS.length) store.addFact(id, `seeded ${i}`);
      }
    });

    for (const name of RUNNERS) await send(host, name, "Say something.");
    await settled(host);
    await until(() => host.sessions().length === 0, "every settled runner to give its session back");

    for (const name of RUNNERS) await send(host, name, "Again.");
    await settled(host);
    await until(() => host.sessions().length === 0, "every runner to give its session back again");
    for (const name of RUNNERS) {
      const [first, second] = requests[name]!;
      assert.ok(first);
      assert.ok(second);
      assert.equal(second.length, first.length + 2, name);
      assert.deepEqual(
        second.slice(0, first.length),
        first,
        `${name}'s second request extends its first exactly: system prompt, tools and stack`,
      );
      assert.equal(readings[name]!.length, 2);
    }
    assert.ok(states.length > 0 && states.every((count) => count === AGENTS));

    // Measured on the development Mac (Apple silicon, Node 26.7): 10 ms per state here (797 ms per state at 2,000 agents before
    // the set-based queries) and 280 MB resident for the whole test process in three runs. The bounds allow ten times
    // the state time and three times the memory.
    const started = performance.now();
    for (let i = 0; i < 5; i++) host.state();
    const perState = (performance.now() - started) / 5;
    assert.ok(perState < 100, `state took ${perState.toFixed(1)} ms at ${AGENTS} agents`);
    const resident = process.memoryUsage().rss / 1e6;
    assert.ok(resident < 850, `resident memory ${resident.toFixed(0)} MB`);
  } finally {
    unsubscribe();
    await host.stop();
  }
});

test("one agent through two thousand inferences, with stack edits, forks, a model change, a rollback and a host restart: each request rebuilt from the records is exactly what the provider received, at a storage cost per inference and a transcript write per entry that do not grow with history", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { host, received, events, samples } = await longAgent(stateDir, tempDir("apple-pi-work-"), 2000);
  try {
    assert.ok(events.edits.length >= 3 && events.forks.length === 2 && events.rollback > 0, JSON.stringify(events));
    assert.deepEqual(rows(stateDir, "SELECT DISTINCT model FROM inferences ORDER BY model"), [
      ["faux/faux-1"],
      ["faux/faux-2"],
    ]);
    assert.deepEqual(rows(stateDir, "SELECT origin, count(*) FROM stack_versions GROUP BY origin ORDER BY origin"), [
      ["edit", events.edits.length + 1],
      ["fork", 2],
      ["rollback", 1],
      ["start", 2],
    ]);
    for (const name of ["Long", "Branch1", "Branch2"]) {
      const rebuilt = host.store.inferences(name).map((inference) => host.dispatched(inference.id)!);
      assert.deepEqual(
        rebuilt.map((r) => r.sha256),
        received[name],
        `${name}: every rebuilt request hashes to what the provider received`,
      );
      assert.ok(
        rebuilt.every((r) => r.recorded === r.sha256),
        `${name}: every rebuilt request matches the hash recorded at dispatch`,
      );
    }

    // Measured on the development Mac: 587 bytes per inference (572 KB with the whole stack stored, before), and 2.2 KB
    // written per entry, one line (before, the whole file at every entry: 7.4 MB on average, 15.7 MB at the end). The
    // bounds allow four times that.
    const [inferenceBytes, inferences, entries] = rows(
      stateDir,
      "SELECT (SELECT sum(pgsize) FROM dbstat WHERE name = 'inferences'), (SELECT count(*) FROM inferences), (SELECT count(*) FROM entries WHERE trajectory_id = (SELECT id FROM trajectories WHERE name = 'Long'))",
    )[0]!;
    assert.ok(inferenceBytes / inferences < 2400, `${(inferenceBytes / inferences).toFixed(0)} bytes per inference`);
    const file = statSync(join(stateDir, "trajectories", host.store.trajectory("Long")!.id, "transcript.jsonl"));
    assert.equal(
      new Set(samples.map((s) => s.inode)).size,
      1,
      "the transcript file was appended to, never replaced, the host restart included",
    );
    assert.ok(file.size / entries < 9000, `${(file.size / entries).toFixed(0)} bytes written per entry`);
  } finally {
    await host.stop();
  }
});

test("a host start does work proportional to what is live: with two thousand agents of a hundred entries each it writes no file and reads none", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux } = scriptedProvider({});
  let host = await startHost(stateDir, work, faux);
  manyAgents(host.store, work, AGENTS, 100);
  const transcript = join(stateDir, "trajectories", host.store.trajectory("Seed0")!.id, "transcript.jsonl");
  await host.stop();
  // This start writes every agent's files, which the seed did not; the next one finds them current.
  host = await startHost(stateDir, work, faux);
  await host.stop();
  const written = statSync(transcript).mtimeMs;
  const before = process.memoryUsage().rss;
  const started = performance.now();
  host = await startHost(stateDir, work, faux);
  try {
    const ms = performance.now() - started;
    const grown = (process.memoryUsage().rss - before) / 1e6;
    // Measured on the development Mac in a fresh process: 96 ms and 38 MB of resident memory grown during the start
    // (before: 18 s and 216 MB). The bounds allow ten times the time and three times the memory.
    assert.ok(ms < 1000, `host start took ${ms.toFixed(0)} ms`);
    assert.ok(grown < 120, `resident memory grew ${grown.toFixed(0)} MB during the start`);
    assert.equal(statSync(transcript).mtimeMs, written, "a current transcript is not written again");
  } finally {
    await host.stop();
  }
});

test("recording an entry costs the same at forty thousand entries as at four thousand, and search finds the newest entry at once, newest first", async (t) => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  try {
    const perEntry = (batch: number) => {
      const started = performance.now();
      manyAgents(host.store, work, 40, 100, batch * 40);
      return ((performance.now() - started) / 4000) * 1000;
    };
    const first = perEntry(0);
    for (let batch = 1; batch < 9; batch++) perEntry(batch);
    const last = perEntry(9);
    t.diagnostic(`${first.toFixed(0)} µs per entry at 4,000 entries, ${last.toFixed(0)} µs at 40,000`);
    // Measured on the development Mac in three runs: 78 to 95 µs per entry at 4,000 entries and 96 to 143 µs at 40,000
    // (before: 89 µs and 1,443 µs, the search index scanned its whole table on every merge). The bound allows three times.
    assert.ok(last < first * 3, `${first.toFixed(0)} µs per entry at 4,000 entries, ${last.toFixed(0)} µs at 40,000`);

    const note = (name: string, seq: number) =>
      host.store.addEntry(host.store.trajectory(name)!.id, seq, {
        type: "message",
        id: randomUUID().slice(0, 8),
        parentId: null,
        timestamp: new Date().toISOString(),
        message: {
          role: "user",
          content: [{ type: "text", text: `Look at the quokka-marker ${name}.` }],
          timestamp: Date.now(),
        },
      } as never);
    note("Seed3", 100);
    note("Seed7", 100);
    const found = rows(
      stateDir,
      `SELECT t.name FROM entry_text x JOIN entries e ON e.rowid = x.rowid JOIN trajectories t ON t.id = e.trajectory_id WHERE entry_text MATCH '"quokka-marker"*' ORDER BY x.rowid DESC`,
    );
    assert.deepEqual(found, [["Seed7"], ["Seed3"]]);
  } finally {
    await host.stop();
  }
});

test("with two thousand agents a state event carries what changed: one agent's reply is a few kilobytes, and after five hundred mixed events a long-lived connection holds exactly the state a fresh one starts with", async (t) => {
  const runners = Array.from({ length: 10 }, (_, i) => `Runner${i}`);
  const { faux } = scriptedProvider(
    Object.fromEntries(
      runners.map((name) => [
        name,
        Array.from({ length: 200 }, (_, i) => (i % 2 ? say(`reply ${i}`) : call("bash", { command: "true" }))),
      ]),
    ),
  );
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const stream = new AbortController();
  try {
    host.store.transaction(() => {
      for (let i = 0; i < AGENTS - 1; i++) {
        const id = randomUUID();
        host.store.addTrajectory(
          { id, name: i < runners.length ? runners[i]! : `Seed${i}`, started_by: null, cwd: host.cwd },
          { base_seq: -1, messages: [], origin: "start", note: null },
        );
        if (i >= runners.length) host.store.addFact(id, `seeded ${i}`);
      }
    });
    const token = await humanToken(server);
    const open = (signal: AbortSignal) =>
      fetch(`${server.url}api/events`, { headers: { authorization: `Bearer ${token}` }, signal });
    let state: HostState | undefined;
    const sizes: number[] = [];
    const response = await open(stream.signal);
    void (async () => {
      let buffer = "";
      for await (const chunk of response.body!) {
        const lines = (buffer + Buffer.from(chunk).toString()).split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          const event = JSON.parse(line);
          if (event.type !== "state") continue;
          if (state) sizes.push(line.length);
          state = event.changes ? applyChanges(state!, event.changes) : event.state;
        }
      }
    })().catch(() => {});
    await until(() => state, "the whole state");

    await send(host, "Runner0", "Run something.");
    await settled(host);
    // Measured on the development Mac: one state event of 1.2 KB (before, every state event was the whole state: 748 KB at
    // two thousand agents). The bound allows eight times that.
    const largest = Math.max(...sizes);
    t.diagnostic(`state events of one agent's reply: ${sizes.join(", ")} bytes`);
    assert.ok(largest < 10000, `the largest state event of one agent's reply is ${largest} bytes`);

    const tasks: number[] = [];
    for (let i = 0; sizes.length < 500; i++) {
      const runner = runners[i % runners.length]!;
      if (i % 5 === 0) await send(host, runner, `step ${i}`);
      else if (i % 5 === 1)
        tasks.push(Number(/\d+/.exec((await host.call(null, "create_task", { title: `Task ${i}` })).text)![0]));
      else if (i % 5 === 2 && tasks.length)
        await host.call(null, "set_task_status", {
          task: tasks.shift()!,
          status: i % 2 ? "ready" : "closed",
          outcome: "done",
        });
      else if (i % 5 === 3) await host.call(null, "start", { name: `Late${i}`, message: "" });
      else if (i % 15 === 4)
        await host.terminals.humanAction(await host.terminals.openForHuman("test"), "test", "hangup", {});
      else await host.stopTrajectory(runner);
      await new Promise((resolve) => setImmediate(resolve));
    }
    await settled(host);
    await until(() => JSON.stringify(state) === JSON.stringify(host.state()), "the long-lived connection to catch up");
    const fresh = new AbortController();
    const first = await open(fresh.signal);
    const reader = first.body!.getReader();
    let text = "";
    while (!text.includes("\n")) text += Buffer.from((await reader.read()).value!).toString();
    fresh.abort();
    assert.deepEqual(state, JSON.parse(text.slice(0, text.indexOf("\n"))).state);
  } finally {
    stream.abort();
    await server.close();
    await host.stop();
  }
});

// The bytes of the files under a directory.
const bytesUnder = (dir: string): number =>
  readdirSync(dir, { withFileTypes: true }).reduce(
    (sum, entry) =>
      sum + (entry.isDirectory() ? bytesUnder(join(dir, entry.name)) : statSync(join(dir, entry.name)).size),
    0,
  );

test("with two thousand agents, fifty retires of thirty-eight agents each give back their directories and leave a state of the hundred that remain, fast and in bounded memory", async (t) => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux } = scriptedProvider({});
  let host = await startHost(stateDir, work, faux);
  const roots: string[] = [];
  host.store.transaction(() => {
    const add = (name: string, by: string | null) => {
      const id = randomUUID();
      host.store.addTrajectory(
        { id, name, started_by: by, cwd: work },
        { base_seq: -1, messages: [], origin: "start", note: null },
      );
      for (let seq = 0; seq < 20; seq++) {
        const message =
          seq % 2
            ? {
                role: "assistant",
                content: [{ type: "text", text: `Reply ${seq} of ${name}. `.repeat(40) }],
                stopReason: "stop",
                timestamp: Date.now(),
              }
            : { role: "user", content: [{ type: "text", text: `Step ${seq}.` }], timestamp: Date.now() };
        host.store.addEntry(id, seq, {
          type: "message",
          id: randomUUID().slice(0, 8),
          parentId: null,
          timestamp: new Date().toISOString(),
          message,
        } as never);
      }
      return id;
    };
    for (let r = 0; r < 50; r++) {
      roots.push(`Lead${r}`);
      const lead = add(`Lead${r}`, null);
      for (let c = 0; c < 7; c++) {
        const child = add(`Lead${r}x${c}`, lead);
        for (let g = 0; g < (c < 2 ? 5 : 4); g++) add(`Lead${r}x${c}x${g}`, child);
      }
    }
    for (let i = 0; i < AGENTS - 1 - 50 * 38; i++) add(`Keep${i}`, null);
  });
  await host.stop();
  host = await startHost(stateDir, work, faux);
  try {
    assert.equal(host.state().trajectories.length, AGENTS);
    const perState = () => {
      const started = performance.now();
      for (let i = 0; i < 5; i++) host.state();
      return (performance.now() - started) / 5;
    };
    const before = { state: perState(), disk: bytesUnder(host.agentsRoot), rss: process.memoryUsage().rss };
    const times: number[] = [];
    for (const root of roots) {
      const started = performance.now();
      await host.call(null, "retire", { names: [root] });
      times.push(performance.now() - started);
    }
    const after = { state: perState(), disk: bytesUnder(host.agentsRoot) };
    const grown = (process.memoryUsage().rss - before.rss) / 1e6;
    const [retired, entryBytes, entries, databaseBytes] = rows(
      stateDir,
      "SELECT (SELECT count(*) FROM trajectories WHERE retired_at IS NOT NULL), (SELECT sum(length(e.entry)) FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.retired_at IS NOT NULL), (SELECT count(*) FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.retired_at IS NOT NULL), (SELECT page_count * page_size FROM pragma_page_count, pragma_page_size)",
    )[0]!;
    t.diagnostic(
      `state ${before.state.toFixed(1)} ms at ${AGENTS} agents, ${after.state.toFixed(1)} ms after; retire ${Math.min(...times).toFixed(0)}-${Math.max(...times).toFixed(0)} ms each; ` +
        `disk ${before.disk} bytes before, ${after.disk} after (${((before.disk - after.disk) / retired).toFixed(0)} per retired agent); ` +
        `retired agents hold ${entries} entries of ${entryBytes} bytes in a ${databaseBytes}-byte database; ${grown.toFixed(0)} MB of resident memory grown during the retires`,
    );
    // Measured on the development Mac in three runs: state 30-40 ms at 2,000 agents and 1.4-2.2 ms at the 100 that remain;
    // 20-42 ms per retire of 38 agents; 26.6 KB of disk given back per retired agent (53 MB to 2.4 MB); the retired agents
    // still hold 24.8 MB of entries in a 46 MB database; 11-26 MB of resident memory grown during the retires, whatever ran before in the process.
    // The bounds allow ten times the times and three times the memory.
    assert.equal(retired, 50 * 38);
    assert.equal(host.state().trajectories.length, AGENTS - retired);
    assert.ok(after.state < 22, `state took ${after.state.toFixed(1)} ms after the retires`);
    assert.ok(Math.max(...times) < 420, `the slowest retire took ${Math.max(...times).toFixed(0)} ms`);
    assert.ok((before.disk - after.disk) / retired > 26000, `${after.disk} bytes remain of ${before.disk}`);
    assert.ok(grown < 80, `resident memory grew ${grown.toFixed(0)} MB during the retires`);
  } finally {
    await host.stop();
  }
});
