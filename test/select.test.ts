import assert from "node:assert/strict";
import { test } from "node:test";
import { validate } from "../src/operations.ts";
import { selectParameters } from "../src/select.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serve, call, rows, say, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

const idle = (host: Awaited<ReturnType<typeof startHost>>, name: string) =>
  host.state().trajectories.find((t) => t.name === name)?.state === "idle";
const waitCount = (state: string) => rows(state, "SELECT count(*) FROM select_waits")[0]?.[0];
const resumes = (state: string) =>
  rows(state, "SELECT body FROM messages WHERE body LIKE 'Select resumed:%' ORDER BY id").map(([body]) => String(body));

test("select suppresses unrelated wake mail, matches quiet mail, and exit ends without another request", async () => {
  const state = tempDir("select-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [call("select", { any: [{ message: { from: "Kit" } }] }), call("exit", { message: "Done" })],
    Kit: [],
    Sol: [],
  });
  const host = await startHost(state, tempDir("select-work-"), faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call(null, "spawn", { name: "Sol", message: "" });
  await send(host, "Mira", "Wait for Kit");
  await until(() => waitCount(state) === 1 && idle(host, "Mira"), "durable wait");
  assert.deepEqual(host.state().trajectories.find((t) => t.name === "Mira")?.select_wait?.agents, ["Kit"]);
  assert.equal(requests.Mira!.length, 1);
  const { id } = host.store.requireTrajectory("Mira");
  await host.call("Sol", "send", { to: ["Mira"], message: "unrelated quiet", quiet: true });
  assert.equal(host.store.hasPendingWake(id), false);
  const first = await host.call("Sol", "send", { to: ["Mira"], message: "unrelated", wake: true });
  const second = await host.call("Sol", "send", { to: ["Mira"], message: "also unrelated", wake: true });
  assert.equal(host.store.hasPendingWake(id), true);
  assert.deepEqual(host.store.pendingWakeIds(id), [first.id, second.id]);
  assert.equal(waitCount(state), 1);
  assert.equal(requests.Mira!.length, 1);
  await host.call("Kit", "send", { to: ["Mira"], message: "quiet matching", quiet: true });
  await until(
    () => waitCount(state) === 0 && requests.Mira!.length === 2 && idle(host, "Mira"),
    "matched quiet mail and exit",
  );
  assert.equal(host.store.hasPendingWake(id), false);
  assert.deepEqual(host.store.pendingWakeIds(id), []);
  assert.match(resumes(state)[0]!, /"any"/);
  assert.match(JSON.stringify(requests.Mira![1]), /quiet matching/);
  assert.match(JSON.stringify(requests.Mira![1]), /unrelated/);
});

test("all predicates combine durable task state, claims, and a matching message; human interrupts another wait", async () => {
  const state = tempDir("select-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("select", {
        all: [
          { state: { task: 1, key: "ready", value: { b: 2, a: 1 } } },
          { lock_release: "resource" },
          { task_status: { task: 1, status: "ready" } },
          { message: { from: "Kit" } },
        ],
      }),
      call("select", { all: [{ message: { from: "Kit", task: 1 } }] }),
      call("yield", { message: "Interrupted" }),
    ],
    Kit: [],
  });
  const host = await startHost(state, tempDir("select-work-"), faux);
  await host.call(null, "task_create", { title: "Test" });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Kit", "lock", { resource: "resource" });
  await send(host, "Mira", "Wait");
  await until(() => waitCount(state) === 1 && idle(host, "Mira"), "all wait");
  const summary = host.state().trajectories.find((t) => t.name === "Mira")?.select_wait;
  assert.deepEqual(summary?.agents, ["Kit"]);
  assert.ok(summary?.armed_at);
  await host.call("Kit", "send", { to: ["Mira"], message: "matching", quiet: true });
  await host.call("Kit", "state", { task: 1, key: "ready", value: { a: 1, b: 2 } });
  assert.equal(requests.Mira!.length, 1);
  await host.call("Kit", "lock", { resource: "resource", release: true });
  assert.equal(requests.Mira!.length, 1);
  await host.call(null, "task_status", { task: 1, status: "ready" });
  await until(
    () => requests.Mira!.length === 2 && waitCount(state) === 1 && idle(host, "Mira"),
    "all matched and second wait",
  );
  assert.match(resumes(state)[0]!, /"all"/);
  await send(host, "Mira", "Interrupt now");
  await until(() => requests.Mira?.length === 3 && waitCount(state) === 0 && idle(host, "Mira"), "human interrupt");
  assert.match(resumes(state)[1]!, /human_interrupt/);
});

