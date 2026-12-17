import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Message } from "@earendil-works/pi-ai";
import { createContexts, requestSha256, withReadings } from "../src/context.ts";
import { openStore, queryReadOnly, retainedReadingsSql } from "../src/store.ts";
import { call, say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

function readingBlocks(messages: Message[]) {
  return messages.flatMap((message) =>
    typeof message.content === "string"
      ? []
      : message.content.flatMap((block) =>
          block.type === "text" && block.text.startsWith("[host] inference ") ? [block.text] : [],
        ),
  );
}

const normalize = (value: unknown) => JSON.parse(JSON.stringify(value));

test("historical readings stay at their carriers, follow a historic fork cut, and remain editable across restart", async () => {
  const state = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux, readings, fullRequests } = scriptedProvider({
    Mira: [
      call("bash", { command: "echo sample" }),
      say("first done"),
      say("second done"),
      say("after edit"),
      say("after restart"),
    ],
    Kid: [say("fork done")],
    Before: [say("before done")],
  });
  let host = await startHost(state, work, faux);
  try {
    await send(host, "Mira", "first question");
    await settled(host);
    const [first, second] = fullRequests.Mira!;
    assert.ok(first && second);
    assert.equal(first[0]?.role, "system");
    if (first[0]?.role === "system") {
      assert.ok(first[0].toolsAdded?.some(({ name }) => name === "spawn"));
      assert.ok(!first[0].toolsAdded?.some(({ name }) => name === "start"));
    }
    assert.equal(first.at(-1)?.role, "user");
    assert.equal(second.at(-1)?.role, "toolResult");
    assert.deepEqual(readingBlocks(first), readings.Mira!.slice(0, 1));
    assert.deepEqual(readingBlocks(second), readings.Mira!.slice(0, 2));
    assert.deepEqual(second.slice(0, first.length), first, "the cached prefix does not change");

    const cut = host.entries("Mira").at(-1)!.entry.id;
    await send(host, "Mira", "second question");
    await settled(host);
    const third = fullRequests.Mira![2]!;
    assert.deepEqual(third.slice(0, second.length), second);
    assert.deepEqual(readingBlocks(third), readings.Mira!.slice(0, 3));

    await host.call(null, "fork", { name: "Kid", from: "Mira", entry: cut, message: "compare" });
    await settled(host);
    assert.deepEqual(readingBlocks(fullRequests.Kid![0]!), [...readings.Mira!.slice(0, 2), readings.Kid![0]]);
    assert.deepEqual(
      fullRequests.Kid![0]!.slice(0, second.length),
      second,
      "fork inherits readings only through the cut",
    );

    const firstInference = host.store.inferenceRequest(host.store.inferences("Mira")[0]!.id)!;
    const firstAnchor = host.entries("Mira").find(({ seq }) => seq === firstInference.through_seq);
    assert.ok(firstAnchor);
    await host.call(null, "fork", {
      name: "Before",
      from: "Mira",
      entry: firstAnchor.entry.id,
      message: "before first response",
    });
    await settled(host);
    assert.deepEqual(
      readingBlocks(fullRequests.Before![0]!),
      readings.Before!,
      "fork at the prompt does not inherit readings dispatched after it",
    );

    const id = host.store.trajectory("Mira")!.id;
    const path = join(host.agentsRoot, id, "context.json");
    const stack: Message[] = JSON.parse(readFileSync(path, "utf8"));
    assert.deepEqual(
      readingBlocks(stack),
      readings.Mira!.slice(0, 3),
      "historical readings are exposed in editable context",
    );
    // Delete only one reading block. Its user message, the other readings and the transcript stay intact.
    const user = stack.find(
      (message) => message.role === "user" && readingBlocks([message]).includes(readings.Mira![0]!),
    )!;
    assert.ok(Array.isArray(user.content));
    user.content.shift();
    writeFileSync(path, JSON.stringify(stack));
    await send(host, "Mira", "edit accepted?");
    await settled(host);
    const fourth = fullRequests.Mira![3]!;
    assert.deepEqual(readingBlocks(fourth), readings.Mira!.slice(1, 4));
    assert.match(JSON.stringify(fourth), /first question/);
    assert.match(JSON.stringify(fourth), /Adopted the context\.json edit/);

    const beforeRestart = host.store.inferences("Mira").map(({ id }) => host.dispatched(id));
    for (const [index, rebuilt] of beforeRestart.entries()) {
      assert.ok(rebuilt);
      const sent = fullRequests.Mira![index]!;
      assert.equal(rebuilt.sha256, createHash("sha256").update(JSON.stringify(sent)).digest("hex"));
      const prior = structuredClone(sent);
      const content = prior.at(-1)!.content;
      assert.ok(Array.isArray(content));
      content.shift();
      assert.deepEqual(normalize(rebuilt.stack), normalize(prior), "reconstruction omits only its own current reading");
    }
    assert.ok(beforeRestart.every((request) => request?.sha256 === request?.recorded));
    await host.stop();
    host = await startHost(state, work, faux);
    assert.deepEqual(
      normalize(host.store.inferences("Mira").map(({ id }) => host.dispatched(id))),
      normalize(beforeRestart),
    );
    await send(host, "Mira", "continue after restart");
    await settled(host);
    assert.deepEqual(readingBlocks(fullRequests.Mira![4]!), readings.Mira!.slice(1, 5));
    assert.ok(
      host.store.inferences("Mira").every(({ id }) => host.dispatched(id)?.sha256 === host.dispatched(id)?.recorded),
    );
  } finally {
    await host.stop();
  }
});

