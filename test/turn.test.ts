import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentProfile, Turn, replies } from "../src/ui/api.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

test("turn reports only latest run metadata, isolates pending mail and excludes private content", async () => {
  const gate = Promise.withResolvers<void>();
  let waiting = false;
  const { faux } = scriptedProvider({
    Mira: [
      say("private previous reply"),
      call("send", { to: ["human"], message: "private message" }),
      async (messages) => {
        waiting = true;
        await gate.promise;
        return say("private last reply")(messages);
      },
    ],
  });
  const host = await startHost(tempDir("turn-state-"), tempDir("turn-work-"), faux);
  const server = await serve(host, 0, () => {});
  const headers = { authorization: `Bearer ${await humanToken(server)}` };
  const url = (key: string) => `${server.url}api/trajectories/${key}/turn`;
  const get = async (key: string): Promise<Turn> => {
    const res = await fetch(url(key), { headers });
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.doesNotMatch(body, /private|arguments|thinking|toolCallId/);
    return JSON.parse(body);
  };
  assert.equal((await fetch(url("Mira"))).status, 401);
  assert.equal((await fetch(url("Unknown"), { headers })).status, 404);
  assert.equal(await get("Mira"), null);
  const previous = await send(host, "Mira", "private previous ask");
  await settled(host);
  const first = await get("Mira");
  assert.ok(first.endedAt);
  assert.equal(first.steps, 1);
  assert.equal(first.settled, "replied");
  assert.deepEqual(first.originWakes, []);
  assert.deepEqual(first.wakes, [{ id: previous.id, sender: "human", kind: "message" }]);
  const id = host.store.requireTrajectory("Mira").id;
  const next = await send(host, "Mira", "private next ask");
  try {
    await until(() => waiting, "second response underway");
    const active = await get(id);
    assert.notEqual(active.runId, first.runId);
    assert.equal(active.endedAt, null);
    assert.equal(active.steps, 1);
    assert.equal(active.settled, null);
    assert.deepEqual(active.wakes, [{ id: next.id, sender: "human", kind: "message" }]);
    assert.equal(active.tools, 1);
    assert.equal(active.actions[0]?.hint, "→ human");
    assert.deepEqual(
      active.timeline.map((t) => t.tools),
      [["send"]],
    );
    assert.deepEqual(
      active.actions.map((t) => [t.name, t.error]),
      [["send", false]],
    );
    assert.deepEqual(active.peers, [{ name: "human", sent: 1, received: 1 }]);
    assert.deepEqual(
      active.messages.map((m) => [m.direction, m.pending]),
      [
        ["in", false],
        ["out", false],
      ],
    );
  } finally {
    gate.resolve();
  }
  await settled(host);
  await host.call(null, "send", { to: ["Mira"], message: "private pending", quiet: true });
  const last = await get(id);
  assert.ok(last.endedAt);
  assert.equal(last.steps, 2);
  assert.equal(
    last.output,
    last.timeline.reduce((n, s) => n + s.output, 0),
  );
  assert.equal(last.pending, 1);
  assert.equal(last.wakeCount, 1);
  assert.equal(last.wakes[0]?.id, next.id);
  const response = await fetch(`${server.url}api/trajectories/${id}/profile`, { headers });
  assert.equal(response.status, 200);
  const profile: AgentProfile = await response.json();
  assert.doesNotMatch(JSON.stringify(profile), /private|arguments|thinking|toolCallId/);
  assert.equal(profile.runs, 2);
  assert.equal(profile.steps, first.steps + last.steps);
  assert.equal(profile.output, first.output + last.output);
  assert.equal(profile.cached, first.cacheRead + last.cacheRead);
  assert.equal(profile.written, first.cacheWrite + last.cacheWrite);
  assert.equal(profile.context.length, 3);
  assert.equal(profile.cache.length, 3);
  assert.deepEqual(profile.tools, [{ name: "send", uses: 1, errors: 0 }]);
  const history: Awaited<ReturnType<typeof replies>> = await (
    await fetch(`${server.url}api/trajectories/${id}/replies`, { headers })
  ).json();
  assert.deepEqual(
    history.items.map((item) => item.wakes),
    [last.wakes, first.wakes],
  );
  assert.doesNotMatch(JSON.stringify(history), /ask|pending/);
  assert.equal(last.received, 1);
  assert.equal(last.messages.at(-1)?.pending, true);
});

