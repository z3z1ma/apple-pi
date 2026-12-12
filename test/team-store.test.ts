import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openTeamStore } from "../src/team-store.ts";
import type { TeamPeer, TeamPublication, TeamRequest } from "../src/core/team.ts";

const laptop = { id: "lap", name: "Laptop", owner: "alex", allowStart: true, token: "must-not-appear" };
const box: TeamPeer = { id: "box", name: "Workstation", owner: "alex", allowStart: true };
const people = [
  { id: "alex", name: "Alex" },
  { id: "sam", name: "Sam" },
];
const alex = { address: "person:alex", name: "Alex", owner: "alex" };
const sam = { address: "person:sam", name: "Sam", owner: "sam" };
const agent = { id: "7", name: "Ada", state: "idle" };
const left: TeamPublication = { agents: [agent], installation: "a", allowStart: true };
const right: TeamPublication = { agents: [agent], installation: "b", allowStart: true };
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-team-"));
  const open = () => openTeamStore(dir, [laptop, box], people);
  let store = open();
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  store.sync(laptop, left, []);
  store.sync(box, right, []);
  const ada = store.actor(laptop, agent.id, left.installation);
  const other = store.actor(box, agent.id, right.installation);
  return {
    dir,
    store,
    ada,
    other,
    restart: () => {
      store.close();
      store = open();
      return store;
    },
  };
}

test("paired agents keep qualified identity across offline restart; reject mismatched installations", (t) => {
  const { dir, store, ada, other, restart } = fixture(t);
  assert.throws(() => openTeamStore(dir, [{ ...box, owner: "sam" }], people), /owner changed/);
  assert.equal(ada.address, "lap/7");
  assert.equal(other.address, "box/7");
  assert.deepEqual(store.actor(box, undefined, "b"), alex);
  assert.throws(() => store.actor(box, "7", "a"), /installation/);
  assert.throws(() => store.actor(box, "8", "b"), /unpublished/);
  assert.throws(() => store.sync(box, left, []), /installation/);
  assert.equal(store.snapshot(ada).hosts[0]?.online, true);
  assert.ok(!JSON.stringify(store.snapshot(ada)).includes(laptop.token));
  const again = restart();
  assert.equal(again.snapshot(alex).hosts[1]?.online, false);
  assert.deepEqual(again.snapshot(sam).hosts[1]?.agents, [agent]);
  again.act(ada, { id: "offline", kind: "send", message: "hello", to: [other.address] });
  const [delivery] = again.sync(box, right, []);
  assert.equal(delivery?.target, other.address);
  assert.equal(delivery?.message?.wake, false);
  assert.throws(() => again.act(ada, { id: "bad", kind: "send", message: "bad", to: ["Ada"] }), /qualified/);
});

test("deduplicate retries before and after receipt, reject alien ack, retain immutable published evidence", (t) => {
  const { store, ada, other, restart } = fixture(t);
  const send: TeamRequest = {
    id: "receipt",
    kind: "send",
    message: "see attached",
    to: [other.address, other.address],
    refs: ["lap:message:7"],
    artifact: { name: "log", text: "hello\nπ" },
  };
  const result = store.act(ada, send);
  const [pending] = store.sync(box, right, []);
  assert.ok(pending);
  const again = restart();
  assert.deepEqual(again.act(ada, { ...send, id: "receipt" }), result);
  assert.throws(() => again.act(ada, { ...send, message: "different" }), /different input/);
  assert.deepEqual(again.sync(box, right, []), [pending]);
  const ack = { id: pending.id };
  assert.throws(() => again.sync(laptop, left, [ack]), /Unknown delivery/);
  assert.deepEqual(again.sync(box, right, [ack]), []);
  assert.deepEqual(again.sync(box, right, [ack]), []);
  const snap = again.snapshot(sam, { message: result.id });
  assert.equal(snap.messages.length, 1);
  assert.deepEqual(snap.messages[0]?.artifact, send.artifact);
  assert.deepEqual(snap.messages[0]?.refs, send.refs);
  assert.equal(snap.deliveries.length, 1);
  assert.deepEqual(snap.deliveries[0]?.message, { id: result.id, wake: false });
  assert.equal(snap.deliveries[0]?.status, "delivered");
});

test("only the designated actor can answer; rejected mail rolls back the disposition", (t) => {
  const { store, ada, other } = fixture(t);
  const { id: task } = store.act(ada, { id: "t", kind: "task", title: "topic" });
  const question = store.act(ada, { id: "q", kind: "send", task, request: other.address, message: "can you?" });
  const answer: TeamRequest = { id: "a", kind: "send", message: "yes", answers: question.id };
  assert.throws(() => store.act(ada, answer), /responder/);
  assert.throws(() => store.act(other, { ...answer, to: [ada.address, "lap/unknown"] }), /unpublished/);
  assert.deepEqual(store.sync(laptop, left, []), []);
  const reply = store.act(other, answer);
  assert.deepEqual(store.act(other, answer), reply);
  assert.throws(() => store.act(other, { ...answer, id: "second" }), /already answered/);
  const snap = store.snapshot(sam, { task });
  assert.equal(snap.messages.length, 2);
  assert.deepEqual(snap.messages[1]?.to, [ada.address]);
  assert.equal(snap.messages[0]?.answeredBy, reply.id);
  assert.deepEqual(
    snap.deliveries.map((d) => d.message?.wake),
    [true, true],
  );
  const askAlex = store.act(ada, { id: "qa", kind: "send", request: alex.address, message: "approve?" });
  assert.throws(() => store.act(sam, { ...answer, answers: askAlex.id }), /responder/);
  store.act(alex, { ...answer, answers: askAlex.id });
});

