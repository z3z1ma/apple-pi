import assert from "node:assert/strict";
import { test } from "node:test";
import { call, rows, say, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

type Host = Awaited<ReturnType<typeof startHost>>;
const idle = (host: Host, name: string) => host.state().trajectories.find((t) => t.name === name)?.state === "idle";
const active = (state: string) =>
  rows(
    state,
    `SELECT t.name,c.command,c.state FROM commands c JOIN trajectories t ON t.id=c.trajectory_id ORDER BY c.id`,
  );
const status = (host: Host, task: number) => host.call(null, "task_execution", { task });
const control = (host: Host, task: number, action: string) => host.call(null, "task_execution", { task, action });

test("task cancellation reaches immutable owned runs and commands, not unrelated focus, membership, or descendants", async () => {
  const state = tempDir("task-execution-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("select", {
        all: [{ task_execution: { task: 1, state: "cancelled" } }, { task_execution: { task: 1, state: "idle" } }],
      }),
      say("All owned work settled"),
    ],
    Kit: [
      call("monitor", { command: "sleep 60 # old" }),
      call("work_on", { task: 2 }),
      say("Changed focus"),
      call("monitor", { command: "sleep 60 # unrelated" }),
      call("bash", { command: "sleep 60 # unrelated active run" }),
    ],
    Ada: [call("bash", { command: "sleep 60 # owned active run" })],
  });
  const host = await startHost(state, tempDir("task-work-"), faux);
  await host.call(null, "create_task", { title: "Owned" });
  await host.call(null, "create_task", { title: "Independent child", parent: 1 });
  await host.call(null, "spawn", { name: "Kit", task: 1, message: "Begin in task 1" });
  await until(() => requests.Kit?.length === 3 && idle(host, "Kit"), "Kit changes focus");
  await send(host, "Kit", "Work on task 2 now");
  await host.call(null, "spawn", { name: "Ada", task: 1, message: "Begin task 1" });
  await until(
    () => active(state).length === 4 && active(state).every((r) => r[2] === "running"),
    "all four commands running",
  );
  await send(host, "Mira", "Wait for cancellation");
  await until(() => idle(host, "Mira") && requests.Mira?.length === 1, "wait armed");
  assert.equal((await status(host, 1)).idle, false);
  await assert.rejects(host.call("Kit", "task_execution", { task: 1, action: "cancel" }), /creator/);
  const result = await control(host, 1, "cancel");
  assert.equal(result.mode, "cancelled");
  assert.equal(result.idle, true);
  await until(() => requests.Mira?.length === 2 && idle(host, "Mira"), "wait on owned work settles");
  assert.deepEqual(
    active(state).sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    [
      ["Kit", "sleep 60 # old", "cancelled"],
      ["Ada", "sleep 60 # owned active run", "cancelled"],
      ["Kit", "sleep 60 # unrelated", "running"],
      ["Kit", "sleep 60 # unrelated active run", "running"],
    ],
  );
  assert.equal((await status(host, 2)).idle, false);
  assert.deepEqual(rows(state, "SELECT status FROM tasks ORDER BY id"), [["draft"], ["draft"]]);
  assert.deepEqual(rows(state, "SELECT task_id FROM focus WHERE ended_at IS NULL"), [[2]]);
  assert.deepEqual(rows(state, "SELECT held FROM trajectories WHERE name IN ('Ada','Kit')"), [[0], [0]]);
  assert.deepEqual(
    rows(
      state,
      `SELECT c.outcome FROM run_completions c JOIN coordination_runs r ON r.id=c.run_id
    JOIN trajectories t ON t.id=r.trajectory_id WHERE t.name='Ada'`,
    ),
    [["cancelled"]],
  );
});

