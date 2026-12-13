import assert from "node:assert/strict";
import { test } from "node:test";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf } from "./harness.ts";

test("spawn starts a process; ordinary peer mail queues while requests and explicit handoffs wake", async () => {
  const state = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("spawn", { name: "Kit", message: "Initial assignment." }),
      say("Spawned."),
      call("send", (messages) => ({
        answers: Number(/message (\d+) · response needed from Mira/.exec(messages.map(textOf).join("\n"))![1]),
        message: "Yes.",
      })),
      say("Answered."),
    ],
    Kit: [
      call("send", { to: ["Mira"], message: "Initial result." }),
      say("Done."),
      call("send", { to: ["Mira"], message: "Read both updates." }),
      say("Done again."),
      say("Answer received."),
    ],
  });
  const host = await startHost(state, tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Spawn Kit.");
    await settled(host);
    const initial = requests.Kit!.length;
    const report = async () => JSON.parse((await host.call(null, "stats", { trajectory: "Kit" })).text).trajectories[0];
    const beforeQuiet = await report();
    assert.equal(initial, 2);
    // This is mail, not an interruption. A later explicit wake delivers both in order.
    await host.call("Mira", "send", { to: ["Kit"], message: "For your information." });
    await settled(host);
    assert.equal(requests.Kit!.length, initial);
    const afterQuiet = await report();
    assert.equal(afterQuiet.recorded_runs, beforeQuiet.recorded_runs);
    assert.equal(afterQuiet.peer_wake_runs, beforeQuiet.peer_wake_runs);
    assert.deepEqual(
      rows(
        state,
        "SELECT d.wake FROM deliveries d JOIN messages m ON m.id=d.message_id WHERE m.body='For your information.'",
      ),
      [[0]],
    );
    await host.call("Mira", "send", { to: ["Kit"], message: "Act on this now.", wake: true });
    await settled(host);
    assert.equal(requests.Kit!.length, initial + 2);
    const afterWake = await report();
    assert.equal(afterWake.recorded_runs, beforeQuiet.recorded_runs + 1);
    assert.equal(afterWake.peer_wake_runs, beforeQuiet.peer_wake_runs + 1);
    const seen = requests.Kit![initial]!.map(textOf).join("\n");
    assert.match(seen, /For your information\.[\s\S]*Act on this now\./);
    await assert.rejects(
      host.call("Mira", "send", { to: ["Kit"], message: "Conflict", wake: true, quiet: true }),
      /wake and quiet conflict/,
    );
    const before = requests.Mira!.length;
    await host.call("Kit", "send", { request: "Mira", message: "Is the test complete?" });
    await settled(host);
    assert.equal(requests.Mira!.length, before + 2);
    assert.deepEqual(
      rows(
        state,
        "SELECT d.wake FROM deliveries d JOIN messages m ON m.id=d.message_id WHERE m.body='Is the test complete?'",
      ),
      [[1]],
    );
  } finally {
    await host.stop();
  }
});

test("exit keeps the run open on partial notification failure without losing accepted handoffs", async (t) => {
  const state = tempDir("exit-fanout-");
  const { faux, requests } = scriptedProvider({
    Mira: [call("exit", { to: ["local/Kit", "Missing"], message: "Handoff" }), call("exit", { message: "Done" })],
    Kit: [call("yield", {})],
  });
  const host = await startHost(state, tempDir("exit-fanout-work-"), faux);
  t.after(() => host.stop());
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await send(host, "Mira", "Send handoffs");
  await settled(host);
  assert.equal(requests.Mira?.length, 2, JSON.stringify(requests.Mira?.map((ms) => textOf(ms.at(-1)))));
  assert.match(JSON.stringify(requests.Mira![1]), /Run not finished.*partial.*accepted.*Missing/);
  assert.equal(requests.Kit?.length, 1);
  assert.match(JSON.stringify(requests.Kit), /Handoff/);
});
