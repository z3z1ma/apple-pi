import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { TeamLookup, TeamRequest, TeamSnapshot } from "../src/core/team.ts";
import { toTool, validate, type Caller } from "../src/operations.ts";
import { openStore } from "../src/store.ts";
import { teamOperations } from "../src/team-operations.ts";

function fixture(t: TestContext) {
  const store = openStore(":memory:");
  t.after(() => store.close());
  store.addTrajectory(
    { id: "ada", name: "Ada", started_by: null, cwd: process.cwd() },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  const caller: Caller = {
    trajectory: store.requireTrajectory("Ada"),
    cwd: process.cwd(),
    position: () => ({ seq: 1, entryId: null, callId: null }),
  };
  const lookups: TeamLookup[] = [];
  const requests: TeamRequest[] = [];
  const viewer = { address: "desk/ada", name: "Ada", owner: "sam" };
  const snapshot: TeamSnapshot = {
    viewer,
    hosts: ["desk", "dev"].map((id) => ({
      id,
      installation: id,
      name: id,
      owner: "sam",
      online: id === "desk",
      allowStart: true,
      lastSeen: 1,
      agents: [{ id: "ada", name: "Ada", state: "idle" }],
    })),
    people: [{ id: "sam", name: "Sam" }],
    tasks: [{ id: "T", title: "Report", body: "See evidence", revision: 3, members: [viewer.address], closed: false }],
    messages: [
      {
        id: "M",
        at: 1,
        from: viewer,
        to: [],
        task: "T",
        message: "Result",
        refs: ["desk:message:7"],
        artifact: { name: "report", text: "abc".repeat(20000) },
      },
    ],
    deliveries: [{ id: "D", target: "dev", from: viewer, status: "delivered", created: "dev/new" }],
  };
  const ops = teamOperations({
    async snapshot(actor, lookup) {
      if (lookup) lookups.push(lookup);
      assert.equal(actor, "ada");
      return snapshot;
    },
    async act(request, actor) {
      assert.equal(actor, "ada");
      requests.push(request);
      return { id: "receipt", text: "Queued: receipt" };
    },
  });
  const get = (name: string) => ops.find((op) => op.name === name)!;
  async function invoke(name: string, args: unknown, by = caller) {
    const op = get(name);
    return op.run(by, validate(op, args));
  }
  return { caller, requests, snapshot, get, invoke, lookups };
}

test("team directory disambiguates hosts and returns explicit evidence only on lookup; model preview stays bounded", async (t) => {
  const { get, invoke, caller, snapshot, lookups } = fixture(t);
  const directory = await invoke("team_directory", {});
  assert.match(directory.text, /desk\/ada/);
  assert.match(directory.text, /dev\/ada/);
  assert.match(directory.text, /person:sam/);
  assert.match(directory.text, /"online":false/);
  assert.doesNotMatch(directory.text, /abcabc/);
  const thread = await invoke("team_directory", { task: "T" });
  assert.deepEqual(thread.task, snapshot.tasks[0]);
  assert.match(thread.text, /"id":"M"/);
  const op = get("team_directory");
  const model = await toTool(op, caller).execute(
    "call",
    validate(op, { message: "M" }),
    undefined,
    undefined,
    {} as never,
  );
  assert.deepEqual(model.details.message, snapshot.messages[0]);
  assert.ok(model.details.text.length < 17000);
  assert.match(model.details.text, /Truncated/);
  assert.deepEqual(model.content, [{ type: "text", text: model.details.text }]);
  assert.match((await invoke("team_directory", { delivery: "D" })).text, /dev\/new/);
  assert.deepEqual(lookups, [{}, { task: "T" }, { message: "M" }, { delivery: "D" }]);
  await assert.rejects(invoke("team_directory", { message: "7" }), /unavailable/);
  await assert.rejects(invoke("team_directory", { task: "T", message: "M" }), /only one/);
});

test("busy hub previews retain recent IDs while structured fields retain all records", async (t) => {
  const { invoke, snapshot } = fixture(t);
  snapshot.messages = Array.from({ length: 100 }, (_, i) => ({ ...snapshot.messages[0]!, id: `message-${i}` }));
  const result = await invoke("team_directory", {});
  assert.match(result.text, /message-99/);
  assert.doesNotMatch(result.text, /message-0/);
  assert.ok(Array.isArray(result.messages));
  assert.equal(result.messages.length, 100);
});

test("team operations preserve actor, retry key, task revision and explicit wake and publication choices", async (t) => {
  const { invoke, requests } = fixture(t);
  const question = {
    id: "q",
    message: "Review?",
    request: "dev/ada",
    task: "T",
    refs: ["desk:message:7"],
    artifact: { name: "notes", text: "summary" },
  };
  const start = { id: "start", host: "dev", cwd: "/remote", message: "Investigate" };
  await invoke("team_send", question);
  await invoke("team_send", { id: "a", answers: "M", message: "Done" });
  await invoke("team_send", { id: "b", task: "T", broadcast: true, wake: true, message: "See update" });
  await invoke("team_send", { id: "c", task: "T", message: "Filed" });
  await invoke("team_task", { id: "d", action: "create", title: "More" });
  await invoke("team_task", { id: "e", action: "join", task: "T", revision: 3 });
  assert.deepEqual(await invoke("team_spawn", start), { id: "receipt", text: "Queued: receipt" });
  await invoke("team_spawn", start);
  assert.deepEqual(requests, [
    { kind: "send", ...question },
    { kind: "send", id: "a", answers: "M", message: "Done" },
    { kind: "send", id: "b", task: "T", broadcast: true, wake: true, message: "See update" },
    { kind: "send", id: "c", task: "T", message: "Filed" },
    { kind: "task", id: "d", title: "More" },
    { kind: "join", id: "e", task: "T", revision: 3 },
    { kind: "start", ...start },
    { kind: "start", ...start },
  ]);
});

test("team operation surface rejects forged actor, unrelated action, missing retry key or stale-prone task edits", async (t) => {
  const { caller, invoke, requests } = fixture(t);
  const message = { id: "x", message: "Hello", to: ["dev/ada"] };
  await assert.rejects(invoke("team_send", message, { ...caller, trajectory: null }), /require a trajectory/);
  await assert.rejects(invoke("team_send", { ...message, from: "person:sam" }), /unknown field/);
  await assert.rejects(invoke("team_send", { ...message, kind: "start" }), /unknown field/);
  await assert.rejects(invoke("team_spawn", { host: "dev", cwd: "/remote", message: "Go" }), /id/);
  await assert.rejects(invoke("team_task", { id: "k", action: "close", task: "T" }), /current revision/);
  await assert.rejects(invoke("team_task", { id: "k", action: "create", title: "Test", task: "T" }), /without task/);
  assert.deepEqual(requests, []);
});
