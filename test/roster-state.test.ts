import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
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
  function check(seq: number, text: string) {
    const row = store.trajectorySummaries()[0]!;
    assert.equal(row.last_text, text);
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
  check(1, "first");
  append(2, "second");
  check(2, "second");
  check(2, "second");
});
