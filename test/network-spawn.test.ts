import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { serveHub } from "./relay.ts";
import { say, scriptedProvider, settled, startHost, tempDir, until } from "./harness.ts";

const desk = { id: "desk", owner: "a", host: "laptop", user: "alex", token: "d".repeat(48) };
const box = { id: "box", owner: "a", host: "server", user: "dev", token: "b".repeat(48) };
const guest = { id: "guest", owner: "b", host: "server", user: "sam", token: "g".repeat(48) };
async function cluster(t: TestContext) {
  const hub = await serveHub({ kind: "hub", peers: [desk, box, guest] }, 0);
  t.after(() => hub.close());
  const cwd = tempDir("spawn-project-");
  async function join(peer: typeof desk, state = tempDir("spawn-state-")) {
    const { faux, requests } = scriptedProvider({ Worker: [say("Working.")] });
    const host = await startHost(state, tempDir("spawn-work-"), faux, { kind: "peer", url: hub.url, ...peer });
    host.network!.start(async function* () {
      yield "";
    });
    const link = host.network!.network();
    await until(() => link.online(), "peer connected");
    return { host, link, state, requests };
  }
  const source = await join(desk);
  async function destination(state?: string) {
    const result = await join(box, state);
    await until(() => source.link.peers().some((p) => p.id === box.id), "source sees destination");
    return result;
  }
  const args = {
    host: box.id,
    id: "start-one",
    name: "Worker",
    cwd,
    message: "Check this directory.",
    budget: { usd: 1, responses: 2 },
  };
  const send = (input: unknown = args) => source.host.call("Mira", "spawn", input);
  return { args, send, source, join, destination };
}

test("remote spawn commits an attributed first message and recovers the same agent after restart", async (t) => {
  const { source, destination, args, send } = await cluster(t);
  const target = await destination();
  const { store } = target.host;
  // Force a failure between mail creation and receipt; no partial start is observable.
  const failed = t.mock.method(store, "networkAttribute", () => {
    throw new Error("unavailable");
  });
  await assert.rejects(send());
  failed.mock.restore();
  assert.equal(store.trajectory("Worker"), undefined);
  assert.equal(target.requests.Worker, undefined);
  const [first, retry] = await Promise.all([send(), send({ ...args, detach: true, budget: { responses: 2, usd: 1 } })]);
  assert.deepEqual(first, retry);
  const agent = store.requireTrajectory("Worker");
  assert.equal(first.address, `box/${agent.id}`);
  assert.equal(agent.cwd, args.cwd);
  assert.equal(agent.started_by, null);
  assert.equal(source.host.store.trajectory("Worker"), undefined);
  await until(() => target.requests.Worker?.length === 1, "remote inference");
  await settled(target.host);
  const sender = `desk/${source.host.store.requireTrajectory("Mira").id}`;
  const entries = store.entries(agent.id).filter((e) => e.entry.type === "custom_message");
  assert.equal(entries.length, 1);
  const { source: origin, entry } = entries[0]!;
  assert.ok(entry.type === "custom_message");
  assert.equal(origin, "peer");
  assert.equal(entry.customType, "peer");
  assert.equal((entry.details as { sender: string }).sender, sender);
  assert.equal(
    entry.content,
    `From: ${sender} (network agent "Mira", owner "a") · not local human authority · remote spawn\n\n${args.message}`,
  );
  await assert.rejects(send({ ...args, message: "Another task" }), /already used/);
  await target.host.stop();
  await until(() => !source.link.peers().some((p) => p.id === box.id), "destination disconnected");
  await assert.rejects(send(), /online peer/);
  const restarted = await destination(target.state);
  assert.deepEqual(await send(), first);
  assert.equal(restarted.requests.Worker, undefined);
});

