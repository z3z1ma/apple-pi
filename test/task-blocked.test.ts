import assert from "node:assert/strict";
import { test } from "node:test";
import { QUIESCENCE_DELAY_MS } from "../src/core/idle-timing.ts";
import { call, rows, say, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

const blocked = (task: number, reason: string, refs?: string[]) => ({ task, status: "blocked", reason, refs });

test("blocked status validates metadata, records references and historical updates, and reopens without erasing closures", async () => {
  const state = tempDir("blocked-state-");
  const { faux, requests } = scriptedProvider({ Mira: [], Kit: [] });
  const host = await startHost(state, tempDir("blocked-work-"), faux);
  await host.call(null, "task_create", { title: "Waiting on a dependency" });
  await host.call(null, "task_create", { title: "Dependency" });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Mira", "task_join", { task: 1 });
  const task = () => host.state().tasks[0]!;
  await assert.rejects(host.call(null, "task_status", { task: 1, status: "blocked" }), /nonblank reason/);
  await assert.rejects(host.call(null, "task_status", blocked(1, "  \n ")), /nonblank reason/);
  await assert.rejects(host.call(null, "task_status", blocked(1, "Bad ref", ["not a reference"])), /not a reference/);
  await assert.rejects(
    host.call(null, "task_status", { task: 1, status: "ready", reason: "not blocked" }),
    /require blocked/,
  );
  await assert.rejects(host.call(null, "task_status", { task: 1, status: "ready", refs: [] }), /require blocked/);
  await assert.rejects(
    host.call(null, "task_status", { ...blocked(1, "wrong fields"), completion: "success" }),
    /require closed/,
  );
  assert.equal(task().status, "draft");
  const result = await host.call(null, "task_status", blocked(1, "  Waiting for review  ", ["task:2"]));
  assert.match(result.text, /Waiting for review/);
  assert.equal(task().status, "blocked");
  assert.equal(task().blocked_reason, "Waiting for review");
  assert.deepEqual(JSON.parse(task().blocked_refs!), ["task:2"]);
  assert.equal(task().participants.length, 1);
  assert.equal(host.store.taskExecution.mode(1), "enabled");
  assert.deepEqual(rows(state, "SELECT to_ref FROM links WHERE relation='cites' AND from_ref='" + result.ref + "'"), [
    ["task:2"],
  ]);
  const notice = host.store
    .pendingDeliveries(host.store.trajectory("Mira")!.id)
    .find((m) => m.body.includes("Waiting for review"));
  assert.ok(notice);
  assert.equal(notice.wake, 0);
  assert.deepEqual(JSON.parse(notice.refs!), ["task:2"]);
  assert.equal(requests.Mira, undefined);
  await assert.rejects(host.call(null, "task_status", blocked(1, "Waiting for review", ["task:2"])), /already blocked/);
  await host.call(null, "task_status", blocked(1, "Waiting for approval", ["task:2", "human"]));
  assert.equal(task().blocked_reason, "Waiting for approval");
  const joined = await host.call("Kit", "task_join", { task: 1 });
  assert.match(joined.text, /Blocked: Waiting for approval/);
  assert.match(joined.text, /References:[\s\S]*task:2/);
  await assert.rejects(host.call("Mira", "task_join", { task: 1, pickup: true }));
  await host.call(null, "task_status", { task: 1, status: "closed", completion: "success" });
  assert.equal(task().blocked_reason, null);
  assert.equal(task().blocked_refs, null);
  await host.call(null, "task_status", blocked(1, "Regression investigation"));
  await host.call(null, "task_status", { task: 1, status: "ready" });
  assert.equal(task().blocked_reason, null);
  assert.equal(task().blocked_refs, null);
  assert.equal(host.store.taskCompletions(1).length, 1);
  assert.deepEqual(rows(state, "SELECT reason FROM task_status WHERE task_id=1 AND status='blocked' ORDER BY id"), [
    ["Waiting for review"],
    ["Waiting for approval"],
    ["Regression investigation"],
  ]);
});

test("select can await blocked status; blocking clears quiescence without preventing task-owned execution", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("select", { any: [{ task_status: { task: 1, status: "blocked" } }] }),
      say("Observed blocker"),
      say("Investigating blocker"),
    ],
  });
  const host = await startHost(tempDir("blocked-select-"), tempDir("blocked-work-"), faux);
  await host.call(null, "task_create", { title: "Blocked wait" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call(null, "task_status", { task: 1, status: "ready" });
  await until(() => host.state().tasks[0]!.quiescent_since, "quiescence");
  await send(host, "Mira", "Wait until blocked");
  await until(() => host.state().trajectories[0]!.select_wait, "explicit select");
  await host.call(null, "task_status", blocked(1, "Awaiting review"));
  await until(() => requests.Mira?.length === 2 && host.state().trajectories[0]!.state === "idle", "select resumed");
  assert.match(JSON.stringify(requests.Mira![1]), /Awaiting review/);
  assert.equal(host.state().tasks[0]!.quiescent_since, null);
  // Even an artificially aged record cannot make a blocked task eligible for a reminder.
  host.store.setTaskQuiescent(1, new Date(Date.now() - QUIESCENCE_DELAY_MS - 100).toISOString());
  await host.call(null, "task_rename", { task: 1, title: "Still blocked" });
  await until(() => host.state().tasks[0]!.quiescent_since === null, "blocked clears stale quiescence");
  assert.equal(host.state().tasks[0]!.quiescence_last_wake_at, null);
  await send(host, "Mira", "Investigate despite blocked status");
  await until(
    () => requests.Mira?.length === 3 && host.state().trajectories[0]!.state === "idle",
    "blocked task still executes",
  );
  assert.equal(host.store.taskExecution.mode(1), "enabled");
  assert.equal(host.store.accounting.prospectiveOwner(host.store.trajectory("Mira")!.id), 1);
  await host.call(null, "task_status", { task: 1, status: "ready" });
  await until(() => host.state().tasks[0]!.quiescent_since, "ready starts a new quiescent period");
});
