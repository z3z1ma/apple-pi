import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { say, scriptedProvider, send, settled, startHost, tempDir, until } from "./harness.ts";

const AGENTS = 2000;
const RUNNERS = Array.from({ length: 20 }, (_, i) => `Runner${i}`);

test("with two thousand agents, twenty run and settle: each settled agent gives its session back and wakes from the store into the same request; state stays fast and memory bounded", async () => {
  const { faux, requests, readings } = scriptedProvider(Object.fromEntries(RUNNERS.map((name) => [name, [say("first"), say("second")]])));
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const states: number[] = [];
  const unsubscribe = host.subscribe((event) => void (event.type === "state" && states.push(event.state.trajectories.length)));
  try {
    const { store } = host;
    store.transaction(() => {
      for (let i = 0; i < AGENTS - 1; i++) {
        const id = randomUUID();
        const name = i < RUNNERS.length ? RUNNERS[i] : `Seed${i}`;
        store.addTrajectory({ id, name, started_by: null, cwd: host.cwd }, { base_seq: -1, messages: [], origin: "start", note: null });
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
      const [first, second] = requests[name];
      assert.equal(second.length, first.length + 2, name);
      assert.deepEqual(second.slice(0, first.length), first, `${name}'s second request extends its first exactly: system prompt, tools and stack`);
      assert.equal(readings[name].length, 2);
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
