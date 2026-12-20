import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { publicSight } from "../src/ui/chat-sight.ts";
import { readTranscript } from "../src/network-mail-transcript.ts";
import { openStore, type StoredEntry } from "../src/store.ts";

const scope = "home";
const base = (seq: number) => ({ id: `id-${seq}`, timestamp: new Date(seq).toISOString(), parentId: "secret-parent" });
const delivery = (seq: number, customType: string, content: string): SessionEntry => ({
  ...base(seq),
  type: "custom_message",
  customType,
  content,
  display: true,
});
const sequence = (rows: StoredEntry[]) => rows.map((row) => row.seq);

function fixture(t: TestContext) {
  const store = openStore(":memory:");
  t.after(() => store.close());
  store.addTrajectory(
    { id: "a", name: "A", started_by: null, cwd: process.cwd() },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  store.network.share(scope, "a", "read");
  return store;
}

test("network transcript rebuilds only public conversation and tool activity; owner gets canonical entries", (t) => {
  const store = fixture(t);
  const append = (seq: number, message: Message) =>
    store.addEntry("a", seq, { ...base(seq), type: "message", message });
  const image = { type: "image", data: "secret-image", mimeType: "image/png" } as const;
  append(0, { role: "system", content: "secret-system", timestamp: 0 });
  append(1, { role: "user", content: "secret-raw", timestamp: 1 });
  store.addEntry("a", 2, delivery(2, "note", "secret-note"));
  store.addEntry("a", 3, delivery(3, "watcher", "secret-watcher"));
  append(4, fauxAssistantMessage({ type: "thinking", thinking: "secret-only" }));
  store.addEntry("a", 5, delivery(5, "human", "hello"));
  store.addEntry("a", 6, {
    ...base(6),
    type: "custom_message",
    customType: "peer",
    display: true,
    content: [
      { type: "text", text: "From: home/alice", textSignature: "secret-sig" },
      { type: "text", text: "secret-local-path" },
      image,
    ],
    details: { sender: "home/alice", attachments: ["secret-id"] },
  });
  append(7, {
    ...fauxAssistantMessage([
      { type: "thinking", thinking: "secret-reasoning" },
      { type: "text", text: "checking", textSignature: "secret-signature" },
      { type: "toolCall", name: "bash", id: "call", arguments: { command: "pwd" }, thoughtSignature: "secret-call" },
    ]),
    model: "secret-model",
    responseId: "secret-response",
    errorMessage: "secret-error",
  });
  append(8, {
    role: "toolResult",
    timestamp: 8,
    toolCallId: "call",
    toolName: "bash",
    isError: false,
    content: [{ type: "text", text: "/workspace", textSignature: "secret-output" }, image],
    details: { path: "secret-path" },
  });
  const visible = readTranscript(store, "a", scope, false);
  assert.deepEqual(sequence(visible), [5, 6, 7, 8]);
  assert.deepEqual(
    store
      .entries("a")
      .map(publicSight)
      .filter((seq) => seq !== undefined),
    sequence(visible),
  );
  assert.deepEqual(
    visible.map((row) => row.source),
    ["human", "peer", "self", "tool"],
  );
  const json = JSON.stringify(visible);
  assert.doesNotMatch(json, /secret|thinking|image|attachments/);
  assert.match(json, /hello/);
  assert.match(json, /"details":\{"sender":"home\/alice"\}/);
  assert.match(json, /From: home\/alice/);
  assert.match(json, /checking/);
  assert.match(json, /"command":"pwd"/);
  assert.match(json, /\/workspace/);
  assert.deepEqual(readTranscript(store, "a", scope, true), store.entries("a"));
});

test("fork ranges respect publication in this scope, revocation, retirement, and the original cut", (t) => {
  const store = fixture(t);
  store.addEntry("a", 0, delivery(0, "human", "before cut"));
  store.addEntry("a", 1, delivery(1, "human", "after cut"));
  store.addTrajectory(
    { id: "b", name: "B", started_by: null, cwd: process.cwd(), parent_id: "a", parent_seq: 0 },
    { base_seq: 0, messages: [], origin: "fork", note: null },
  );
  store.network.share(scope, "b", "write");
  store.network.share("elsewhere", "a", "write");
  store.addEntry("b", 1, delivery(1, "peer", "fork"));
  const visible = () => readTranscript(store, "b", scope, false);
  assert.deepEqual(sequence(visible()), [0, 1]);
  assert.doesNotMatch(JSON.stringify(visible()), /after cut/);
  store.network.share(scope, "a", "private");
  assert.deepEqual(sequence(visible()), [1]);
  store.network.share(scope, "a", "write");
  assert.deepEqual(sequence(visible()), [0, 1]);
  store.retire(["a"]);
  assert.deepEqual(sequence(visible()), [1]);
  assert.deepEqual(readTranscript(store, "b", scope, true), store.entries("b"));
});

test("exclusive cursors cover every visible row in either direction across hidden runs", (t) => {
  const store = fixture(t);
  const expected = [];
  for (let seq = 0; seq < 210; seq++) {
    const visible = seq < 53 || seq >= 156;
    if (visible) expected.push(seq);
    store.addEntry("a", seq, delivery(seq, visible ? "human" : "note", String(seq)));
  }
  const page = (after?: number, before?: number) => sequence(readTranscript(store, "a", scope, false, after, before));
  const last = page();
  assert.deepEqual(last, expected.slice(-50));
  const middle = page(undefined, last[0]);
  assert.deepEqual([...page(undefined, middle[0]), ...middle, ...last], expected);
  const next = page(0);
  assert.deepEqual(next, expected.slice(1, 51));
  const more = page(next.at(-1));
  assert.deepEqual([...next, ...more, ...page(more.at(-1))], expected.slice(1));
  assert.deepEqual(page(undefined, 0), []);
  assert.deepEqual(page(209), []);
});

test("a single oversized owner row has an explicit cursor instead of blocking older or newer pages", (t) => {
  const store = fixture(t);
  store.addEntry("a", 0, delivery(0, "human", "start"));
  store.addEntry("a", 1, {
    ...base(1),
    type: "message",
    message: { role: "system", timestamp: 1, content: "é".repeat(8 * 1024 * 1024) },
  });
  store.addEntry("a", 2, delivery(2, "human", "end"));
  assert.deepEqual(sequence(readTranscript(store, "a", scope, true)), [2]);
  const omitted = readTranscript(store, "a", scope, true, undefined, 2);
  assert.deepEqual(sequence(omitted), [1]);
  assert.match(JSON.stringify(omitted), /exceeds the network transcript size limit/);
  assert.deepEqual(sequence(readTranscript(store, "a", scope, true, undefined, 1)), [0]);
  assert.deepEqual(sequence(readTranscript(store, "a", scope, false)), [0, 2]);
});

test("transcript seeks span nested cuts, empty generations and gaps without leaking later entries", (t) => {
  const store = fixture(t);
  const append = (id: string, seq: number) => store.addEntry(id, seq, delivery(seq, "human", id));
  const fork = (id: string, parent_id: string, parent_seq: number) => {
    store.addTrajectory(
      { id, name: id, started_by: null, cwd: "/", parent_id, parent_seq },
      { base_seq: parent_seq, messages: [], origin: "fork", note: null },
    );
    assert.equal(store.lastSeq(id), parent_seq);
  };
  assert.equal(store.lastSeq("a"), -1);
  for (const seq of [0, 2, 4]) append("a", seq);
  fork("b", "a", 2);
  append("b", 5);
  append("b", 9);
  fork("c", "b", 5);
  fork("d", "c", 5);
  append("d", 8);
  assert.equal(store.lastSeq("d"), 8);
  assert.deepEqual(sequence(store.entries("d")), [0, 2, 5, 8]);
  assert.deepEqual(sequence(store.entries("d", 0, 5)), [2, 5]);
  assert.deepEqual(sequence(store.transcriptWindow("d", { around: "id-5" }, 4)), [0, 2, 5, 8]);
  assert.deepEqual(sequence(store.transcriptWindow("d", { before: 8 }, 2)), [2, 5]);
  assert.deepEqual(sequence(store.transcriptWindow("d", { after: 2 }, 2)), [5, 8]);
  assert.equal(store.entryById("d", "id-4"), undefined);
  assert.equal(store.entryById("d", "id-5")?.seq, 5);
});