test("spawn refuses unowned peers at both ends, ambiguous routes and local-only options", async (t) => {
  const { source, join, destination, args, send } = await cluster(t);
  const target = await destination();
  const visitor = await join(guest);
  await until(() => source.link.peers().length === 2 && visitor.link.peers().length === 2, "all peers online");
  await assert.rejects(send({ ...args, host: guest.id }), /same owner/);
  await assert.rejects(source.host.call(null, "spawn", args), /Only an agent/);
  for (const extra of [
    { host: null },
    { host: "" },
    { id: undefined },
    { cwd: "." },
    { message: " " },
    { attachments: [] },
    { task: 1 },
    { namespace: false },
  ])
    await assert.rejects(send({ ...args, ...extra }));
  const sender = { id: source.host.store.requireTrajectory("Mira").id, name: "Mira" };
  const rpc = async (link: typeof source.link, body: unknown) =>
    Array.fromAsync(link.request(box.id, { kind: "spawn", body }));
  await assert.rejects(rpc(visitor.link, { ...args, sender }));
  await assert.rejects(rpc(source.link, { ...args, sender, host: "elsewhere" }));
  await assert.rejects(rpc(source.link, { ...args, sender, task: 1 }));
  await assert.rejects(rpc(source.link, { ...args, sender, deadline: "invalid" }));
  assert.equal(target.host.store.trajectory("Worker"), undefined);
  assert.equal(source.host.store.trajectory("Worker"), undefined);
  await send({ name: "Local", message: "" });
  assert.equal(source.host.store.requireTrajectory("Local").started_by, sender.id);
});

test("standalone spawn never silently treats a network destination as local", async () => {
  const { faux } = scriptedProvider({});
  const host = await startHost(tempDir("solo-spawn-"), tempDir("solo-project-"), faux);
  for (const hostId of ["box", null, ""])
    await assert.rejects(host.call("Mira", "spawn", { host: hostId, name: "Worker", message: "" }), /network peer/);
  assert.equal(host.store.trajectory("Worker"), undefined);
});

test("spawn and discovery addresses round-trip through scripts, including local self and conflicting hosts", async (t) => {
  const { source, destination, args } = await cluster(t);
  const other = await destination();
  const { host } = source;
  const call = (name: string, body: unknown) => host.call("Mira", name, body, undefined, true);
  const created = await call("spawn", { host: box.id, cwd: args.cwd, name: "Worker", message: "Run once." });
  const local = await call("spawn", { name: "Worker", message: "" });
  assert.equal(local.address, `desk/${host.store.requireTrajectory("Worker").id}`);
  assert.equal(created.address, `box/${other.host.store.requireTrajectory("Worker").id}`);
  const { hosts } = await call("peers", { search: "Worker" });
  assert.deepEqual(
    (hosts as { agents: { address: string }[] }[]).flatMap((h) => h.agents.map((a) => a.address)).sort(),
    [created.address, local.address],
  );
  for (const address of [local.address, created.address]) {
    const receipt = await call("send", { to: [address], message: "For your mailbox." });
    assert.equal(receipt.status, "accepted");
    assert.ok(Array.isArray((await call("transcript", { agent: address })).entries));
    assert.ok(typeof (await call("runs", { agent: address })).cursor === "string");
  }
  assert.equal(host.store.pendingDeliveries(host.store.requireTrajectory("Worker").id).length, 1);
  for (const bad of ["box/", "box/desk/Worker", "missing/Worker"]) {
    await assert.rejects(call("send", { to: [bad], message: "Do not deliver locally." }));
  }
  await assert.rejects(call("send", { host: "box", to: [local.address], message: "Ambiguous" }), /conflicting/);
  await assert.rejects(call("transcript", { host: "desk", agent: created.address }), /conflicting/);
  assert.equal(host.store.pendingDeliveries(host.store.requireTrajectory("Worker").id).length, 1);
});