test("a timeout remains armed across host shutdown and resumes exactly once after restart", async () => {
  const state = tempDir("select-state-");
  const work = tempDir("select-work-");
  const first = scriptedProvider({ Mira: [call("select", { timeout_ms: 500 })] });
  const host = await startHost(state, work, first.faux);
  await send(host, "Mira", "Wait");
  await until(() => waitCount(state) === 1 && idle(host, "Mira"), "timeout arm");
  assert.equal(first.requests.Mira!.length, 1);
  await host.stop();
  assert.equal(waitCount(state), 1);
  const second = scriptedProvider({ Mira: [say("Resumed")] });
  const restarted = await startHost(state, work, second.faux);
  await until(() => second.requests.Mira?.length === 1 && idle(restarted, "Mira"), "resume after restart");
  assert.equal(waitCount(state), 0);
  assert.equal(resumes(state).length, 1);
  assert.match(resumes(state)[0]!, /timeout/);
});

test("command exit resumes a waiting model and stop cancels a later wait", async () => {
  const state = tempDir("select-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("monitor", { command: "sleep 0.15" }),
      call("select", { any: [{ command_exit: 1 }] }),
      call("select", { timeout_ms: 300 }),
      say("Human restarted me"),
    ],
  });
  const host = await startHost(state, tempDir("select-work-"), faux);
  await send(host, "Mira", "Monitor");
  await until(
    () => requests.Mira?.length === 3 && waitCount(state) === 1 && idle(host, "Mira"),
    "command exit and new timeout wait",
  );
  assert.match(resumes(state)[0]!, /command_exit/);
  await host.stopTrajectory("Mira");
  assert.equal(waitCount(state), 0);
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(requests.Mira!.length, 3);
  await send(host, "Mira", "Restart");
  await until(() => requests.Mira!.length === 4 && idle(host, "Mira"), "human restarts held agent");
  assert.equal(resumes(state).length, 1);
});

test("exit without explicit recipients discharges legacy assignment debt exactly once", async () => {
  const state = tempDir("select-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [call("spawn", { name: "Kit", message: "Do the work" }), call("yield", {}), say("Saw the result")],
    Kit: [
      call("monitor", { command: "sleep 0.15" }),
      call("select", { any: [{ command_exit: 1 }] }),
      call("exit", { message: "Result 42" }),
    ],
  });
  const host = await startHost(state, tempDir("select-work-"), faux);
  await send(host, "Mira", "Delegate");
  await until(() => requests.Mira?.length === 3 && idle(host, "Mira") && idle(host, "Kit"), "legacy debt fallback");
  assert.equal(requests.Kit!.length, 3);
  assert.match(JSON.stringify(requests.Mira![2]), /Result 42/);
  assert.deepEqual(rows(state, "SELECT count(*) FROM debts"), [[0]]);
  assert.deepEqual(rows(state, "SELECT count(*) FROM messages WHERE body LIKE 'Kit finished its run:%'"), [[1]]);
});

test("nested groups include filtered terminal command evidence, skipping nonmatching siblings", async () => {
  const state = tempDir("select-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("monitor", { command: "exit 7" }),
      call("select", {
        all: [
          {
            any: [
              { command_exit: { id: 1, success: true } },
              { command_exit: { id: 1, state: "exited", exit_code: 7, success: false } },
            ],
          },
          { timeout_ms: 30 },
        ],
        timeout_ms: 3000,
      }),
      say("Matched"),
    ],
  });
  const host = await startHost(state, tempDir("select-work-"), faux);
  await send(host, "Mira", "Monitor");
  await until(() => requests.Mira?.length === 3 && idle(host, "Mira"), "nested all satisfied");
  assert.equal(waitCount(state), 0);
  assert.deepEqual(JSON.parse(resumes(state)[0]!.slice("Select resumed: ".length)), {
    all: [
      { index: 0, event: { any: [{ index: 1, event: { command_exit: { id: 1, state: "exited", exit_code: 7 } } }] } },
      { index: 1, event: { timeout_ms: 30 } },
    ],
  });
});

test("elapsed nested timer is durable across restart and waits for its all sibling", async () => {
  const state = tempDir("select-state-");
  const work = tempDir("select-work-");
  const first = scriptedProvider({
    Mira: [call("select", { any: [{ all: [{ timeout_ms: 100 }, { task_status: { task: 1, status: "ready" } }] }] })],
  });
  const host = await startHost(state, work, first.faux);
  await host.call(null, "task_create", { title: "Test" });
  await send(host, "Mira", "Wait");
  await until(() => waitCount(state) === 1 && idle(host, "Mira"), "nested timer arm");
  await host.stop();
  await new Promise((resolve) => setTimeout(resolve, 150));
  const second = scriptedProvider({ Mira: [say("Resumed")] });
  const restarted = await startHost(state, work, second.faux);
  assert.equal(waitCount(state), 1);
  await restarted.call(null, "task_status", { task: 1, status: "ready" });
  await until(() => second.requests.Mira?.length === 1 && idle(restarted, "Mira"), "both nested conditions met");
  assert.equal(waitCount(state), 0);
  assert.equal(resumes(state).length, 1);
  assert.match(resumes(state)[0]!, /"timeout_ms":100/);
  assert.match(resumes(state)[0]!, /"task_status"/);
});