test("pause drains, retains pending wakes and survives restart; resume admits work without membership or status changes", async () => {
  const state = tempDir("task-execution-");
  const work = tempDir("task-work-");
  const first = scriptedProvider({
    Kit: [call("bash", { command: "sleep 0.6" }), say("Drained")],
    Ada: [say("Unrelated")],
    Mira: [],
  });
  const host = await startHost(state, work, first.faux);
  await host.call(null, "create_task", { title: "Paused task" });
  await host.call(null, "spawn", { task: 1, name: "Kit", message: "Initial work" });
  await until(() => active(state)[0]?.[2] === "running", "command running");
  await control(host, 1, "pause");
  await host.call(null, "spawn", { name: "Ada", message: "Unrelated" });
  await until(() => first.requests.Ada?.length === 1 && idle(host, "Ada"), "unowned run not blocked");
  await until(() => first.requests.Kit?.length === 2 && idle(host, "Kit"), "existing run drained");
  assert.equal((await status(host, 1)).idle, true);
  await send(host, "Kit", "Pending while paused");
  assert.equal(first.requests.Kit?.length, 2);
  assert.deepEqual(rows(state, "SELECT count(*) FROM task_execution_deferred"), [[1]]);
  await host.stop();
  const second = scriptedProvider({ Kit: [say("Resumed")], Ada: [], Mira: [] });
  const restarted = await startHost(state, work, second.faux);
  assert.equal((await status(restarted, 1)).mode, "paused");
  assert.equal(second.requests.Kit, undefined);
  await control(restarted, 1, "resume");
  await until(() => second.requests.Kit?.length === 1 && idle(restarted, "Kit"), "deferred wake dispatched");
  assert.match(JSON.stringify(second.requests.Kit![0]), /Pending while paused/);
  assert.deepEqual(rows(state, "SELECT count(*) FROM task_execution_deferred"), [[0]]);
  assert.deepEqual(rows(state, "SELECT mode FROM task_execution_events ORDER BY id"), [["paused"], ["enabled"]]);
});

test("hierarchical concurrent-run admissions serialize siblings and keep queued wakes across restart", async () => {
  const state = tempDir("task-execution-");
  const work = tempDir("task-work-");
  const first = scriptedProvider({ Kit: [], Ada: [], Mira: [say("Independent")] });
  const host = await startHost(state, work, first.faux);
  await host.call(null, "create_task", { title: "Shared cap" });
  await host.call(null, "create_task", { title: "First child", parent: 1 });
  await host.call(null, "create_task", { title: "Second child", parent: 1 });
  await host.call(null, "set_budget", { task: 1, budget: { max_concurrent_runs: 0 } });
  await host.call(null, "spawn", { name: "Kit", task: 2, message: "First pending" });
  await host.call(null, "spawn", { name: "Ada", task: 3, message: "Second pending" });
  await send(host, "Mira", "Independent");
  await until(() => first.requests.Mira?.length === 1 && idle(host, "Mira"), "unowned run bypasses task cap");
  assert.equal(first.requests.Kit, undefined);
  assert.equal(first.requests.Ada, undefined);
  assert.deepEqual(rows(state, "SELECT count(*) FROM task_execution_deferred"), [[2]]);
  await host.stop();
  const second = scriptedProvider({
    Kit: [call("bash", { command: "sleep 0.3" }), say("First done")],
    Ada: [call("bash", { command: "sleep 0.3" }), say("Second done")],
    Mira: [],
  });
  const restarted = await startHost(state, work, second.faux);
  assert.equal(second.requests.Kit, undefined);
  assert.equal(second.requests.Ada, undefined);
  await restarted.call(null, "set_budget", { task: 1, budget: { max_concurrent_runs: 1 } });
  await until(
    () =>
      second.requests.Kit?.length === 2 &&
      second.requests.Ada?.length === 2 &&
      idle(restarted, "Kit") &&
      idle(restarted, "Ada"),
    "both deferred runs complete within cap",
  );
  assert.match(JSON.stringify(second.requests.Kit![0]), /First pending/);
  assert.match(JSON.stringify(second.requests.Ada![0]), /Second pending/);
  assert.deepEqual(
    rows(
      state,
      `SELECT count(*) FROM coordination_runs a JOIN coordination_runs b ON a.id<b.id
    JOIN run_task_owners x ON x.run_id=a.id JOIN run_task_owners y ON y.run_id=b.id
    WHERE x.task_id IN (2,3) AND y.task_id IN (2,3) AND a.ended_at>b.started_at`,
    ),
    [[0]],
  );
  assert.deepEqual(rows(state, "SELECT count(*) FROM task_execution_deferred"), [[0]]);
});