test("user@machine and peer IDs share canonical routes, local addressing and retry identity", async (t) => {
  const { source, destination, args, send } = await cluster(t);
  const target = await destination();
  const { host } = source;
  const call = (name: string, input: unknown) => host.call("Mira", name, input, undefined, true);
  const created = await send({ ...args, host: "dev@server" });
  assert.deepEqual(await send(), created);
  assert.equal(created.address, `box/${target.host.store.requireTrajectory("Worker").id}`);
  const discovery = await call("peers", { host: "box", search: "dev@server/Worker" });
  assert.match(discovery.text, /"alias":"dev@server"/);
  assert.match((await call("peers", { host: "dev@server" })).text, /"id":"box"/);
  const note = { to: ["dev@server/Worker"], message: "Only once", id: "alias-test" };
  const receipt = await call("send", note);
  assert.equal(receipt.to, created.address);
  assert.deepEqual(await call("send", { ...note, to: ["box/Worker"] }), receipt);
  assert.ok(Array.isArray((await call("transcript", { host: "dev@server", agent: "box/Worker" })).entries));
  await call("send", { to: ["alex@laptop/Mira"], message: "Self" });
  assert.equal(host.store.pendingDeliveries(host.store.requireTrajectory("Mira").id).length, 1);
  for (const value of ["nobody@server", "dev@@server", "@server", "dev@", "dev@Server"]) {
    await assert.rejects(call("send", { to: [`${value}/Mira`], message: "Not local" }));
  }
  await assert.rejects(call("send", { ...note, host: "desk" }), /conflicting/);
  assert.equal(host.store.pendingDeliveries(host.store.requireTrajectory("Mira").id).length, 1);
});

test("standalone and connected hosts resolve the same six address forms without falling back", async (t) => {
  const { faux } = scriptedProvider({});
  const solo = await startHost(tempDir("one-state-"), tempDir("one-work-"), faux);
  const { source, destination } = await cluster(t);
  const boxHost = (await destination()).host;
  for (const host of [solo, source.host]) {
    const call = (name: string, body: unknown) => host.call("Mira", name, body, undefined, true);
    const { hosts } = await call("peers", { search: "Mira", exact: true });
    const self = (hosts as { local: boolean; id: string; alias: string }[]).find((h) => h.local)!;
    const created = await call("spawn", { host: self.alias, name: "Ada", message: "" });
    const id = host.store.requireTrajectory("Ada").id;
    assert.equal(created.address, `${self.id}/${id}`);
    assert.equal(created.id, id);
    for (const prefix of ["", `${self.id}/`, `${self.alias}/`]) {
      for (const name of ["Ada", id]) {
        const agent = `${prefix}${name}`;
        assert.equal((await call("runs", { agent })).address, created.address);
        assert.equal((await call("transcript", { agent })).address, created.address);
        assert.equal((await call("send", { to: [agent], message: agent })).status, "accepted");
        assert.equal(host.store.requireTrajectory(agent).id, id);
      }
    }
    assert.equal(host.store.pendingDeliveries(id).length, 6);
    await assert.rejects(call("spawn", { name: id, message: "" }), /reserved/);
    await assert.rejects(call("spawn", { host: self.id, id: "not-remote", name: "Ghost", message: "" }));
    await assert.rejects(call("runs", { agent: `unknown@nowhere/${id}` }));
    assert.equal(host.store.trajectory("Ghost"), undefined);
    host.store.retire([id]);
    assert.equal((await call("runs", { agent: `${self.alias}/${id}` })).address, created.address);
    await assert.rejects(call("runs", { agent: "Ada" }), /No trajectory/);
    assert.equal(host.store.trajectory(id), undefined);
  }
  const id = boxHost.store.requireTrajectory("Mira").id;
  for (const prefix of ["box", "dev@server"]) {
    for (const name of ["Mira", id]) {
      const agent = `${prefix}/${name}`;
      for (const op of ["runs", "transcript"]) {
        const result = await source.host.call("Mira", op, { agent }, undefined, true);
        assert.equal(result.address, `box/${id}`);
      }
    }
  }
});