test("members see bounded fan-out metadata without losing the incoming wake or full totals", async () => {
  const state = tempDir("turn-members-");
  const roster = join(state, "users.json");
  writeFileSync(roster, JSON.stringify({ users: [{ id: "sam", name: "Sam" }] }));
  const { faux } = scriptedProvider({
    Mira: [
      call("send", { to: Array.from({ length: 14 }, (_, i) => `Peer${i}`), quiet: true, message: "secret" }),
      say("done"),
    ],
  });
  const before = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = roster;
  const host = await startHost(state, tempDir("turn-work-"), faux).finally(() => {
    if (before === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = before;
  });
  for (let i = 0; i < 14; i++) await host.call(null, "spawn", { name: `Peer${i}`, message: "" });
  await send(host, "Mira", "private wake");
  await until(
    () => host.state().trajectories.find((t) => t.name === "Mira" && t.state === "idle" && !t.pending),
    "Mira settled",
  );
  const server = await serve(host, 0, () => {});
  const token = await humanToken({ url: server.url, launch: () => server.launch(undefined, "sam") });
  const res = await fetch(`${server.url}api/trajectories/Mira/turn`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  const data: Turn = await res.json();
  assert.equal(data.sent, 14);
  assert.equal(data.received, 1);
  assert.equal(data.peers.length, 15);
  assert.equal(data.messages.length, 13);
  assert.equal(data.messages[0]?.peer, "human");
  assert.ok(data.messages.slice(1).every((m) => m.pending && m.direction === "out"));
  assert.doesNotMatch(JSON.stringify(data), /secret|private/);
});

test("suspended runs distinguish explicit yield, armed select, and a prose reply", async () => {
  const { faux } = scriptedProvider({
    Mira: [
      call("yield", { message: "Select armed." }),
      call("select", { any: [{ message: { from: "Kit" } }] }),
      say("Select armed."),
    ],
    Kit: [],
  });
  const host = await startHost(tempDir("turn-select-"), tempDir("turn-work-"), faux);
  const server = await serve(host, 0, () => {});
  const headers = { authorization: `Bearer ${await humanToken(server)}` };
  const read = async (): Promise<Turn> => (await fetch(`${server.url}api/trajectories/Mira/turn`, { headers })).json();
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await send(host, "Mira", "yield");
  await settled(host);
  assert.equal((await read()).settled, "yielded");
  const wait = await send(host, "Mira", "wait");
  await settled(host);
  assert.equal((await read()).settled, "waiting");
  await host.call("Kit", "send", { to: ["Mira"], message: "ready", wake: true });
  await settled(host);
  const last = await read();
  assert.equal(last.settled, "replied");
  assert.equal(last.originWakeCount, 1);
  assert.deepEqual(last.originWakes, [{ sender: "human", id: wait.id, kind: "message" }]);
  const history: Awaited<ReturnType<typeof replies>> = await (
    await fetch(`${server.url}api/trajectories/Mira/replies`, { headers })
  ).json();
  assert.deepEqual(history.items[0]?.originWakes, last.originWakes);
  assert.deepEqual(
    last.wakes.map((m) => m.sender),
    ["Kit", "Host"],
  );
});

test("recent tools show bounded one-line input cues without output or terminal text", async () => {
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: `echo   checking\n# ${"x".repeat(100)} hidden` }), say("done")],
  });
  const host = await startHost(tempDir("turn-cues-"), tempDir("work-"), faux);
  await send(host, "Mira", "check");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const headers = { authorization: `Bearer ${await humanToken(server)}` };
  const data: Turn = await (await fetch(`${server.url}api/trajectories/Mira/turn`, { headers })).json();
  assert.match(data.actions[0]!.hint!, /^echo checking # x+…$/);
  assert.equal(data.actions[0]!.hint!.length, 72);
  assert.doesNotMatch(JSON.stringify(data), /hidden/);
});
