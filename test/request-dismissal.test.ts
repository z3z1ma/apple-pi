import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { openStore } from "../src/store.ts";
import { tempDir } from "./harness.ts";

test("a freeform question has one timeline interval and a silent pass survives reopen", () => {
  const root = tempDir("apple-pi-pass-");
  const path = join(root, "workspace.db");
  const original = openStore(path);
  original.addTrajectory(
    { id: "a", name: "A", started_by: null, cwd: root },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  const task = original.addTask({ title: "pass", dir: null, parent_id: null, created_by: null }, root).id;
  const { id } = original.elicitations.create("a", task, {
    title: "Approve?",
    fields: [{ id: "answer", kind: "text", label: "Your answer" }],
  });
  const waits = (store: typeof original) =>
    store.score({ from: Date.now() - 60_000 }, 100, 1).marks.filter((m) => m.kind === "wait");
  assert.equal(waits(original)[0]?.open, true);
  original.elicitations.dismiss(id);
  assert.throws(() => original.elicitations.dismiss(id), /not pending/);
  original.close();
  const reopened = openStore(path);
  try {
    assert.ok(reopened.elicitations.get(id).dismissed);
    assert.deepEqual(reopened.elicitations.pending(), []);
    assert.deepEqual(reopened.openRequests(task), []);
    assert.equal(reopened.coordination.report().tasks[0]?.unanswered_requests, 0);
    assert.deepEqual(reopened.pendingDeliveries("a"), []);
    assert.deepEqual(reopened.taskMessages(task), []);
    const [wait] = waits(reopened);
    assert.equal(wait?.open, false);
    assert.equal(wait.count, 1);
    assert.match(wait.fact, /dismissed/);
    assert.throws(() => reopened.elicitations.answer(id, { answer: "Yes" }), /cancelled/);
  } finally {
    reopened.close();
  }
});
