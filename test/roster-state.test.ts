import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { withSession } from "../src/people.ts";
import { openStore } from "../src/store.ts";

test("roster facts follow committed entries, including blank replies and reuse of a rolled-back sequence", (t) => {
  const store = openStore(":memory:");
  t.after(() => store.close());
  store.addTrajectory(
    { id: "a", name: "Ada", started_by: null, cwd: "/" },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  function append(seq: number, text: string) {
    store.addEntry("a", seq, {
      type: "message",
      id: `entry-${seq}`,
      parentId: null,
      timestamp: new Date(seq).toISOString(),
      message: fauxAssistantMessage(text),
    });
  }
  function check(seq: number, text: string, replySeq = seq) {
    const row = store.trajectorySummaries()[0]!;
    assert.equal(row.last_text, text);
    assert.equal(row.last_text_id, `entry-${replySeq}`);
    assert.equal(row.last_text_at, new Date(replySeq).toISOString());
    assert.equal(row.written, seq + 1);
    assert.equal(row.last_entry_at, new Date(seq).toISOString());
  }
  append(0, "first");
  check(0, "first");
  assert.throws(
    () =>
      store.transaction(() => {
        append(1, "temporary");
        check(1, "temporary");
        throw new Error("roll back");
      }),
    /roll back/,
  );
  check(0, "first");
  append(1, " \n ");
  check(1, "first", 0);
  append(2, "second");
  check(2, "second");
  check(2, "second");
});

test("roster tracks committed human deliveries and projects the last Stop only for unfinished runs", async (t) => {
  const store = openStore(":memory:");
  t.after(() => store.close());
  store.claimHost({ id: "host", hostname: "local", pid: 1, state_dir: "/" }, () => false);
  store.addTrajectory(
    { id: "a", name: "Ada", started_by: null, cwd: "/" },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  const send = (kind: "message" | "note", sender_id: string | null = null) =>
    store.acceptMessage(
      {
        kind,
        sender_id,
        body: "The human stopped Ada",
        task_id: null,
        send_id: null,
        is_request: false,
        responder_id: null,
        answers: null,
      },
      [{ trajectory_id: "a", reason: "to", wake: false }],
    );
  const summary = () => store.trajectorySummaries()[0]!;
  send("message", "a");
  assert.equal(summary().addressed, 0);
  assert.throws(
    () =>
      store.transaction(() => {
        send("message");
        assert.equal(summary().addressed, 1);
        throw new Error("rollback");
      }),
    /rollback/,
  );
  const stop = store.message(send("note").id)!.created_at;
  assert.equal(summary().addressed, 0);
  assert.equal(summary().human_stop_at, null);
  const inference = store.addInference({
    trajectory_id: "a",
    host_id: "host",
    leaf_entry_id: null,
    model: "test",
    effort: "none",
    stack_version_id: store.latestStackVersion("a").id,
    through_seq: -1,
    readings: "",
    request_sha256: "test",
    context_tokens: 0,
  });
  assert.equal(summary().human_stop_at, stop);
  assert.equal(summary().lastSent, undefined);
  const solo = send("message").id;
  const before = summary();
  const person = { id: "dee", name: "Dee", role: "member" as const };
  const dee = await withSession({ person, people: [person], sessionId: "test", cwd: "/" }, () => send("message").id);
  send("message", "a");
  assert.deepEqual(before.lastSent, { solo });
  assert.deepEqual(summary().lastSent, { solo, dee });
  assert.equal(summary().addressed, 1);
  assert.equal(summary().human_stop_at, stop);
  store.setInferenceOutcome(inference, "stop", null);
  assert.equal(summary().human_stop_at, null);
});

test("incremental roster matches a fresh read through membership, deadline and state changes", (t) => {
  const store = openStore(":memory:");
  t.after(() => store.close());
  const check = () => {
    const rows = store.trajectorySummaries();
    assert.deepEqual(rows, store.transaction(store.trajectorySummaries));
    return rows;
  };
  assert.deepEqual(check(), []);
  for (const id of ["a", "b", "c"]) {
    const prior = check();
    store.addTrajectory(
      { id, name: id, cwd: "/", started_by: id === "a" ? null : "a" },
      { base_seq: -1, messages: [], origin: "start", note: null },
    );
    const next = check();
    if (prior.length) assert.equal(next[0], prior[0], "appending a new agent preserves prior rows");
  }
  const before = check();
  store.setDeadline({ trajectory: "b" }, new Date().toISOString(), null);
  store.setTrajectoryModel("c", "provider/model", null);
  const after = check();
  assert.equal(before[0], after[0], "unchanged rows were not rebuilt");
  assert.notEqual(before[1], after[1]);
  assert.notEqual(before[2], after[2]);
  store.retire(["a"]);
  assert.deepEqual(
    check().map((row) => row.starter_retired),
    [1, 1],
  );
});
