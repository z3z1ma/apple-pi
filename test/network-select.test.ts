import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { call, say, scriptedProvider, send, settled, startHost, tempDir, until, type Step } from "./harness.ts";
import { serveHub } from "./relay.ts";

const desk = { id: "desk", owner: "a", host: "laptop", user: "alex", token: "d".repeat(48) };
const box = { id: "box", owner: "a", host: "server", user: "dev", token: "b".repeat(48) };
const guest = { id: "guest", owner: "b", host: "server", user: "sam", token: "g".repeat(48) };
async function cluster(t: TestContext) {
  const hub = await serveHub({ kind: "hub", peers: [desk, box, guest] }, 0);
  t.after(() => hub.close());
  return async (peer: typeof desk, steps: Step[], state = tempDir("watch-")) => {
    const { faux, requests } = scriptedProvider({ Mira: steps });
    const host = await startHost(state, tempDir("watch-work-"), faux, { kind: "peer", url: hub.url, ...peer });
    host.network!.start(async function* () {
      yield "";
    });
    const link = host.network!.network();
    await until(() => link.online(), "connected");
    const waiting = () => host.store.selectWaits()[0]?.events;
    return { host, link, state, waiting, requests };
  };
}

test("peer presence and remote sender names in nested groups wake on the correct machine", async (t) => {
  const join = await cluster(t);
  const a = await join(desk, [
    call("select", { any: [{ peer: { host: "dev@server", online: true } }] }),
    call("select", {
      all: [{ any: [{ message: { from: "dev@server/Mira" } }] }, { peer: { host: "box", online: false } }],
    }),
    say("Done"),
  ]);
  await send(a.host, "Mira", "Watch");
  await until(a.waiting, "waiting for box");
  const b = await join(box, []);
  const sender = `box/${b.host.store.requireTrajectory("Mira").id}`;
  await until(() => a.waiting()?.includes(sender), "pinned sender");
  await b.host.call("Mira", "send", { to: ["desk/Mira"], message: "From the other Mira", quiet: true });
  assert.equal(a.requests.Mira!.length, 2);
  await b.host.stop();
  await until(() => a.requests.Mira!.length === 3, "offline and pending mail");
  assert.match(JSON.stringify(a.requests.Mira![2]), /From the other Mira/);
});

test("remote run completion follows an exclusive cursor live and catches up after watcher restart", async (t) => {
  const join = await cluster(t);
  const b = await join(box, [say("Old"), call("exit", { result: { n: 2 } }), say("Third")]);
  await send(b.host, "Mira", "First");
  await settled(b.host);
  const a = await join(desk, [
    call("select", () => ({
      any: [{ run_completion: { agent: "dev@server/Mira", after: String(first.cursor), outcome: "success" } }],
    })),
    call("select", () => ({
      any: [{ run_completion: { agent: String(first.address), after: String(BigInt(String(first.cursor)) + 1n) } }],
    })),
  ]);
  await until(() => a.link.peers().length === 1, "visible");
  const first = await a.host.call("Mira", "runs", { agent: "dev@server/Mira" });
  assert.equal(first.address, `box/${b.host.store.requireTrajectory("Mira").id}`);
  await send(a.host, "Mira", "Watch");
  await until(a.waiting, "waiting for a fresh completion");
  await send(b.host, "Mira", "Second");
  await until(() => a.requests.Mira?.length === 2 && a.waiting(), "live completion");
  assert.match(JSON.stringify(a.requests.Mira![1]), /\\"n\\":2/);
  await a.host.stop();
  await send(b.host, "Mira", "Third");
  await settled(b.host);
  const restarted = await join(desk, [say("Done")], a.state);
  await until(() => restarted.requests.Mira?.length === 1, "catch-up");
  assert.match(JSON.stringify(restarted.requests.Mira![0]), /Select resumed/);
  assert.equal(restarted.waiting(), undefined);
});

test("run reads and watches require same owner at both ends", async (t) => {
  const join = await cluster(t);
  const b = await join(box, []);
  const g = await join(guest, []);
  await until(() => g.link.peers().length === 1, "visible");
  const id = b.host.store.requireTrajectory("Mira").id;
  await assert.rejects(g.host.call("Mira", "runs", { agent: `box/${id}` }), /own machines/);
  await assert.rejects(
    g.host.network!.watches.prepare({ any: [{ run_completion: { agent: `box/${id}` } }] }),
    /own machines/,
  );
  for (const body of [{ agent: id }, { watch: [{ agent: id }] }])
    await assert.rejects(Array.fromAsync(g.link.request("box", { kind: "runs", body })));
});

