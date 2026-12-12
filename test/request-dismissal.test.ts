import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openStore } from "../src/store.ts";

test("a pass on a legacy request survives reopen without an answer, delivery, or outstanding request", (t) => {
  const root = mkdtempSync(join(tmpdir(), "apple-pi-pass-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "workspace.db");
  const original = openStore(path);
  original.addTrajectory(
    { id: "a", name: "A", started_by: null, cwd: root },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  const task = original.addTask({ title: "pass", dir: null, parent_id: null, created_by: null }, root).id;
  const request = {
    send_id: null,
    sender_id: "a",
    task_id: task,
    kind: "message" as const,
    body: "Approve?",
    is_request: true,
    responder_id: null,
    answers: null,
  };
  const id = original.acceptMessage(request, []).id;
  original.close();
  const legacy = new DatabaseSync(path);
  legacy.exec(`DROP VIEW open_requests; DROP TABLE request_dismissals; DROP TABLE choice_dismissals;
    PRAGMA user_version=833866407;`);
  legacy.close();
  const store = openStore(path);
  try {
    assert.equal(store.humanRequests()[0]?.id, id);
    assert.equal(store.openRequests(task).length, 1);
    assert.equal(store.coordination.report().tasks[0]?.unanswered_requests, 1);
    assert.equal(store.dismissRequest(id), true);
    assert.equal(store.dismissRequest(id), false);
    assert.equal(store.dismissChoice("review", "v1"), true);
  } finally {
    store.close();
  }
  const reopened = openStore(path);
  try {
    assert.ok(reopened.requestDismissed(id));
    assert.ok(reopened.choiceDismissed("review", "v1"));
    assert.equal(reopened.choiceDismissed("review", "v2"), false);
    assert.deepEqual(reopened.humanRequests(), []);
    assert.deepEqual(reopened.openRequests(task), []);
    assert.equal(reopened.coordination.report().tasks[0]?.unanswered_requests, 0);
    assert.deepEqual(reopened.pendingDeliveries("a"), []);
    const messages = reopened.taskMessages(task);
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.answered_by, null);
    assert.ok(messages[0]?.dismissed_at);
    assert.equal(reopened.mentions(request.body).messages[0]?.dismissed_at, messages[0].dismissed_at);
    const wait = reopened.score({ from: Date.now() - 60_000 }, 100, 1).marks.find((m) => m.kind === "wait");
    assert.equal(wait?.open, false);
    assert.match(wait.fact, /dismissed/);
    const reply = { ...request, sender_id: null, is_request: false, answers: id };
    assert.throws(() => reopened.acceptMessage(reply, []), /dismissed/);
    const peer = reopened.acceptMessage({ ...request, responder_id: "a" }, []).id;
    const answered = reopened.acceptMessage(request, []).id;
    const answer = reopened.acceptMessage({ ...reply, answers: answered }, []).id;
    for (const other of [peer, answered, answer, -1]) assert.equal(reopened.dismissRequest(other), false);
    assert.deepEqual(
      reopened.openRequests(task).map((m) => m.id),
      [peer],
    );
  } finally {
    reopened.close();
  }
});
