import assert from "node:assert/strict";
import { test } from "node:test";
import type { Host } from "../src/host.ts";
import type { TaskCompletion } from "../src/core/task-outcome.ts";
import { call, rows, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

async function history(host: Host, task = 1) {
  return JSON.parse((await host.call(null, "task_completions", { task })).text) as {
    task: number;
    cursor: string;
    completions: TaskCompletion[];
  };
}

test("task completions retain explicit outcomes and JSON results through reopen and restart", async () => {
  const state = tempDir("task-completions-state-");
  const work = tempDir("task-completions-work-");
  const host = await startHost(state, work, scriptedProvider({ Mira: [] }).faux);
  await host.call(null, "create_task", { title: "Build" });
  assert.deepEqual(await history(host), { task: 1, cursor: "0", completions: [] });
  await assert.rejects(host.call(null, "set_task_status", { task: 1, status: "closed" }), /Closing a task needs/);
  await assert.rejects(
    host.call(null, "set_task_status", { task: 1, status: "ready", completion: "success" }),
    /require closed/,
  );
  await assert.rejects(
    host.call(null, "set_task_status", { task: 1, status: "ready", result: null }),
    /require closed/,
  );
  await host.call(null, "set_task_status", { task: 1, status: "closed", outcome: "Legacy summary" });
  const legacy = (await history(host)).completions[0]!;
  assert.deepEqual([legacy.outcome, legacy.detail, legacy.result], ["unspecified", "Legacy summary", null]);
  await host.call(null, "set_task_status", { task: 1, status: "ready" });
  assert.deepEqual(await history(host), { task: 1, cursor: legacy.id, completions: [legacy] });
  const result = { artifacts: ["file", false, null], nested: { n: 0 } };
  const closed = await host.call("Mira", "set_task_status", {
    task: 1,
    status: "closed",
    completion: "failure",
    outcome: "Checks failed",
    result,
  });
  const failure = (await history(host)).completions[0]!;
  assert.deepEqual(closed.completion, failure);
  assert.deepEqual([failure.outcome, failure.result, failure.detail], ["failure", result, "Checks failed"]);
  assert.ok(failure.changedBy);
  assert.ok(BigInt(failure.id) > BigInt(legacy.id));
  await host.call(null, "set_task_status", { task: 1, status: "draft" });
  await host.call(null, "set_task_status", { task: 1, status: "closed", completion: "success", result: false });
  const snapshot = await history(host);
  assert.deepEqual(
    snapshot.completions.map(({ outcome, result }) => [outcome, result]),
    [
      ["success", false],
      ["failure", result],
      ["unspecified", null],
    ],
  );
  assert.equal(snapshot.cursor, snapshot.completions[0]!.id);
  await host.stop();
  const restarted = await startHost(state, work, scriptedProvider({ Mira: [] }).faux);
  assert.deepEqual(await history(restarted), snapshot);
});

test("task_completion with after ignores previous closure and wrong outcome, exact ID remains matchable after reopening", async () => {
  const state = tempDir("task-completion-select-");
  let previous = "0";
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("select", () => ({ any: [{ task_completion: { task: 1, outcome: "success", after: previous } }] })),
      call("select", () => ({
        all: [{ task_completion: { task: 1, completionId: previous } }, { task_status: { task: 1, status: "ready" } }],
      })),
      call("finish", { outcome: "success" }),
    ],
  });
  const host = await startHost(state, tempDir("task-completion-select-work-"), faux);
  await host.call(null, "create_task", { title: "Build" });
  await host.call(null, "set_task_status", { task: 1, status: "closed", completion: "success" });
  previous = (await history(host)).cursor;
  await host.call(null, "set_task_status", { task: 1, status: "ready" });
  const waiting = () =>
    rows(state, "SELECT count(*) FROM select_waits")[0]?.[0] === 1 &&
    host.state().trajectories.find((t) => t.name === "Mira")?.state === "idle";
  await send(host, "Mira", "Wait for new success");
  await until(waiting, "first durable wait");
  await host.call(null, "set_task_status", { task: 1, status: "closed", completion: "cancelled" });
  assert.ok(waiting());
  await host.call(null, "set_task_status", { task: 1, status: "ready" });
  await host.call(null, "set_task_status", { task: 1, status: "closed", completion: "success", result: { output: 7 } });
  await until(() => requests.Mira?.length === 2 && waiting(), "second wait");
  await host.call(null, "set_task_status", { task: 1, status: "ready" });
  await until(() => requests.Mira?.length === 3 && !waiting(), "historical exact completion");
  const evidence = rows(state, "SELECT body FROM messages WHERE body LIKE 'Select resumed:%' ORDER BY id").map(
    ([body]) => JSON.parse(String(body).slice("Select resumed: ".length)),
  );
  assert.deepEqual(evidence[0].any[0].event.task_completion.result, { output: 7 });
  assert.equal(evidence[1].all[0].event.task_completion.id, previous);
});
