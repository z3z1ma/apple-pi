import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createNetworkMail } from "../src/network-mail.ts";
import { openStore } from "../src/store.ts";
import { createTasks } from "../src/tasks.ts";
import { rows, tempDir } from "./harness.ts";

function fixture(t: TestContext) {
  const cwd = tempDir("supervisor-mail-");
  const store = openStore(join(cwd, "workspace.db"));
  t.after(() => store.close());
  function add(name: string, started_by: string | null = null) {
    const id = randomUUID();
    store.addTrajectory({ id, name, started_by, cwd }, { base_seq: -1, origin: "start", note: null, messages: [] });
    return store.requireTrajectory(name);
  }
  const root = add("Observer");
  store.registerSupervisor(root.id);
  const child = add("Scout", root.id);
  const worker = add("Worker");
  const hooks = { store, deliver: t.mock.fn(async () => {}), changed: () => {} };
  const tasks = createTasks({ ...hooks, tasksRoot: cwd, attention() {}, read: async () => ({ rows: [] }) });
  return { ...hooks, root, child, worker, cwd, tasks };
}

test("background agents are not recipients, even as responders or task participants", async (t) => {
  const { store, root, child, worker, tasks, deliver } = fixture(t);
  const message = "Review this";
  await assert.rejects(tasks.send(null, { to: [root.name], message }), /Supervisor/);
  await assert.rejects(tasks.send(worker, { to: [child.id], message, quiet: true }), /Supervisor/);
  await assert.rejects(tasks.send(worker, { request: root.id, message }), /Supervisor/);
  await assert.rejects(tasks.send(child, { request: worker.id, message }), /Supervisor/);
  await assert.rejects(tasks.send(root, { request: worker.name, message }), /Supervisor/);
  const { id: task } = store.addTask({ title: "Shared", dir: null, parent_id: null, created_by: null }, root.cwd);
  for (const agent of [root, child, worker]) store.joinTask(task, agent.id, 0, false);
  const result = await tasks.send(null, { task, broadcast: true, message });
  assert.deepEqual(result.recipients, [{ trajectory_id: worker.id, reason: "participant", wake: true }]);
  assert.equal(deliver.mock.callCount(), 1);
  assert.deepEqual(store.pendingDeliveries(root.id), []);
  assert.deepEqual(store.pendingDeliveries(child.id), []);
});

test("steering is one-way, internal delegation and decision answers still reach the family", async (t) => {
  const { store, root, child, worker, tasks, cwd } = fixture(t);
  await tasks.send(root, { to: [worker.name, child.id], message: "Investigate", wake: true });
  assert.equal(store.pendingDeliveries(worker.id)[0]?.wake, 1);
  assert.deepEqual(rows(cwd, "SELECT debtor_id, creditor_id FROM debts"), [[child.id, root.id]]);
  await tasks.send(child, { to: [root.id], message: "Done" });
  assert.deepEqual(rows(cwd, "SELECT * FROM debts"), []);
  store.addFact(root.id, "Review now", { wake: true });
  const { id } = store.elicitations.create(root.id, null, {
    title: "Launch?",
    fields: [{ kind: "boolean", id: "go", label: "Proceed?" }],
  });
  store.elicitations.answer(id, { go: true });
  assert.deepEqual(
    store.pendingDeliveries(root.id).map((m) => [m.kind, m.wake]),
    [
      ["message", 0],
      ["note", 1],
      ["note", 1],
    ],
  );
});

test("peer discovery omits the family and known UUIDs cannot receive even same-owner network mail", async (t) => {
  const { store, tasks, root, child, worker, deliver, changed } = fixture(t);
  const self = { id: "here", owner: "owner", host: "local", user: "user" };
  const peer = { ...self, id: "there" };
  const mail = createNetworkMail({
    store,
    deliver,
    changed,
    installation: "test",
    localSend: tasks.operations.find((op) => op.name === "send")!,
    config: { ...self, kind: "peer", token: "test", url: "wss://example.org" },
    network: () => {
      throw new Error("unexpected outbound traffic");
    },
  });
  assert.deepEqual(
    ((await mail.receive(peer, { kind: "directory" })) as { id: string }[]).map((a) => a.id),
    [worker.id],
  );
  assert.equal(await mail.receive(peer, { kind: "resolve", name: root.name }), null);
  assert.equal(mail.canWrite(peer, child.id), false);
  const message = {
    kind: "send",
    id: randomUUID(),
    target: child.id,
    actor: null,
    request: false,
    wake: true,
    message: "Hello",
  };
  await assert.rejects(mail.receive(peer, message), /unavailable/);
  assert.equal(deliver.mock.callCount(), 0);
  assert.deepEqual(store.pendingDeliveries(child.id), []);
});