test("completion filter ignores stale success and newer failure, then returns explicit success", async () => {
  const state = tempDir("select-state-");
  let cursor = "0";
  const { faux, requests } = scriptedProvider({
    Kit: [
      call("exit", { outcome: "success", result: { old: true } }),
      call("exit", { outcome: "failure" }),
      call("exit", { outcome: "success", result: { answer: 42 } }),
    ],
    Mira: [
      call("select", () => ({ all: [{ run_completion: { agent: "Kit", outcome: "success", after: cursor } }] })),
      say("Matched"),
    ],
  });
  const host = await startHost(state, tempDir("select-work-"), faux);
  await host.call(null, "spawn", { name: "Kit", message: "First assignment" });
  await until(() => requests.Kit?.length === 1 && idle(host, "Kit"), "old successful run");
  cursor = String((await host.call(null, "runs", { agent: "Kit" })).cursor);
  assert.notEqual(cursor, "0");
  await send(host, "Mira", "Wait for new success");
  await until(() => waitCount(state) === 1 && idle(host, "Mira"), "stale success ignored");
  await send(host, "Kit", "Second assignment");
  await until(() => requests.Kit?.length === 2 && idle(host, "Kit"), "failed run");
  assert.equal(waitCount(state), 1);
  assert.equal(requests.Mira!.length, 1);
  await send(host, "Kit", "Third assignment");
  await until(() => requests.Mira?.length === 2 && idle(host, "Mira"), "new successful run");
  assert.match(resumes(state)[0]!, /"run_completion"/);
  assert.match(resumes(state)[0]!, /"answer":42/);
  assert.equal(waitCount(state), 0);
});

test("documented first delegated task produces a recorded run and task result", async () => {
  const state = tempDir("delegated-task-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("task_create", { title: "Check a sum", body: "Independently compute 6 + 7." }),
      call("task_join", { task: 1 }),
      call("spawn", { name: "Checker", task: 1, message: "Compute 6 + 7 independently, then exit with the result." }),
      call("select", { any: [{ run_completion: { agent: "Checker", after: "0" } }], timeout_ms: 60000 }),
      call("runs", { agent: "Checker" }),
      call("task_status", {
        task: 1,
        status: "closed",
        completion: "success",
        outcome: "Independent sum checked",
        result: { sum: 13 },
      }),
      say("The independently checked sum is 13."),
    ],
    Checker: [call("exit", { outcome: "success", result: { sum: 13 }, to: ["Mira"] })],
  });
  const host = await startHost(state, tempDir("delegated-task-work-"), faux);
  await send(host, "Mira", "Check a sum with an independent peer.");
  await until(() => requests.Mira?.length === 7 && idle(host, "Mira"), "delegated result reported");
  assert.match(resumes(state)[0]!, /"run_completion"/);
  assert.match(resumes(state)[0]!, /"sum":13/);
  const result = await host.call(null, "task_results", { task: 1 });
  assert.match(result.text, /"outcome":"success"/);
  assert.match(result.text, /"sum":13/);
});

test("malformed and oversized nested expressions fail before waiting", async () => {
  const state = tempDir("select-state-");
  type Deep = { timeout_ms: number } | { any: Deep[] };
  let deep: Deep = { timeout_ms: 0 };
  for (let index = 0; index < 33; index++) deep = { any: [deep] };
  const invalid = [
    { any: [{ all: [{ message: {}, lock_release: "x" }] }] },
    { any: [{ all: [{ any: [] }] }] },
    { any: [{ all: [{ command_exit: { id: "wrong" } }] }] },
    { any: [{ all: [{ timeout_ms: -1 }] }] },
    { any: [deep] },
    { any: [{ all: Array.from({ length: 1024 }, () => ({ timeout_ms: 0 })) }] },
  ];
  const { faux, requests } = scriptedProvider({
    Mira: [...invalid.map((input) => call("select", input)), say("Done")],
  });
  const host = await startHost(state, tempDir("select-work-"), faux);
  await send(host, "Mira", "Validate nested expressions");
  await until(() => requests.Mira?.length === invalid.length + 1 && idle(host, "Mira"), "validation errors returned");
  assert.equal(waitCount(state), 0);
  assert.equal(resumes(state).length, 0);
  assert.match(JSON.stringify(requests.Mira![invalid.length]), /Invalid select event/);
  assert.match(JSON.stringify(requests.Mira![invalid.length]), /Select allows at most 32 levels and 1024 event nodes/);
});

