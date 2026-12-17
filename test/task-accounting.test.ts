import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { openStore } from "../src/store.ts";
import { armSelect, resolveSelect } from "../src/select.ts";
import { call, say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

const stack = { base_seq: -1, messages: [], origin: "start" as const, note: null };

test("ownership is a durable dispatch fact, with disjoint direct usage and hierarchical rollups", () => {
  const root = tempDir("task-accounting-");
  const path = join(root, "workspace.db");
  let store = openStore(path);
  store.claimHost({ id: "host", hostname: "local", pid: 1, state_dir: root }, () => false);
  const task = (title: string, parent_id: number | null) =>
    store.addTask({ title, dir: null, parent_id, created_by: null }, root).id;
  const parent = task("parent", null),
    child = task("child", parent),
    other = task("other", null);
  const add = (id: string, started_by: string | null, owner?: number) =>
    store.addTrajectory({ id, name: id, started_by, cwd: root }, stack, undefined, owner);
  add("agent", null, child);
  add("observer", null);
  const spend = (id: string, seq: number, cost: number | null) => {
    const message = fauxAssistantMessage("ok");
    if (cost === null) delete (message as any).usage;
    else message.usage.cost.total = cost;
    store.addEntry(id, seq, {
      type: "message",
      id: `${id}-${seq}`,
      parentId: null,
      timestamp: new Date().toISOString(),
      message,
    });
  };
  spend("agent", 0, 99); // Outside a recorded run; not charged retroactively.
  store.accounting.setTaskBudget(parent, { usd: 1, responses: 2, max_concurrent_runs: 1, max_active_commands: 1 });
  const run = store.coordination.start("host", "agent", []);
  assert.equal(store.accounting.owner(run), child);
  assert.match(store.accounting.runLimit(child)!, /1\/1/);
  store.joinTask(other, "agent", 0, false);
  assert.equal(store.accounting.prospectiveOwner("agent"), other);
  assert.equal(store.accounting.owner(run), child, "focus changes cannot change this run's owner");
  spend("agent", 1, 1);
  spend("agent", 2, null);
  const cmd = {
    trajectory_id: "agent",
    host_id: "host",
    call_id: "cmd",
    command: "true",
    background: true,
    steer_lines: false,
    load: 2,
    expect: null,
    dir: root,
  };
  const command = store.addCommand(cmd);
  store.accounting.setTaskBudget(child, { responses: 3 });
  assert.deepEqual(
    store.accounting
      .taskBudgetReadings(child)
      .map(({ task_id, spent, completed, unknown, active_runs, active_commands }) => [
        task_id,
        spent,
        completed,
        unknown,
        active_runs,
        active_commands,
      ]),
    [
      [parent, 1, 2, 1, 1, 1],
      [child, 1, 2, 1, 1, 1],
    ],
  );
  assert.equal(store.accounting.budgetReached(child, "responses"), false);
  assert.equal(store.accounting.budgetReached(child, "responses", 0.5), true);
  assert.throws(() => store.addCommand({ ...cmd, call_id: "cmd2" }), /limit reached/);
  // The service/operation owner can happen to have a concurrent run. A host-launched extension
  // script is not part of that run, nor may its launch be refused by that run's command cap.
  const extension = store.addCommand({ ...cmd, call_id: "file:/service@revision" });
  assert.equal(store.accounting.taskUsage(parent).subtree.active_commands, 1);
  store.endCommand(extension.id, "exited", 0, false);
  const leaf = store.accounting.taskUsage(child);
  assert.deepEqual(leaf.direct, leaf.subtree);
  assert.equal(store.accounting.taskUsage(parent).direct.responses, 0);
  assert.equal(store.accounting.taskUsage(parent).subtree.responses, 2);
  assert.equal(store.accounting.taskUsage(parent).subtree.unknown_cost, 1);
  assert.equal(store.accounting.taskUsage(parent).subtree.usd, 1);
  assert.equal(store.accounting.taskUsage(other).subtree.responses, 0);
  assert.equal(store.accounting.budgetReached(parent, "usd"), true);
  assert.equal(store.accounting.budgetReached(parent, "responses", 1.5), false);
  armSelect(store, "observer", { any: [{ task_budget: { task: parent, dimension: "responses", threshold: 1.5 } }] });
  assert.equal(resolveSelect(store, "observer"), false);
  armSelect(store, "observer", { any: [{ task_budget: { task: parent, dimension: "usd" } }] });
  assert.equal(resolveSelect(store, "observer"), true);
  assert.equal(store.accounting.budgetReached(child, "usd"), false, "threshold is against own envelope");
  store.coordination.end(run, { outcome: "success" });
  const reading = store.accounting.taskBudgetReadings(child)[0]!;
  assert.equal(reading.active_runs, 0);
  assert.equal(reading.active_commands, 1);
  assert.equal(store.accounting.runLimit(child), null);
  assert.equal(store.accounting.taskUsage(parent).subtree.active_commands, 1, "background command survives run");
  const run2 = store.coordination.start("host", "agent", []);
  assert.equal(store.accounting.owner(run2), other);
  spend("agent", 3, 3);
  store.coordination.end(run2, { outcome: "success" });
  store.endCommand(command.id, "exited", 0, false);
  store.leaveTask(other, "agent", 3);
  assert.equal(store.accounting.prospectiveOwner("agent"), null, "leaving focus does not restore spawn owner");
  store.accounting.setTaskBudget(parent, {});
  assert.equal(store.accounting.budgetReached(parent, "usd"), false);
  store.accounting.setTaskBudget(parent, { usd: 0.5 });
  assert.equal(store.accounting.budgetReached(parent, "usd"), true, "target update never resets recorded usage");
  store.close();
  store = openStore(path);
  assert.equal(store.accounting.owner(run), child);
  assert.equal(store.accounting.taskUsage(parent).subtree.usd, 1);
  assert.equal(store.accounting.taskUsage(other).direct.usd, 3);
  assert.equal(store.accounting.taskUsage(parent).subtree.active_commands, 0);
  store.close();
});

test("explicit spawn assignment reaches inference readings independently of membership", async () => {
  const { faux, readings } = scriptedProvider({
    Mira: [say("idle")],
    Kid: [call("task_join", { task: 2 }), say("done"), say("next run")],
  });
  const host = await startHost(tempDir("task-account-host-"), tempDir("task-account-work-"), faux);
  await host.call(null, "task_create", { title: "first", budget: { responses: 0 } });
  await host.call(null, "task_create", { title: "second" });
  await host.call(null, "spawn", { name: "Kid", task: 1, message: "go" });
  await settled(host);
  assert.match(readings.Kid![0]!, /run owner task 1/);
  assert.match(readings.Kid![1]!, /run owner task 1/);
  assert.match(readings.Kid![1]!, /focused task 2/);
  const first = host.store.accounting.taskUsage(1);
  assert.equal(first.direct.responses, 2);
  assert.equal(first.direct.inferences, 2);
  assert.equal(host.store.accounting.taskUsage(2).direct.responses, 0);
  await send(host, "Kid", "again");
  await settled(host);
  assert.match(readings.Kid![2]!, /run owner task 2/);
  assert.equal(host.store.accounting.taskUsage(2).direct.responses, 1);
});
