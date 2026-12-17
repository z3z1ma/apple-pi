import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, getCurrentSystemMessage, type SystemMessage } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { restoreSession, sessionSeeds } from "../src/session-restore.ts";
import { openStore } from "../src/store.ts";
import { call, say, scriptedProvider, send, settled, startHost, tempDir, until } from "./harness.ts";

function fixture(path = ":memory:") {
  const store = openStore(path);
  const cwd = process.cwd();
  store.addTrajectory(
    { id: "a", name: "Agent", started_by: null, cwd },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  const fork = (id: string, parent_id: string, parent_seq: number) => {
    store.addTrajectory(
      { id, name: id, started_by: null, cwd, parent_id, parent_seq },
      { base_seq: parent_seq, messages: [], origin: "fork", note: null },
    );
    return store.trajectoryById(id)!;
  };
  return { store, fork, agent: store.trajectoryById("a")!, sdk: SessionManager.inMemory(cwd) };
}

test("Pi reactivation folds prompt deltas, restores selection and parents new entries to the real sparse leaf", (t) => {
  const { store, sdk, agent } = fixture();
  t.after(() => store.close());
  sdk.appendModelChange("faux", "old");
  sdk.appendThinkingLevelChange("low");
  sdk.appendMessage({ role: "system", content: "", sections: { preamble: "first", rules: "keep" }, timestamp: 1 });
  for (let i = 0; i < 100; i++) sdk.appendMessage(fauxAssistantMessage(`old response ${i}`));
  sdk.appendMessage({ role: "system", content: "", sections: { preamble: "second" }, timestamp: 2 });
  sdk.appendModelChange("faux", "new");
  sdk.appendThinkingLevelChange("high");
  sdk.appendCustomEntry("host_error", {});
  const history = sdk.getEntries();
  for (const [i, entry] of history.entries()) store.addEntry(agent.id, i * 2, entry);
  const full = restoreSession(store, agent, true);
  assert.deepEqual(full.manager.getBranch(), history);
  const reads = t.mock.method(store, "entries");
  const { manager, synced, nextSeq } = restoreSession(store, agent, false);
  assert.deepEqual(
    reads.mock.calls.map((c) => c.arguments),
    [["a", 203, 204]],
  );
  assert.equal(synced, 5);
  assert.equal(nextSeq, (history.length - 1) * 2 + 1);
  const state = manager.buildSessionContext();
  assert.equal(state.thinkingLevel, "high");
  assert.equal(state.model?.modelId, "new");
  assert.deepEqual(
    getCurrentSystemMessage(state.messages),
    getCurrentSystemMessage(sdk.buildSessionContext().messages),
  );
  const omitted = history[3]!.id;
  assert.equal(manager.getEntry(omitted), undefined);
  const index = (manager as unknown as { byId: Map<string, unknown> }).byId;
  assert.ok(index.has(omitted), "Pi's short id allocator must reject an evicted id");
  manager.appendCustomEntry("new", {});
  assert.equal(manager.getEntries()[synced]!.parentId, sdk.getLeafId());
});

test("nested fork cuts repair only unanswered calls; later local entries never repair inherited calls twice", (t) => {
  const { store, sdk, agent, fork } = fixture();
  t.after(() => store.close());
  const call = (id: string) => fauxToolCall("bash", { command: "true" }, { id });
  sdk.appendMessage(fauxAssistantMessage([call("done"), call("open")], { stopReason: "toolUse" }));
  sdk.appendMessage({
    role: "toolResult",
    toolCallId: "done",
    toolName: "bash",
    content: [],
    timestamp: 2,
    isError: false,
  });
  sdk.appendCustomMessageEntry("peer", "interleaved", true);
  sdk.appendMessage(fauxAssistantMessage("past the cut"));
  for (const [i, entry] of sdk.getEntries().entries()) store.addEntry(agent.id, i, entry);
  const parent = fork("b", "a", 2);
  const child = fork("c", "b", 2);
  const { manager, synced, nextSeq } = restoreSession(store, child, false);
  const repairs = manager.getEntries().slice(synced);
  assert.equal(repairs.length, 1);
  const result = repairs[0]!;
  assert.ok(result.type === "message" && result.message.role === "toolResult");
  assert.equal(result.message.toolCallId, "open");
  assert.match(JSON.stringify(result.message.content), /No result in this fork: c was forked from b/);
  assert.equal(result.parentId, sdk.getEntries()[2]!.id);
  assert.equal(store.sessionIdCheck(child.id)(sdk.getLeafId()!), false);
  store.addEntry(child.id, nextSeq, result);
  const local = restoreSession(store, child, false);
  assert.equal(local.manager.getEntryCount(), local.synced);
  const own = restoreSession(store, parent, false);
  own.manager.appendMessage(fauxAssistantMessage(call("local"), { stopReason: "toolUse" }));
  for (const [i, entry] of own.manager.getEntries().slice(own.synced).entries())
    store.addEntry(parent.id, own.nextSeq + i, entry);
  const interrupted = restoreSession(store, parent, false);
  assert.match(JSON.stringify(interrupted.manager.getEntries().slice(interrupted.synced)), /local.*Interrupted:/);
});

test("short waits use a single immutable seed, rejected on cursor mismatch, expiry or reuse", (t) => {
  const { store, agent, sdk } = fixture();
  t.after(() => store.close());
  sdk.appendMessage(fauxAssistantMessage("first"));
  store.addEntry(agent.id, 0, sdk.getEntries()[0]!);
  const cache = sessionSeeds(store, false);
  const reads = t.mock.method(store, "sessionRows");
  cache.prefetch(agent.id, 31_000, 0);
  assert.equal(reads.mock.callCount(), 0);
  cache.prefetch(agent.id, 10_000, 0);
  const before = reads.mock.callCount();
  assert.ok(before > 0);
  const first = cache.resume(agent, 1000);
  assert.equal(reads.mock.callCount(), before);
  first.manager.appendMessage(fauxAssistantMessage("uncommitted"));
  assert.equal(cache.resume(agent, 1001).manager.getLeafId(), sdk.getLeafId());
  assert.ok(reads.mock.callCount() > before);
  cache.prefetch(agent.id, 10_000, 0);
  sdk.appendMessage(fauxAssistantMessage("second"));
  store.addEntry(agent.id, 2, sdk.getEntries()[1]!);
  assert.equal(cache.resume(agent, 10_001).manager.getLeafId(), sdk.getLeafId());
  cache.prefetch(agent.id, 10_000, 0);
  const expired = reads.mock.callCount();
  cache.resume(agent, 16_000);
  assert.ok(reads.mock.callCount() > expired);
});

test("a timed wait prefetches only SDK state and a human interrupt still carries the fresh delivery", async (t) => {
  const { faux, requests } = scriptedProvider({ Mira: [call("select", { timeout_ms: 20_000 }), say("resumed")] });
  const host = await startHost(tempDir("resume-state-"), tempDir("resume-work-"), faux);
  const rows = t.mock.method(host.store, "sessionRows");
  const hits = t.mock.method(host.store, "sessionAtLeaf");
  await send(host, "Mira", "wait");
  await until(() => rows.mock.calls.some((c) => c.arguments[1] === "toolResult"), "committed result prefetch");
  const reads = rows.mock.callCount();
  await send(host, "Mira", "interrupt while warm");
  await settled(host);
  assert.equal(hits.mock.calls.at(-1)?.result, true);
  assert.equal(rows.mock.callCount(), reads);
  assert.equal(requests.Mira?.length, 2);
  assert.match(JSON.stringify(requests.Mira![1]), /interrupt while warm/);
});

test("materialized SDK declarations preserve tool and section patches across fork cuts and lazy legacy repair", (t) => {
  const path = join(tempDir("sdk-state-"), "workspace.db");
  const { store, fork } = fixture(path);
  const db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    store.close();
  });
  const tool = (name: string) => ({ name, parameters: { type: "object" }, description: name });
  function add(owner: string, seq: number, patch: Partial<SystemMessage>) {
    const message: SystemMessage = { role: "system", content: "", timestamp: seq, ...patch };
    store.addEntry(owner, seq, {
      type: "message",
      id: `${owner}-${seq}`,
      parentId: null,
      timestamp: new Date(seq).toISOString(),
      message,
    });
    return message;
  }
  const snapshots = () =>
    db
      .prepare("SELECT trajectory_id,seq FROM sdk_system_v1 ORDER BY trajectory_id,seq")
      .all()
      .map((r) => [r.trajectory_id, r.seq]);
  const base = add("a", 0, {
    content: "base",
    sections: { rules: "keep", intro: "first" },
    toolsAdded: [tool("one"), tool("two")],
  });
  const patch = add("a", 2, {
    content: [{ type: "text", text: "addition" }],
    sections: { intro: null, end: "second" },
    toolsRemoved: [{ name: "one" }],
  });
  add("a", 3, { sections: { rules: "past cut" }, toolsRemoved: [{ name: "two" }] });
  fork("b", "a", 2);
  const local = add("b", 3, { sections: { intro: "last" }, toolsAdded: [tool("one")] });
  assert.deepEqual(snapshots(), [
    ["a", 0],
    ["a", 2],
    ["a", 3],
    ["b", 3],
  ]);
  const replay = (id: string, expected: SystemMessage[]) =>
    assert.equal(
      JSON.stringify(store.systemState(id)?.entry.message),
      JSON.stringify(getCurrentSystemMessage(expected)),
    );
  replay("b", [base, patch, local]);
  assert.throws(
    () =>
      store.transaction(() => {
        add("b", 4, { content: "uncommitted" });
        throw new Error("rollback");
      }),
    /rollback/,
  );
  replay("b", [base, patch, local]);
  db.exec("DELETE FROM sdk_system_v1");
  fork("c", "b", 2);
  replay("c", [base, patch]);
  assert.deepEqual(snapshots(), [["a", 2]], "legacy replay saves only the visible prefix, at its true owner");
  replay("b", [base, patch, local]);
  assert.deepEqual(snapshots(), [
    ["a", 2],
    ["b", 3],
  ]);
  const gap = add("a", 1, { content: "repaired" });
  replay("b", [base, gap, patch, local]);
});
