import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import { droppedEntries } from "../src/context-drops.ts";
import { createContexts, withReadings } from "../src/context.ts";
import { openStore } from "../src/store.ts";
import { tempDir } from "./harness.ts";

function fixture() {
  const root = tempDir("context-drops-");
  const store = openStore(":memory:");
  const system: Message = { role: "system", content: "System", timestamp: 1 };
  store.addTrajectory(
    { id: "a", name: "Agent", started_by: null, cwd: root },
    { base_seq: -1, messages: [system], origin: "start", note: null },
  );
  const add = (seq: number, message: Message, id = "a") =>
    store.addEntry(id, seq, {
      type: "message",
      id: `${id}-${seq}`,
      parentId: null,
      timestamp: new Date(seq).toISOString(),
      message,
    });
  const read: number[] = [];
  const entries = store.entries;
  store.entries = (...args) => {
    const rows = entries(...args);
    read.push(...rows.map(({ seq }) => seq));
    return rows;
  };
  return { store, root, add, read };
}

const user = (timestamp: number, content = "hello"): Message => ({ role: "user", timestamp, content });

test("drop candidates are exact across duplicate timestamps, restored messages, narrower cuts and transaction rollback", () => {
  const { store, add, read } = fixture();
  try {
    const dropped = droppedEntries(store);
    const original = user(5);
    add(0, original);
    add(1, user(5, "different"));
    add(2, user(6));
    add(3, original);
    assert.deepEqual(dropped("a", [original], [], 3), [0, 3]);
    read.length = 0;
    assert.deepEqual(dropped("a", [user(6)], [], 3), [2]);
    assert.deepEqual(read, [2]);
    const restored = withReadings([original], "[host] inference retained");
    assert.deepEqual(dropped("a", restored, [original], 3), []);
    assert.deepEqual(dropped("a", restored, [], 1), [0]);
    assert.deepEqual(dropped("a", restored, [], 3), [0, 3]);
    assert.throws(
      () =>
        store.transaction(() => {
          add(4, user(7));
          assert.deepEqual(dropped("a", [user(7)], [], 4), [4]);
          throw new Error("cancel");
        }),
      /cancel/,
    );
    add(4, user(8));
    assert.deepEqual(dropped("a", [user(8)], [], 4), [4]);
  } finally {
    store.close();
  }
});

test("checkpoint finds the fork's own visible batch and skips discarded history on later saves", () => {
  const { store, root, add, read } = fixture();
  try {
    const contexts = createContexts({ store, root, defaultModel: "faux", defaultEffort: "off" });
    for (let i = 0; i < 50; i++) add(i, user(i + 10));
    assert.equal(store.lastAssistantSeq("a"), undefined);
    add(50, fauxAssistantMessage("at cut"));
    add(51, fauxAssistantMessage("past cut"));
    store.addTrajectory(
      { id: "b", name: "Fork", started_by: null, cwd: root, parent_id: "a", parent_seq: 50 },
      { base_seq: 50, messages: contexts.stackAt("a", 50), origin: "fork", note: null },
    );
    const fork = store.trajectoryById("b")!;
    const save = (reset: boolean) => contexts.checkpoint(fork, { memory: "summary", commitments: [], reset }, 100_000);
    add(51, user(71, "batch tail"), "b");
    const first = store.stackVersion(save(true));
    assert.match(JSON.stringify(first.messages), /at cut.*batch tail/);
    assert.doesNotMatch(JSON.stringify(first.messages), /past cut/);
    read.length = 0;
    add(52, fauxAssistantMessage("next"), "b");
    save(false);
    assert.deepEqual(read, [52]);
    save(true);
    assert.ok(
      read.every((seq) => seq >= 50),
      JSON.stringify(read),
    );
  } finally {
    store.close();
  }
});
