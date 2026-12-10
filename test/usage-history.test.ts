import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { UsageHistory } from "../src/core/usage-history.ts";
import { openStore } from "../src/store.ts";
import { humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const stack = { base_seq: -1, messages: [], origin: "start" as const, note: null };

test("historical usage counts original responses and dispatches, separately from current model and task focus", () => {
  const root = tempDir("usage-history-");
  const store = openStore(join(root, "workspace.db"));
  try {
    store.claimHost({ id: "host", hostname: "local", pid: 1, state_dir: root }, () => false);
    const task = store.addTask({ title: "original owner", dir: null, parent_id: null, created_by: null }, root).id;
    const other = store.addTask({ title: "new focus", dir: null, parent_id: task, created_by: null }, root).id;
    store.addTrajectory({ id: "one", name: "One", started_by: null, cwd: root }, stack, undefined, task);
    const append = (id: string, seq: number, cost: number | null, at = new Date().toISOString(), tool = false) => {
      const message = fauxAssistantMessage(tool ? [fauxToolCall("yield", {})] : "ok");
      if (cost === null) delete (message as Partial<typeof message>).usage;
      else {
        message.usage = {
          input: 10,
          output: 20,
          cacheRead: 30,
          cacheWrite: 40,
          totalTokens: 100,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
        };
      }
      store.addEntry(id, seq, { type: "message", id: `${id}-${seq}`, parentId: null, timestamp: at, message });
    };
    // A response prior to run ownership remains unknown rather than being charged to a later task.
    append("one", 0, 3, "2000-01-01T00:00:00.000Z");
    const run = store.coordination.start("host", "one", []);
    store.joinTask(other, "one", 0, false);
    const inference = store.addInference({
      trajectory_id: "one",
      host_id: "host",
      leaf_entry_id: "one-0",
      model: "other/dispatch-model",
      effort: "none",
      stack_version_id: store.latestStackVersion("one").id,
      through_seq: 0,
      readings: "",
      request_sha256: "test",
      context_tokens: 500,
    });
    store.setInferenceOutcome(inference, "error", "provider refused");
    append("one", 1, 2, undefined, true);
    append("one", 2, null);
    store.coordination.end(run, { outcome: "success" });
    store.addTrajectory(
      { id: "two", name: "Two", started_by: null, parent_id: "one", parent_seq: 2, cwd: root },
      { ...stack, base_seq: 2 },
    );
    const wake = (kind: "message" | "watcher") =>
      store.acceptMessage(
        {
          send_id: null,
          sender_id: "one",
          task_id: null,
          kind,
          body: "wake",
          is_request: false,
          responder_id: null,
          answers: null,
        },
        [],
      ).id;
    const second = store.coordination.start("host", "two", [wake("message"), wake("watcher")]);
    append("two", 3, 0);
    store.coordination.end(second, { outcome: "success" });
    const asOf = new Date(Date.now() + 1000);
    const all = store.usageHistory("all", "agent", asOf);
    assert.equal(all.total.responses, 4, "fork ancestors are not counted again");
    assert.equal(all.total.cost, 5);
    assert.equal(all.total.unknownCost, 1);
    assert.equal(all.total.unknownTokens, 1);
    assert.deepEqual([all.total.input, all.total.output, all.total.cacheRead, all.total.cacheWrite], [30, 60, 90, 120]);
    assert.deepEqual(
      [all.total.dispatches, all.total.errors, all.total.contextSum, all.total.contextMax],
      [1, 1, 500, 500],
    );
    assert.equal(all.rows.find((row) => row.label === "Two")?.responses, 1);
    assert.equal(all.coordination.runs, 2);
    assert.deepEqual(
      [all.coordination.peer, all.coordination.watcher, all.coordination.peerOrWatcherNoTool],
      [1, 1, 1],
    );
    assert.equal(all.coordination.noTool, 1, "the assistant tool call is counted from the original run span");
    const recent = store.usageHistory("24h", "task", asOf);
    assert.equal(recent.total.responses, 3);
    assert.deepEqual(
      recent.rows.map((row) => [row.label, row.responses, row.dispatches, row.cost]),
      [
        [`#${task} original owner`, 2, 1, 2],
        ["No task", 1, 0, 0],
      ],
    );
    const tasks = store.usageHistory("all", "task", asOf);
    assert.equal(tasks.rows.find((row) => row.label === "Unknown task owner")?.cost, 3);
    assert.ok(!tasks.rows.some((row) => row.label.includes("new focus")));
    const models = store.usageHistory("all", "model", asOf);
    assert.deepEqual(
      models.rows.map((row) => [row.label, row.responses, row.dispatches]),
      [
        ["faux/faux-1", 4, 0],
        ["other/dispatch-model", 0, 1],
      ],
    );
    assert.equal(store.usageHistory("all", "day", asOf).rows.at(-1)?.label, "2000-01-01");
    assert.equal(store.usageHistory("24h", "agent", new Date("1999-01-01")).total.responses, 0);
    store.retire(["one"]);
    store.addTrajectory({ id: "new-one", name: "One", started_by: null, cwd: root }, stack);
    append("new-one", 0, 0);
    const reused = store.usageHistory("all", "agent", asOf);
    assert.equal(reused.rows.find((row) => row.key === "one")?.label, "One (retired · one)");
    assert.equal(reused.rows.find((row) => row.key === "new-one")?.label, "One");
  } finally {
    store.close();
  }
});

test("usage history slices the latest events and identifies truncated samples", () => {
  const root = tempDir("usage-bounds-");
  const path = join(root, "workspace.db");
  const store = openStore(path);
  try {
    store.addTrajectory({ id: "one", name: "One", started_by: null, cwd: root }, stack);
    const stackId = store.latestStackVersion("one").id;
    // Seed a large history directly, without measuring the time to write its unrelated search index.
    const db = new DatabaseSync(path);
    try {
      db.exec("BEGIN");
      const addEntry = db.prepare(
        `INSERT INTO entries VALUES ('one', ?, ?, NULL, 'message', 'assistant', 'self', ?, ?)`,
      );
      const addTime = db.prepare(`INSERT INTO entry_times VALUES ('one', ?, ?, 'assistant')`);
      const addUsage = db.prepare(`INSERT INTO entry_usage VALUES ('one', ?, 1, 2, 3, 4, ?)`);
      const count = 10002;
      for (let i = 0; i < count; i++) {
        const at = new Date(Date.UTC(2020, 0, 1, 0, 0, i * 900)).toISOString();
        addEntry.run(i, `entry-${i}`, JSON.stringify({ message: { provider: "faux", model: "faux-1" } }), stackId);
        addTime.run(i, at);
        addUsage.run(i, i < 2 ? 100 : 1);
      }
      db.exec("COMMIT");
    } finally {
      db.close();
    }
    const history = store.usageHistory("all", "agent");
    assert.equal(history.responseLimited, true);
    assert.equal(history.dispatchLimited, false);
    assert.equal(history.total.responses, history.sampleLimit);
    assert.equal(history.total.cost, 10000, "two oldest events excluded");
    const days = store.usageHistory("all", "day");
    assert.equal(days.rows.length, 100);
    assert.ok(days.omittedGroups > 0);
    assert.equal(days.total.responses, history.total.responses, "omitted groups remain in totals");
  } finally {
    store.close();
  }
});

test("usage history endpoint is authenticated, fixed and read-only", async () => {
  const host = await startHost(
    tempDir("usage-http-"),
    tempDir("usage-work-"),
    scriptedProvider({ Mira: [say("hello")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "hello");
  await settled(host);
  const path = `${server.url}api/usage`;
  const headers = { authorization: `Bearer ${await humanToken(server)}` };
  assert.equal((await fetch(path)).status, 401);
  assert.equal((await fetch(`${path}?period=bad`, { headers })).status, 400);
  assert.equal((await fetch(`${path}?group=bad`, { headers })).status, 400);
  assert.equal((await fetch(path, { method: "POST", headers })).status, 404);
  const response = await fetch(`${path}?period=all&group=agent`, { headers });
  assert.equal(response.status, 200);
  const history = (await response.json()) as UsageHistory;
  assert.ok(history.rows.some((row) => row.label === "Mira" && row.responses === 1 && row.dispatches === 1));
  assert.equal(history.total.unknownCost, 0, "recorded zero cost is known");
});