test("same-entry request attempts replay in dispatch order, including across an edited base and rollback", () => {
  const root = tempDir("apple-pi-readings-");
  const store = openStore(":memory:");
  try {
    store.claimHost({ id: "host", hostname: "test", pid: 1, state_dir: root }, () => false);
    const system: Message = {
      role: "system",
      content: "System",
      timestamp: 1,
      toolsAdded: [{ name: "spawn", description: "Spawn an agent", parameters: { type: "object" } }],
    };
    const user: Message = { role: "user", content: [{ type: "text", text: "Question" }], timestamp: 2 };
    store.addTrajectory(
      { id: "agent", name: "Agent", started_by: null, cwd: root },
      {
        base_seq: -1,
        messages: [system],
        origin: "start",
        note: null,
      },
    );
    const agent = store.trajectoryById("agent")!;
    store.addEntry(agent.id, 0, {
      type: "message",
      id: "entry",
      parentId: null,
      timestamp: new Date(2).toISOString(),
      message: user,
    });
    const contexts = createContexts({ store, root, defaultModel: "faux/faux-1", defaultEffort: "off" });
    const base = contexts.current(agent);
    const dispatched = new Map<number, Message[]>();
    const dispatch = (reading: string, version: number, stack: Message[]) => {
      const request = withReadings(stack, reading);
      const id = store.addInference({
        trajectory_id: agent.id,
        host_id: "host",
        leaf_entry_id: "entry",
        model: "faux/faux-1",
        effort: "off",
        stack_version_id: version,
        through_seq: 0,
        readings: reading,
        retainReadings: true,
        request_sha256: requestSha256(request),
        context_tokens: 10,
      });
      dispatched.set(id, request);
      assert.deepEqual(contexts.current(agent).stack, request);
      return id;
    };
    const a = "[host] inference A",
      b = "[host] inference B",
      c = "[host] inference C",
      d = "[host] inference D";
    dispatch(a, base.version.id, base.stack);
    dispatch(b, base.version.id, withReadings(base.stack, a));
    assert.deepEqual(readingBlocks(contexts.current(agent).stack), [b, a]);
    assert.deepEqual(contexts.stackAt(agent.id, 0), base.stack, "a fork at the carrier excludes all later attempts");

    // Adopt a synthetic edited version at the same entry, removing the first reading.
    const edited = withReadings(base.stack, b);
    const edit = store.addStackVersion({
      trajectory_id: agent.id,
      base_seq: 0,
      origin: "edit",
      note: "remove A",
      messages: edited,
    });
    const rejected = dispatch(c, edit, edited);
    store.setInferenceOutcome(rejected, "error", "refused");
    assert.deepEqual(readingBlocks(contexts.current(agent).stack), [c, b]);
    contexts.rollback(agent, edit, "refused");
    const rolledBack = contexts.current(agent);
    assert.equal(rolledBack.version.origin, "rollback");
    assert.deepEqual(
      readingBlocks(rolledBack.stack),
      [c, b, a],
      "rollback restores the known-good carrier and replayed attempts",
    );
    dispatch(d, rolledBack.version.id, rolledBack.stack);
    assert.deepEqual(readingBlocks(contexts.current(agent).stack), [d, c, b, a]);

    // Old attempts must remain reconstructable without seeing future attempts at the same entry.
    for (const [id, request] of dispatched) {
      const reconstructed = contexts.dispatched(id)!;
      assert.equal(reconstructed.sha256, requestSha256(request));
      assert.equal(reconstructed.sha256, reconstructed.recorded);
      assert.deepEqual(reconstructed.stack[0], system, "pre-rename declarations remain exactly as sent");
    }
  } finally {
    store.close();
  }
});

