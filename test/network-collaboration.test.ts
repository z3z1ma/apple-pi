import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { collaboration } from "../src/network-collaboration.ts";
import { liveRequest, liveSnapshot, type LiveRequest } from "../src/core/collaboration.ts";

function setup(t: TestContext) {
  const sent: string[] = [];
  const grants = new Set<string>();
  const live = collaboration({
    canRead: (p) => p.owner !== "contact",
    canWrite: (p) => p.owner !== "reader",
    orbitVisible: (peer, _, agent) => grants.has(`${peer.owner}:${agent}`),
    visible: (_, seq) => seq === 2,
    send: (p, _, text) => sent.push(`${p.owner}:${text}`),
  });
  t.after(live.close);
  const id = crypto.randomUUID();
  function connect(owner: string, tab = crypto.randomUUID()) {
    const from = { id: "same", owner, host: "same", user: "same" };
    return (action: LiveRequest["action"]) =>
      liveSnapshot.parse(live.exchange(from, liveRequest.parse({ kind: "live", id, tab, action })));
  }
  return { connect, sent, grants, id, reset: () => live.reset(id) };
}
const join = { type: "join" } as const;
function poll(generation: string) {
  return { type: "watch", generation, revision: 0, sight: null } as const;
}

test("live grants require reading, bind tabs to identities, and filter focus and pointer against the public projection", (t) => {
  const { connect, reset } = setup(t);
  const tab = crypto.randomUUID();
  const writer = connect("writer", tab),
    reader = connect("reader", tab);
  const { generation, key } = writer(join);
  assert.throws(() => reader(poll(generation)), /Join/);
  assert.throws(() => connect("contact")(join), /unavailable/);
  const other = reader(join);
  assert.equal(other.canInvite, false);
  assert.throws(() => reader({ type: "invite", generation, key }), /Read only/);
  assert.throws(() => writer({ type: "invite", generation, key: other.key }), /unavailable/);
  writer({ ...poll(generation), sight: { first: 1, last: 2, focus: 1, pointer: { seq: 1, x: 0.4, y: 0.5 } } });
  assert.deepEqual(reader(poll(generation)).peers[0]?.sight, { first: 2, last: 2, focus: null, pointer: null });
  reset();
  assert.throws(() => writer(poll(generation)), /Join/);
});

test("presence is not prompt membership; decline, join, stale review, lost send response and leave", (t) => {
  const { connect, sent } = setup(t);
  const a = connect("alice"),
    b = connect("bob"),
    c = connect("carol");
  const lobby = a(join),
    { key } = b(join);
  c(join);
  const { generation } = a({ type: "invite", generation: lobby.generation, key });
  const accept = { type: "respond", generation, accept: true } as const;
  const update = { revision: 0, selection: null, change: { id: crypto.randomUUID(), parts: ["joint"] } };
  const edit = { type: "edit", generation, update } as const;
  a(edit);
  assert.equal(b(poll(generation)).draft, null);
  assert.equal(c(poll(generation)).invitations.length, 0);
  assert.throws(() => c(accept), /expired/);
  assert.throws(() => c(edit), /unavailable/);
  b({ ...accept, accept: false });
  assert.throws(() => b(accept), /expired/);
  a({ type: "invite", generation, key });
  assert.equal(b(accept).draft?.text, "joint");
  assert.deepEqual(b(poll(generation)).draft?.history, []);
  const send = { type: "send", generation, revision: 1, text: "joint" } as const;
  assert.throws(() => c(send), /unavailable/);
  assert.throws(() => b({ ...send, revision: 0 }), /Review/);
  assert.throws(() => b({ ...send, text: "different" }), /Review/);
  b(send);
  assert.throws(() => b(send), /unavailable/);
  assert.deepEqual(sent, ["bob:joint"]);
  const fresh = a(poll(generation));
  assert.equal(fresh.draft?.text, "");
  assert.notEqual(fresh.generation, generation);
  b({ type: "stop", generation: fresh.generation });
  assert.equal(b(poll(fresh.generation)).draft, null);
});

test("Orbit filters focus and hover for both viewers on every snapshot, even without movement", (t) => {
  const { connect, grants, id } = setup(t);
  const a = connect("alice"),
    b = connect("bob");
  const { generation } = a(join);
  b(join);
  const satellite = crypto.randomUUID();
  const orbit = { id: satellite, pointer: { agent: satellite } };
  a({ ...poll(generation), orbit });
  const watch = () => b(poll(generation)).peers[0]!;
  grants.add(`alice:${satellite}`);
  assert.deepEqual(watch().orbit, { id, pointer: null });
  grants.add(`bob:${satellite}`);
  assert.deepEqual(watch().orbit, orbit);
  grants.delete(`bob:${satellite}`);
  assert.ok(!JSON.stringify(watch()).includes(satellite));
  grants.add(`bob:${satellite}`);
  grants.delete(`alice:${satellite}`);
  assert.ok(!JSON.stringify(watch()).includes(satellite));
  a(poll(generation));
  assert.equal(watch().orbit, undefined);
});