test("shared task revision is authoritative; explicit broadcast excludes sender and deduplicates", (t) => {
  const { store, ada, other } = fixture(t);
  const { id: task } = store.act(ada, { id: "t", kind: "task", title: "topic" });
  const join: TeamRequest = { id: "t", kind: "join", task, revision: 1 };
  store.act(other, join);
  assert.throws(() => store.act(sam, join), /conflict/);
  store.act(ada, { id: "post", kind: "send", task, message: "shared only" });
  assert.equal(store.snapshot(other).deliveries.length, 0);
  store.act(ada, {
    id: "ping",
    kind: "send",
    task,
    message: "hello",
    broadcast: true,
    to: [other.address],
    wake: true,
  });
  assert.equal(store.snapshot(other).deliveries.length, 1);
  assert.deepEqual(store.sync(laptop, left, []), []);
  assert.equal(store.sync(box, right, [])[0]?.message?.wake, true);
  store.act(alex, { id: "close", kind: "close", task, revision: 2 });
  assert.throws(() => store.act(sam, { ...join, revision: 3 }), /Reopen/);
  store.act(other, { id: "leave", kind: "leave", task, revision: 3 });
  store.act(alex, { id: "open", kind: "reopen", task, revision: 4 });
  assert.deepEqual(store.snapshot(alex).tasks[0]?.members, [ada.address]);
});

test("owned remote starts require both opt-ins and keep one definitive result through replay", (t) => {
  const { store, restart } = fixture(t);
  const start: TeamRequest = { id: "create", kind: "start", host: box.id, cwd: "/chosen", message: "begin" };
  assert.throws(() => store.act(sam, start), /not permitted/);
  store.sync(box, { ...right, allowStart: false }, []);
  assert.throws(() => store.act(alex, start), /not permitted/);
  store.sync(box, right, []);
  const result = store.act(alex, start);
  const again = restart();
  assert.deepEqual(again.act(alex, start), result);
  const [work] = again.sync(box, right, []);
  assert.equal(work?.id, result.id);
  assert.throws(() => again.sync(box, right, [{ id: result.id, created: "lap/wrong" }]), /created agent/);
  assert.deepEqual(again.sync(box, right, [{ id: result.id, created: "box/new" }]), []);
  const lookup = { delivery: result.id };
  assert.equal(again.snapshot(sam, lookup).deliveries[0]?.created, "box/new");
  const failed = again.act(alex, { ...start, id: "bad-path" });
  again.sync(box, right, [{ id: failed.id, error: "missing directory" }]);
  assert.equal(again.snapshot(sam, { delivery: failed.id }).deliveries[0]?.status, "failed");
});

test("broadcast skips withdrawn memberships, never substitutes another agent, honors quiet reply", (t) => {
  const { store, ada, other } = fixture(t);
  const { id: task } = store.act(ada, { id: "t", kind: "task", title: "topic" });
  store.act(other, { id: "j", kind: "join", task, revision: 1 });
  store.sync(box, { ...right, agents: [] }, []);
  const post = store.act(alex, { id: "post", kind: "send", task, message: "everyone", broadcast: true });
  assert.match(post.text, /Skipped 1/);
  const [delivery] = store.sync(laptop, left, []);
  assert.deepEqual(delivery?.message?.to, [ada.address]);
  assert.equal(delivery?.message?.wake, true);
  const ask = store.act(ada, { id: "request", kind: "send", message: "check", request: sam.address });
  store.act(sam, { id: "answer", kind: "send", message: "done", answers: ask.id, wake: false });
  assert.equal(store.sync(laptop, left, [])[1]?.message?.wake, false);
});

test("exact lookup survives recent window, long queues are drained in FIFO batches", (t) => {
  const { store, ada, other } = fixture(t);
  const { id } = store.act(ada, { id: "old", kind: "send", message: "first", to: [other.address] });
  store.act(sam, { id: "open", kind: "send", message: "decision", request: alex.address });
  for (let n = 0; n < 105; n++)
    store.act(ada, { id: `send-${n}`, kind: "send", message: String(n), to: [other.address] });
  const batch = store.sync(box, right, []);
  assert.equal(batch.length, 20);
  assert.equal(batch[0]?.message?.id, id);
  const next = store.sync(
    box,
    right,
    batch.map(({ id }) => ({ id })),
  );
  assert.equal(next[0]?.message?.message, "19");
  const recent = store.snapshot(sam);
  assert.equal(recent.messages.length, 101);
  assert.equal(recent.messages[0]?.request, alex.address);
  assert.equal(
    recent.messages.some((m) => m.id === id),
    false,
  );
  const snapshot = store.snapshot(ada, { message: id });
  assert.equal(snapshot.messages[0]?.message, "first");
  assert.equal(snapshot.deliveries[0]?.status, "delivered");
});
