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