test("model and API validation coerce a single event into an array", () => {
  const operation = {
    name: "select",
    description: "",
    parameters: selectParameters,
  };
  assert.deepEqual(validate(operation, { any: { lock_release: "gate" } }), { any: [{ lock_release: "gate" }] });
});

test("a watcher reports failed activation once and the pending resume survives retry", async () => {
  const state = tempDir("select-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [call("select", { any: [{ task_status: { task: 1, status: "ready" } }] }), say("Resumed")],
  });
  const host = await startHost(state, tempDir("select-work-"), faux);
  const { id } = host.store.requireTrajectory("Mira");
  await host.call(null, "task_create", { title: "Test" });
  await send(host, "Mira", "Wait");
  await until(() => waitCount(state) === 1 && !host.sessions().includes(id), "wait released session");
  host.store.setTrajectoryModel(id, "gone/model", null);
  const tail = host.entries("Mira").at(-1)!;
  await host.call(null, "task_status", { task: 1, status: "ready" });
  await until(() => host.entries("Mira").length > tail.seq + 1, "activation error");
  await assert.rejects(host.deliver(host.store.requireTrajectory("Mira")), /Unknown model gone\/model/);
  assert.ok(!host.sessions().includes(id));
  const errors = host.entries("Mira").slice(tail.seq + 1);
  assert.equal(errors.length, 1);
  const { entry } = errors[0]!;
  assert.ok(entry.type === "custom" && entry.customType === "host_error");
  assert.equal(entry.parentId, tail.entry.id);
  assert.match(JSON.stringify(entry.data), /Unknown model gone\/model/);
  host.store.setTrajectoryModel(id, null, null);
  await host.deliver(host.store.requireTrajectory("Mira"));
  await until(() => requests.Mira?.length === 2 && idle(host, "Mira"), "retry resumed");
  assert.equal(resumes(state).length, 1);
  assert.match(JSON.stringify(requests.Mira![1]), /Select resumed:/);
  assert.doesNotMatch(JSON.stringify(requests.Mira![1]), /Unknown model/);
});

test("loopback select matches without consuming mail or replacing a model wait, cancels on disconnect", async () => {
  const work = tempDir("select-work-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", { command: "printenv APPLE_PI_TOKEN > token" }),
      call("select", { any: [{ message: { from: "Mira" } }] }),
    ],
    Kit: [],
  });
  const host = await startHost(tempDir("select-state-"), work, faux);
  const server = await serve(host, 0, () => {});
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await send(host, "Mira", "Wait");
  await until(() => host.store.selectWaits().length && idle(host, "Mira"), "model wait");
  const modelWait = host.store.selectWaits();
  const token = readFileSync(join(work, "token"), "utf8").trim();
  const post = (input: unknown, signal?: AbortSignal) =>
    fetch(`${server.url}api/tools/select`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      body: JSON.stringify(input),
      ...(signal ? { signal } : {}),
    });
  const controller = new AbortController();
  const cancelled = post({ timeout_ms: 60000 }, controller.signal);
  const request = post({
    all: [{ any: [{ message: { from: "local/Kit" } }] }, { timeout_ms: 10 }, { peer: { host: "local", online: true } }],
    timeout_ms: 5000,
  });
  await until(() => host.store.scriptSelects.size === 2, "two independent HTTP waits");
  controller.abort();
  await assert.rejects(cancelled, /abort/i);
  await until(() => host.store.scriptSelects.size === 1, "disconnect cleanup");
  const { id } = await host.call("Kit", "send", { to: ["Mira"], message: "script match", quiet: true });
  const response = await request;
  assert.equal(response.status, 200);
  assert.equal((await response.json()).reason.all[0].event.any[0].event.message, id);
  assert.deepEqual((await (await post({ any: [{ message: { from: "Kit" } }], timeout_ms: 0 })).json()).reason, {
    any: [{ index: 0, event: { message: id } }],
  });
  assert.deepEqual((await (await post({ timeout_ms: 5 })).json()).reason, { timeout: true });
  assert.deepEqual(host.store.selectWaits(), modelWait);
  assert.equal(host.store.scriptSelects.size, 0);
  assert.equal(requests.Mira!.length, 2);
  assert.equal((await post({ any: [{ delivery: { id } }] })).status, 400);
  const accepted = await host.call("Kit", "select", { any: [{ delivery: { id } }], timeout_ms: 0 });
  assert.deepEqual(accepted.reason, { any: [{ index: 0, event: { delivery: { id, status: "accepted" } } }] });
});