test("context checks detect same-size Unicode edits without readopting unchanged stacks", () => {
  const root = tempDir("apple-pi-unicode-");
  const store = openStore(":memory:");
  try {
    store.claimHost({ id: "host", hostname: "test", pid: 1, state_dir: root }, () => false);
    const messages: Message[] = [
      { role: "system", content: "System", timestamp: 1 },
      { role: "user", content: "α".repeat(50_000) + "🌕", timestamp: 2 },
    ];
    store.addTrajectory(
      { id: "agent", name: "Agent", started_by: null, cwd: root },
      { base_seq: -1, messages, origin: "start", note: null },
    );
    const agent = store.trajectoryById("agent")!;
    const contexts = createContexts({ store, root, defaultModel: "faux/faux-1", defaultEffort: "off" });
    const { version } = contexts.materialize(agent);
    const check = () => {
      contexts.reconcile(agent, "test", 100_000);
      return store.latestStackVersion(agent.id);
    };
    const path = contexts.paths(agent).context;
    const original = readFileSync(path, "utf8");
    assert.equal(original, JSON.stringify(messages, null, 2));
    assert.equal(check().id, version.id);
    writeFileSync(path, original.replace("🌕", "🌑"));
    const edited = check();
    assert.notEqual(edited.id, version.id);
    assert.equal(edited.messages[1]!.content, "α".repeat(50_000) + "🌑");
    assert.equal(check().id, edited.id);
  } finally {
    store.close();
  }
});

test("retained readings seek only the stack sequence range and replay attempts in index order", (t) => {
  const path = join(tempDir("apple-pi-readings-"), "workspace.db");
  const store = openStore(path);
  t.after(() => store.close());
  store.claimHost({ id: "host", hostname: "test", pid: 1, state_dir: "/" }, () => false);
  store.addTrajectory(
    { id: "agent", name: "Agent", started_by: null, cwd: "/" },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  const initial = store.latestStackVersion("agent");
  const dispatch = (seq: number, version: number, readings: string) =>
    store.addInference({
      trajectory_id: "agent",
      host_id: "host",
      leaf_entry_id: null,
      model: "test",
      effort: "off",
      stack_version_id: version,
      through_seq: seq,
      readings,
      retainReadings: true,
      request_sha256: "test",
      context_tokens: 0,
    });
  dispatch(9, initial.id, "before");
  dispatch(10, initial.id, "absorbed");
  const edit = store.addStackVersion({
    trajectory_id: "agent",
    base_seq: 10,
    messages: [],
    origin: "edit",
    note: null,
  });
  dispatch(10, edit, "retry");
  dispatch(10, edit, "retry again");
  dispatch(11, edit, "next");
  const cut = dispatch(11, edit, "later attempt");
  dispatch(12, edit, "future");
  const version = store.stackVersion(edit);
  const plan = JSON.stringify(queryReadOnly(path, `EXPLAIN QUERY PLAN ${retainedReadingsSql}`).rows);
  assert.deepEqual(
    store.retainedReadings(version, 11, cut).map((r) => r.readings),
    ["retry", "retry again", "next"],
  );
  assert.match(plan, /through_seq>\? AND through_seq<\?/);
  assert.doesNotMatch(plan, /TEMP B-TREE/);
  assert.deepEqual(store.retainedReadings(version, 9), []);
  assert.deepEqual(
    store.retainedReadings(version, 11).map((r) => r.readings),
    ["retry", "retry again", "next", "later attempt"],
  );
});
