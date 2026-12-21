import assert from "node:assert/strict";
import { test } from "node:test";
import { call, rows, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

test("send and exit reject a human anywhere in the audience before delivering or pinning peers", async (t) => {
  const state = tempDir("agent-contact-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("exit", { to: ["Kit", "local/@HuMan"], message: "Blocked exit" }),
      call("exit", { message: "Finished" }),
    ],
    Kit: [call("yield", {})],
  });
  const host = await startHost(state, tempDir("contact-work-"), faux);
  t.after(() => host.stop());
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await send(host, "Mira", "Test the routes");
  await settled(host);
  assert.equal(requests.Mira?.length, 2);
  assert.match(JSON.stringify(requests.Mira![1]!.at(-1)), /elicit/);
  const message = "Blocked mail";
  for (const options of [
    { request: "human" },
    { request: "remote/person:solo" },
    { to: [" @person:solo "], quiet: true },
    { to: ["Kit", "remote/Agent", "local/human"], id: "batch" },
    { to: ["Kit"], request: "@HUMAN" },
  ]) {
    await assert.rejects(host.call("Mira", "send", { message, ...options }), /elicit/);
  }
  for (const options of [{ request: "human" }, { request: "Kit" }, { answers: 1 }])
    await assert.rejects(host.call(null, "send", { message, ...options }), /between agents/);
  assert.deepEqual(rows(state, "SELECT id FROM messages WHERE body LIKE 'Blocked %'"), []);
  assert.deepEqual(host.state().humanMail, []);
  // The rejected envelope must not consume the batch key.
  const retry = await host.call("Mira", "send", { to: ["Kit", "local/Kit"], id: "batch", message: "Safe" });
  assert.equal(retry.status, "accepted");
});

test("elicit notices notify the intended inbox, cite evidence, and never create a pending question", async (t) => {
  const state = tempDir("notice-");
  const { faux } = scriptedProvider({ Mira: [call("yield", {})] });
  const host = await startHost(state, tempDir("notice-work-"), faux);
  t.after(() => host.stop());
  await send(host, "Mira", "Notify");
  await settled(host);
  const notice = "Build completed";
  for (const options of [
    { notice: " " },
    { notice, title: "OK?" },
    { notice, to: "Mira" },
    { notice, refs: ["not a reference"] },
  ])
    await assert.rejects(host.call("Mira", "elicit", options));
  const task = await host.call("Mira", "task_create", { title: "Build" });
  const refs = [`task:${task.id}`];
  const result = await host.call("Mira", "elicit", { notice, to: "person:solo", task: task.id, refs });
  assert.equal(result.ref, `message:${result.id}`);
  const snapshot = host.state();
  assert.deepEqual(snapshot.elicitations, []);
  assert.equal(snapshot.humanMail?.length, 1);
  assert.deepEqual(snapshot.humanMail![0]!.recipients, ["person:solo"]);
  assert.equal(snapshot.attention.at(-1)?.personId, "solo");
  assert.deepEqual(rows(state, "SELECT task_id, refs, is_request FROM messages WHERE body='Build completed'"), [
    [task.id, JSON.stringify(refs), 0],
  ]);
});

test("closing a task reports cancellation of its human decisions", async (t) => {
  const { faux } = scriptedProvider({ Mira: [call("yield", {})] });
  const host = await startHost(tempDir("close-decision-"), tempDir("close-decision-work-"), faux);
  t.after(() => host.stop());
  await send(host, "Mira", "Check approval");
  await settled(host);
  const { id: task } = await host.call("Mira", "task_create", { title: "Release" });
  await host.call("Mira", "elicit", { task, title: "Where should it go?", to: "person:solo" });
  const result = await host.call("Mira", "task_status", { task, status: "closed", completion: "success" });
  assert.deepEqual(result.openRequests, []);
  assert.ok(Array.isArray(result.cancelledDecisions));
  assert.deepEqual(
    result.cancelledDecisions.map((d: object) => ({ ...d })),
    [{ id: 1, responder: "person:solo" }],
  );
  assert.match(result.text, /decision:1/);
  assert.equal(host.store.coordination.report().tasks[0]?.pending_decisions, 0);
  assert.equal(host.state().elicitations?.length, 0);
});
