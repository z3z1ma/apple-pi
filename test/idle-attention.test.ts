import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { QUIESCENCE_COOLDOWN_MS, QUIESCENCE_DELAY_MS, nextQuiescenceRecipient } from "../src/idle-attention.ts";
import { call, say, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const idleInterval = 60_000;
const ageIdle = (state: string, name: string, age: number) => {
  const db = new DatabaseSync(join(state, "workspace.db"));
  try {
    db.prepare("UPDATE trajectories SET idle_since=?, idle_last_wake_at=NULL WHERE name=?").run(ago(age), name);
  } finally {
    db.close();
  }
};
const count = (requests: Record<string, unknown[]>) =>
  Object.values(requests).reduce((sum, list) => sum + list.length, 0);

function current(host: Awaited<ReturnType<typeof startHost>>, name: string) {
  return host.state().trajectories.find((t) => t.name === name)!;
}

async function readyTask(host: Awaited<ReturnType<typeof startHost>>, names: string[]) {
  await host.call(null, "task_create", { title: "Quiescence test" });
  for (const name of names) await host.call(name, "task_join", { task: 1 });
  await host.call(null, "task_status", { task: 1, status: "ready" });
  await until(() => host.state().tasks[0]!.quiescent_since, "quiescence recorded");
}

function wakeFacts(host: Awaited<ReturnType<typeof startHost>>, phrase: string) {
  return host.store
    .trajectories()
    .flatMap((t) => host.store.pendingDeliveries(t.id))
    .filter((m) => m.body.includes(phrase));
}

test("attentiveness is opt-in, self-settable, permissioned and uses a real idle timer", async () => {
  const state = tempDir("idle-attention-");
  const { faux, requests } = scriptedProvider({
    Mira: [call("attentiveness", { idle_wake_ms: idleInterval }), say("Configured"), say("Reconsidered")],
    Kit: [],
  });
  const host = await startHost(state, tempDir("idle-work-"), faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  assert.equal(current(host, "Mira").idle_wake_ms, null);
  await assert.rejects(
    host.call("Kit", "attentiveness", { agent: "Mira", idle_wake_ms: idleInterval }),
    /own attentiveness/,
  );
  await assert.rejects(host.call(null, "attentiveness", { idle_wake_ms: idleInterval }), /Name a current trajectory/);
  await assert.rejects(host.call(null, "attentiveness", { agent: "Mira", idle_wake_ms: 1 }));
  await send(host, "Mira", "Configure yourself");
  await until(() => requests.Mira?.length === 2 && current(host, "Mira").state === "idle", "configured and idle");
  assert.equal(current(host, "Mira").idle_wake_ms, idleInterval);
  ageIdle(state, "Mira", idleInterval - 200);
  await host.call(null, "attentiveness", { agent: "Mira", idle_wake_ms: idleInterval });
  await until(() => requests.Mira?.length === 3 && current(host, "Mira").state === "idle", "timer wake");
  assert.match(JSON.stringify(requests.Mira![2]), /Your configured idle wake interval of 1 minute has elapsed/);
  assert.equal(requests.Kit, undefined);
  assert.ok(host.store.trajectory("Mira")!.idle_last_wake_at);
  await host.call(null, "attentiveness", { agent: "Mira", idle_wake_ms: null });
  assert.equal(current(host, "Mira").idle_wake_ms, null);
});

test("an overdue interval persists across restart and wakes only once", async () => {
  const state = tempDir("idle-restart-");
  const work = tempDir("idle-work-");
  const first = scriptedProvider({ Mira: [] });
  const host = await startHost(state, work, first.faux);
  await host.call(null, "attentiveness", { agent: "Mira", idle_wake_ms: idleInterval });
  await host.stop();
  ageIdle(state, "Mira", idleInterval + 500);
  const second = scriptedProvider({ Mira: [say("Awoke after restart")] });
  const resumed = await startHost(state, work, second.faux);
  await until(() => second.requests.Mira?.length === 1 && current(resumed, "Mira").state === "idle", "restart wake");
  assert.equal(current(resumed, "Mira").idle_wake_ms, idleInterval);
  assert.match(JSON.stringify(second.requests.Mira![0]), /configured idle wake interval/);
  assert.equal(wakeFacts(resumed, "configured idle wake interval").length, 0);
  assert.equal(resumed.store.taskExecution.deferred().length, 0);
});

test("ready-task quiescence wakes one participant, cools down across runs, then rotates", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [say("Mira checked"), say("Mira checked twice")],
    Kit: [say("Kit checked"), say("Kit checked twice")],
  });
  const host = await startHost(tempDir("quiescence-"), tempDir("idle-work-"), faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await readyTask(host, ["Mira", "Kit"]);
  assert.equal(count(requests), 0);
  host.store.setTaskQuiescent(1, ago(QUIESCENCE_DELAY_MS + 100));
  await host.call(null, "task_rename", { task: 1, title: "First wake" });
  await until(
    () => count(requests) === 1 && host.state().trajectories.every((t) => t.state === "idle"),
    "one recipient",
  );
  const first = host.store.taskSummaries()[0]!;
  assert.ok(first.quiescence_last_wake_at);
  assert.ok(first.quiescence_last_recipient);
  const firstName = host.store.trajectoryById(first.quiescence_last_recipient)!.name;
  assert.match(JSON.stringify(requests[firstName]), /Task #1 .*has been quiescent/);
  host.store.setTaskQuiescent(1, ago(QUIESCENCE_DELAY_MS + 100));
  await host.call(null, "task_rename", { task: 1, title: "Cooldown" });
  // The host coalesces changes on an immediate; allow the watcher to evaluate.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(count(requests), 1);
  host.store.recordQuiescenceWake(1, first.quiescence_last_recipient, ago(QUIESCENCE_COOLDOWN_MS + 100));
  await host.call(null, "task_rename", { task: 1, title: "Second wake" });
  await until(
    () => count(requests) === 2 && host.state().trajectories.every((t) => t.state === "idle"),
    "rotated recipient",
  );
  assert.notEqual(host.store.taskSummaries()[0]!.quiescence_last_recipient, first.quiescence_last_recipient);
  assert.equal(requests.Mira!.length, 1);
  assert.equal(requests.Kit!.length, 1);
});

test("explicit selects and holds are not interrupted, and task admission prevents scheduled wakes", async () => {
  const state = tempDir("attention-guards-");
  const { faux, requests } = scriptedProvider({
    Mira: [call("select", { any: [{ message: { from: "Kit" } }] })],
    Kit: [],
  });
  const host = await startHost(state, tempDir("idle-work-"), faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await readyTask(host, ["Mira", "Kit"]);
  await send(host, "Mira", "Wait explicitly");
  await until(() => current(host, "Mira").state === "idle" && current(host, "Mira").select_wait, "select armed");
  await host.stopTrajectory("Kit");
  await host.call(null, "attentiveness", { agent: "Kit", idle_wake_ms: idleInterval });
  await host.call(null, "attentiveness", { agent: "Mira", idle_wake_ms: idleInterval });
  ageIdle(state, "Mira", idleInterval + 100);
  ageIdle(state, "Kit", idleInterval + 100);
  host.store.setTaskQuiescent(1, ago(QUIESCENCE_DELAY_MS + 100));
  await host.call(null, "task_rename", { task: 1, title: "No interruption" });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(count(requests), 1);
  assert.equal(wakeFacts(host, "configured idle wake interval").length, 0);
  assert.equal(host.store.taskSummaries()[0]!.quiescence_last_wake_at, null);
  await host.call(null, "task_control", { task: 1, action: "pause" });
  await until(() => host.state().tasks[0]!.quiescent_since === null, "quiescence clears on pause");
  assert.ok(current(host, "Mira").select_wait);
  assert.ok(current(host, "Kit").held);
});

test("rotation skips absent identities and wraps", () => {
  const candidates = [{ id: "b" }, { id: "a" }, { id: "d" }];
  assert.equal(nextQuiescenceRecipient(candidates, null)?.id, "a");
  assert.equal(nextQuiescenceRecipient(candidates, "c")?.id, "d");
  assert.equal(nextQuiescenceRecipient(candidates, "d")?.id, "a");
  assert.equal(nextQuiescenceRecipient([], null), undefined);
});

test("actual descendant work and unanswered human dependencies suppress parent quiescence", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [],
    Kit: [call("monitor", { command: "sleep 1" }), say("monitoring"), say("Monitor finished")],
  });
  const host = await startHost(tempDir("attention-dependencies-"), tempDir("idle-work-"), faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await readyTask(host, ["Mira"]);
  await host.call(null, "task_create", { title: "Child", parent: 1 });
  await host.call("Kit", "task_join", { task: 2 });
  await send(host, "Kit", "Start work in child");
  await until(
    () => host.state().commands.some((c) => c.trajectory === "Kit") && current(host, "Kit").state === "idle",
    "child monitor active",
  );
  assert.equal(host.state().tasks[0]!.quiescent_since, null);
  await host.call("Kit", "send", { task: 2, message: "Need human input", request: "human" });
  await until(() => host.state().commands.length === 0 && current(host, "Kit").state === "idle", "monitor done");
  assert.equal(host.state().requests.length, 1);
  host.store.setTaskQuiescent(1, ago(QUIESCENCE_DELAY_MS + 100));
  await host.call(null, "task_rename", { task: 1, title: "Parent waiting" });
  await until(() => host.state().tasks[0]!.quiescent_since === null, "dependency suppresses parent quiescence");
  assert.equal(requests.Mira, undefined);
});

test("attentiveness respects paused admission, even with an overdue interval", async () => {
  const state = tempDir("attention-paused-");
  const { faux, requests } = scriptedProvider({ Mira: [say("Awake")] });
  const host = await startHost(state, tempDir("idle-work-"), faux);
  await readyTask(host, ["Mira"]);
  await host.call(null, "task_control", { task: 1, action: "pause" });
  await host.call(null, "attentiveness", { agent: "Mira", idle_wake_ms: idleInterval });
  ageIdle(state, "Mira", idleInterval + 100);
  await host.call(null, "attentiveness", { agent: "Mira", idle_wake_ms: idleInterval });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(count(requests), 0);
  assert.equal(wakeFacts(host, "configured idle wake interval").length, 0);
  await host.call(null, "task_control", { task: 1, action: "resume" });
  await until(() => count(requests) === 1 && current(host, "Mira").state === "idle", "wake after admission resumes");
  assert.match(JSON.stringify(requests.Mira![0]), /configured idle wake interval/);
});
