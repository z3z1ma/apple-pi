import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readAmbient, withAmbient } from "../src/ambient.ts";
import { createContexts, publicationCache, requestSha256, withReadings } from "../src/context.ts";
import { estimateStackTokens } from "../src/stack-validation.ts";
import { openStore } from "../src/store.ts";

test("current replays only the committed tail, isolating mutable provider messages and aborted writes", (t) => {
  const store = openStore(":memory:");
  t.after(() => store.close());
  const root = process.cwd();
  store.addTrajectory(
    { id: "agent", name: "Agent", started_by: null, cwd: root },
    { base_seq: -1, messages: [{ role: "system", content: "System", timestamp: 1 }], origin: "start", note: null },
  );
  const agent = store.trajectoryById("agent")!;
  const add = (seq: number, text: string) =>
    store.addEntry(agent.id, seq, {
      type: "message",
      id: `e${seq}`,
      parentId: seq ? `e${seq - 1}` : null,
      timestamp: new Date(seq).toISOString(),
      message: { role: "user", content: [{ type: "text", text }], timestamp: seq },
    });
  const contexts = createContexts({ store, root, defaultModel: "faux", defaultEffort: "off" });
  const entries = t.mock.method(store, "entries");
  add(0, "original");
  for (let i = 0; i < 2; i++) {
    const content = contexts.current(agent).stack[1]!.content;
    assert.ok(Array.isArray(content) && content[0]?.type === "text");
    assert.equal(content[0].text, "original");
    content[0].text = "mutated";
  }
  assert.throws(
    () =>
      store.transaction(() => {
        add(1, "temporary");
        assert.equal(contexts.current(agent).through, 1);
        throw new Error("abort transaction");
      }),
    /abort transaction/,
  );
  add(1, "committed");
  const { stack } = contexts.current(agent);
  assert.equal(entries.mock.calls.at(-1)!.arguments[1], 0);
  assert.deepEqual(stack, contexts.stackAt(agent.id, 1));
  assert.match(JSON.stringify(stack), /committed/);
  assert.doesNotMatch(JSON.stringify(stack), /mutated|temporary/);

  // A sparse history must not advance the cache past a hole that might later be filled.
  add(3, "after gap");
  assert.equal(contexts.current(agent).through, 3);
  add(2, "gap filled");
  assert.deepEqual(contexts.current(agent).stack, contexts.stackAt(agent.id, 3));
});

test("incremental preparation matches full serialization, retries, ambient changes and edits during publication", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "apple-pi-prefix-"));
  const store = openStore(":memory:");
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true });
  });
  store.claimHost({ id: "host", hostname: "test", pid: 1, state_dir: root }, () => false);
  store.addTrajectory(
    { id: "agent", name: "Agent", started_by: null, cwd: root },
    { base_seq: -1, messages: [{ role: "system", content: "System", timestamp: 1 }], origin: "start", note: null },
  );
  const agent = store.trajectoryById("agent")!;
  const limit = 1024 * 1024;
  const written = publicationCache(limit);
  const contexts = createContexts({ store, root, defaultModel: "faux", defaultEffort: "off", written });
  function evict() {
    const marker = written.get(agent.id)!;
    assert.equal(typeof marker.data, "object");
    written.set("other", { bytes: Buffer.alloc(limit - 1024), through: 0 });
    assert.equal(written.get(agent.id), marker);
    assert.equal(typeof marker.data, "string");
  }
  const file = contexts.paths(agent).context;
  contexts.materialize(agent);
  const dispatch = async (seq: number, edit = false) => {
    if (seq >= 0)
      store.addEntry(agent.id, seq, {
        type: "message",
        id: `e${seq}`,
        parentId: null,
        timestamp: new Date(seq).toISOString(),
        message: { role: "user", content: `🌕 ${seq}\n"\\🚀`, timestamp: seq },
      });
    const ambient = readAmbient(root);
    const { stack } = contexts.current(agent);
    const dispatched = withAmbient(stack, ambient);
    const p = contexts.prepare(agent, ambient, (size) => `reading ${size}`);
    assert.equal(p.tokens, estimateStackTokens(dispatched));
    assert.deepEqual(p.messages, withReadings(dispatched, p.reading));
    assert.equal(p.sha256, requestSha256(p.messages));
    const id = store.addInference({
      trajectory_id: agent.id,
      host_id: "host",
      leaf_entry_id: null,
      model: "faux",
      effort: "off",
      stack_version_id: p.version.id,
      through_seq: p.through,
      readings: p.reading,
      request_sha256: p.sha256,
      context_tokens: p.tokens,
      ambient,
      retainReadings: true,
    });
    const pending = p.publish(id);
    if (seq === 1 || edit) evict();
    if (edit) writeFileSync(file, readFileSync(file, "utf8").replace("🌕", "🌑"));
    await pending;
    assert.deepEqual(
      readdirSync(root).filter((name) => name.startsWith(".context-")),
      [],
    );
    assert.equal(contexts.dispatched(id)!.sha256, p.sha256);
    if (!edit) assert.equal(readFileSync(file, "utf8"), JSON.stringify(withReadings(stack, p.reading), null, 2));
    p.messages[0]!.content = "provider mutation";
  };
  await dispatch(0);
  await dispatch(1);
  evict();
  const prior = store.latestStackVersion(agent.id);
  contexts.reconcile(agent, "unchanged cold file", 100_000);
  assert.equal(store.latestStackVersion(agent.id).id, prior.id);
  await dispatch(-1); // Same-carrier retry.
  writeFileSync(join(root, "AGENTS.md"), "new ambient 🦉");
  await dispatch(2);
  await dispatch(3, true);
  contexts.writeUnwritten(agent);
  contexts.reconcile(agent, "after commit", 100_000);
  assert.match(readFileSync(file, "utf8"), /🌑 0/);
  assert.match(readFileSync(file, "utf8"), /🌕 3/);
  await dispatch(4);
  await dispatch(6); // Sparse history cannot be reused when the gap fills.
  await dispatch(5);

  const pending = contexts.prepare(agent, [], () => "blocked").publish(999);
  const moved = join(root, "moved");
  renameSync(join(root, agent.id), moved);
  symlinkSync(moved, join(root, agent.id), "dir");
  const before = readFileSync(file);
  await pending;
  assert.deepEqual(readFileSync(file), before);
  assert.deepEqual(
    readdirSync(root).filter((name) => name.startsWith(".context-")),
    [],
  );
});

test("published bytes follow recency; oversized files keep only a cold marker", () => {
  const written = publicationCache(10_240);
  const publish = (id: string, size = 4096) => written.set(id, { bytes: Buffer.alloc(size), through: 1 });
  publish("a");
  publish("b");
  const a = written.get("a")!;
  publish("c");
  assert.equal(typeof written.get("b")!.data, "string");
  assert.equal(typeof a.data, "object");
  publish("oversized", 11_000);
  assert.equal(typeof written.get("oversized")!.data, "string");
  assert.equal(typeof a.data, "object");
  publish("c");
  assert.equal(typeof a.data, "object");
});
