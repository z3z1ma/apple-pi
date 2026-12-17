import assert from "node:assert/strict";
import { test } from "node:test";
import { validateElicitationAnswer, validateElicitationSpec, type ElicitationSpec } from "../src/core/elicitation.ts";
import { call, rows, say, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

const options = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
];
const spec: ElicitationSpec = {
  title: "Pick a plan",
  fields: [
    { id: "why", label: "Why?", kind: "text" },
    { id: "enabled", label: "Enable?", kind: "boolean", default: true },
    { id: "cost", label: "Cost", kind: "number", required: false },
    { id: "one", label: "One", kind: "choice", options, allowCustom: true },
    { id: "many", label: "Pick many", kind: "multi_choice", options, min: 1, max: 2 },
    { id: "order", label: "Rank", kind: "ranked_choice", options, recommended: ["a", "b"] },
  ],
};
const answer = { why: "Reason", enabled: false, cost: 0, one: "custom", many: ["a"], order: ["b", "a"] };
const idle = (host: Awaited<ReturnType<typeof startHost>>, name: string) =>
  host.state().trajectories.find((t) => t.name === name)?.state === "idle";
const pendingWait = (state: string) => rows(state, "SELECT count(*) FROM select_waits")[0]?.[0] === 1;

test("typed elicitation validates specs and complete answers without filling defaults", () => {
  validateElicitationSpec(spec);
  validateElicitationAnswer(spec, answer);
  assert.throws(() => validateElicitationSpec({ ...spec, fields: [spec.fields[0], spec.fields[0]] }), /unique/);
  assert.throws(
    () => validateElicitationSpec({ ...spec, fields: [{ ...spec.fields[4], options: [options[0], options[0]] }] }),
    /duplicate/,
  );
  assert.throws(() => validateElicitationSpec({ ...spec, fields: [{ ...spec.fields[4], min: 2, max: 1 }] }), /limits/);
  assert.throws(
    () => validateElicitationSpec({ ...spec, fields: [{ ...spec.fields[5], recommended: ["a"] }] }),
    /Invalid answer/,
  );
  const { enabled: _, cost: _cost, ...withoutEnabled } = answer;
  assert.throws(() => validateElicitationAnswer(spec, withoutEnabled), /Missing answer for field enabled/);
  validateElicitationAnswer(spec, { ...withoutEnabled, enabled: false });
  for (const bad of [
    { why: " " },
    { cost: "0" },
    { many: [] },
    { many: ["a", "a"] },
    { many: ["z"] },
    { order: ["a"] },
    { other: true },
  ]) {
    assert.throws(() => validateElicitationAnswer(spec, { ...answer, ...bad }));
  }
});

test("elicitation persists across restart and resumes a select with structured answered evidence exactly once", async () => {
  const state = tempDir("elicitation-state-");
  const work = tempDir("elicitation-work-");
  const first = scriptedProvider({
    Mira: [call("elicit", spec), call("select", { any: [{ elicitation: { id: 1 } }] })],
  });
  const host = await startHost(state, work, first.faux);
  await send(host, "Mira", "Ask me");
  await until(() => pendingWait(state) && idle(host, "Mira"), "elicitation wait");
  const record = host.state().elicitations![0]!;
  assert.equal(record.status, "pending");
  assert.equal(record.requester, "Mira");
  assert.deepEqual(record.spec, spec);
  assert.equal(record.answer, null);
  await host.stop();
  const second = scriptedProvider({ Mira: [say("Received answer")], Kit: [] });
  const restarted = await startHost(state, work, second.faux);
  assert.equal(restarted.state().elicitations![0]!.id, 1);
  await restarted.call(null, "spawn", { name: "Kit", message: "" });
  await assert.rejects(restarted.call("Kit", "elicitation_cancel", { id: 1 }), /requester/);
  await assert.rejects(restarted.call("Kit", "elicitation_answer", { id: 1, answer }));
  await assert.rejects(restarted.call(null, "elicitation_answer", { id: 1, answer: {} }), /Missing answer/);
  assert.equal(restarted.state().elicitations![0]!.status, "pending");
  await restarted.call(null, "elicitation_answer", { id: 1, answer });
  await until(() => second.requests.Mira?.length === 1 && idle(restarted, "Mira"), "structured answer resume");
  assert.equal(pendingWait(state), false);
  assert.deepEqual(restarted.store.elicitations.get(1).answer, answer);
  assert.deepEqual(restarted.state().elicitations, []);
  const events = rows(state, "SELECT body FROM messages WHERE body LIKE 'Select resumed:%'");
  assert.equal(events.length, 1);
  assert.match(String(events[0]![0]), /"elicitation"/);
  assert.match(String(events[0]![0]), /"answer":/);
  await assert.rejects(restarted.call(null, "elicitation_answer", { id: 1, answer }), /already answered/);
  await assert.rejects(restarted.call(null, "elicitation_cancel", { id: 1 }), /already answered/);
});

test("a held requester remains held on cancellation; task closure cancels but retirement preserves pending forms", async () => {
  const state = tempDir("elicitation-state-");
  const { faux, requests } = scriptedProvider({ Mira: [call("elicit", spec), call("yield", {})], Kit: [] });
  const host = await startHost(state, tempDir("elicitation-work-"), faux);
  await send(host, "Mira", "Ask");
  await until(() => requests.Mira?.length === 2 && idle(host, "Mira"), "requester idle");
  await host.stopTrajectory("Mira");
  await host.call(null, "elicitation_cancel", { id: 1 });
  assert.equal(host.store.elicitations.get(1).status, "cancelled");
  assert.equal(host.state().trajectories.find((t) => t.name === "Mira")?.held, true);
  assert.equal(requests.Mira!.length, 2);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call(null, "task_create", { title: "Task" });
  await host.call("Kit", "elicit", { ...spec, task: 1 });
  await host.call("Kit", "elicit", spec);
  await host.call(null, "task_status", { task: 1, status: "closed", outcome: "Done" });
  assert.equal(host.store.elicitations.get(2).status, "cancelled");
  await host.stopTrajectory("Kit");
  await host.call(null, "retire", { names: ["Kit"] });
  assert.equal(host.store.elicitations.get(3).status, "pending");
  assert.deepEqual(
    host.state().elicitations?.map((e) => e.id),
    [3],
  );
  await host.call(null, "elicitation_answer", { id: 3, answer });
  assert.deepEqual(host.store.elicitations.get(3).answer, answer);
  assert.deepEqual(rows(state, "SELECT id FROM messages WHERE body LIKE 'Elicitation 3 %'"), []);
  assert.deepEqual(host.state().elicitations, []);
});