test("select reads owned records, agent idle and per-message disposition over the relay", async (t) => {
  const join = await cluster(t);
  const a = await join(desk, []);
  const b = await join(box, []);
  await until(() => a.link.peers().length === 1, "connected");
  const agent = `box/${b.host.store.requireTrajectory("Mira").id}`;
  const { id } = await a.host.call("Mira", "send", { to: [agent], message: "quiet", quiet: true });
  const wait = a.host.call("Mira", "select", {
    all: [
      { delivery: { id } },
      { agent_idle: "dev@server/Mira" },
      { observation: { host: "box", subject: "task:1" } },
      { link: { host: "box", relation: "produced" } },
      { artifact_revision: { host: "dev@server", path: "/tmp/artifact" } },
      { task_result: { host: "box", task: 1, after: "0" } },
    ],
    timeout_ms: 5000,
  });
  await until(() => a.host.store.scriptSelects.size, "pinned remote watch");
  await b.host.call("Mira", "task_create", { title: "Test" });
  await b.host.call("Mira", "observe", { body: "Noted", subject: "task:1" });
  await b.host.call("Mira", "link", { from: "task:1", relation: "produced", to: "file:/tmp/artifact@sha256:one" });
  await b.host.call("Mira", "task_status", { task: 1, status: "closed", completion: "success" });
  const result = await wait;
  assert.match(result.text, /"status":"accepted"/);
  assert.match(result.text, /"outcome":"success"/);
  assert.ok(result.text.includes(agent));
  assert.equal(result.text.match(/"host":"box"/g)?.length, 4);
  assert.equal(a.requests.Mira, undefined);
});

test("shared idle subscriptions check live grants and do not treat disconnection as idle", async (t) => {
  const join = await cluster(t);
  const a = await join(guest, []);
  const b = await join(box, []);
  await until(() => a.link.peers().length === 1, "connected");
  const id = b.host.store.requireTrajectory("Mira").id;
  const agent = `box/${id}`;
  const wait = (timeout_ms: number) =>
    a.host.call("Mira", "select", { any: [{ agent_idle: `dev@server/${id.toUpperCase()}` }], timeout_ms });
  assert.deepEqual((await wait(100)).reason, { timeout: true });
  await assert.rejects(a.host.call("Mira", "select", { any: [{ observation: { host: "box" } }] }), /own machines/);
  await assert.rejects(
    Array.fromAsync(a.link.request("box", { kind: "runs", body: { events: [{ observation: { host: "box" } }] } })),
  );
  const pending = wait(4000);
  await until(() => a.host.store.scriptSelects.size, "watching private UUID");
  b.host.network!.mail.share(id, "read");
  assert.deepEqual((await pending).reason, { any: [{ index: 0, event: { agent_idle: agent } }] });
  await b.host.stop();
  await until(() => a.link.peers().length === 0, "disconnected");
  assert.deepEqual((await wait(50)).reason, { timeout: true });
});

test("queued delivery selects wake on cancellation and reconnect, never just on submission", async (t) => {
  const join = await cluster(t);
  const b = await join(box, []);
  const a = await join(desk, []);
  const agent = `box/${b.host.store.requireTrajectory("Mira").id}`;
  await until(() => a.link.peers().length === 1, "known box");
  await b.host.stop();
  await until(() => a.link.peers().length === 0, "box offline");
  const queue = async (message: string) => {
    const { status, id } = await a.host.call("Mira", "send", { to: [agent], message, quiet: true });
    assert.equal(status, "queued");
    const pending = a.host.call("Mira", "select", { any: [{ delivery: { id } }], timeout_ms: 10000 });
    await until(() => a.host.store.scriptSelects.size === 1, "pending delivery");
    return { pending, id };
  };
  const first = await queue("cancel me");
  await a.host.call("Mira", "delivery", { id: first.id, cancel: true });
  assert.match((await first.pending).text, /"status":"cancelled"/);
  const second = await queue("retry me");
  await join(box, [], b.state);
  assert.match((await second.pending).text, /"status":"accepted"/);
});
