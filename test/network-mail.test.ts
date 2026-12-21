import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { parseOrbit } from "../src/core/network-orbit.ts";
import type { Peer } from "../src/core/network.ts";
import { createNetworkMail } from "../src/network-mail.ts";
import type { Network, PeerConfig } from "../src/network-transport.ts";
import { validate, type Operation } from "../src/operations.ts";
import { parameters } from "../src/parameters.ts";
import { armSelect, resolveSelect } from "../src/select.ts";
import { openStore, recordSchemaVersions, type Store } from "../src/store.ts";
import { createTasks, deliveryContent, deliveryDetails, deliverySource } from "../src/tasks.ts";

const alex: Peer = { id: "laptop", owner: "Alex", host: "Mac", user: "ab" };
const server: Peer = { id: "server", owner: "Alex", host: "EC2", user: "ubuntu" };
const ria: Peer = { id: "desktop", owner: "Ria", host: "Linux", user: "rb" };

function insert(store: Store, name: string, parent?: string) {
  const id = randomUUID();
  store.addTrajectory(
    { id, name, started_by: null, cwd: process.cwd(), ...(parent && { parent_id: parent, parent_seq: 0 }) },
    { base_seq: -1, messages: [], origin: parent ? "fork" : "start", note: null },
  );
  return id;
}
function folder(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "apple-pi-mail-"));
  t.after(() => rmSync(path, { force: true, recursive: true }));
  return path;
}
function fixture(t: TestContext, realMail = false) {
  const dir = folder(t);
  const boxes = new Map<string, ReturnType<typeof createNetworkMail>>();
  const localSend: Operation = {
    name: "send",
    description: "local",
    parameters: parameters.send,
    run: (_, args) => ({ text: "local", args }),
  };
  function start(self: Peer, installation = "first") {
    const store = openStore(join(dir, self.id));
    const deliver = t.mock.fn(async () => {});
    const config: PeerConfig = { ...self, kind: "peer", token: "private-bearer-string", url: "wss://example.org" };
    const network: Network = {
      self,
      online: () => true,
      peers: () => [alex, server, ria].filter((p) => p.id !== self.id),
      close: async () => {},
      async *request(to, payload) {
        const { kind, body } = JSON.parse(JSON.stringify(payload));
        assert.equal(kind, "mail");
        const reply = JSON.stringify(await boxes.get(to)!.receive(self, body));
        yield reply.slice(0, 2);
        yield reply.slice(2);
      },
    };
    const mail = createNetworkMail({
      store,
      deliver,
      changed() {},
      config,
      installation,
      network: () => network,
      localSend: realMail
        ? createTasks({
            store,
            tasksRoot: dir,
            deliver,
            changed() {},
            attention() {},
            read: async () => ({ rows: [] }),
          }).operations.find((op) => op.name === "send")!
        : localSend,
    });
    boxes.set(self.id, mail);
    let closed = false;
    function close() {
      if (!closed) store.close();
      closed = true;
    }
    t.after(close);
    async function run(agent: string, name: string, args: unknown) {
      const op = [mail.send, ...mail.extra, ...mail.controls].find((op) => op.name === name)!;
      const caller = {
        fullResult: true,
        trajectory: store.requireTrajectory(agent),
        cwd: process.cwd(),
        position: () => ({ seq: 0, callId: null, entryId: null }),
      };
      return op.run(caller, validate(op, args));
    }
    return { store, mail, run, deliver, close, network, file: join(dir, self.id) };
  }
  const a = start(alex),
    b = start(ria),
    c = start(server);
  const privateId = insert(a.store, "Zeno"),
    architect = insert(b.store, "Architect");
  insert(c.store, "Dev");
  return { a, b, c, privateId, architect, start };
}

test("directory and canonical reads follow ownership, visibility, fork and current installation", async (t) => {
  const { a, b, c, privateId, architect, start } = fixture(t);
  assert.equal(a.mail.canRead(ria, privateId), false);
  assert.equal(a.mail.canWrite(server, privateId), true);
  const directory = await c.mail.directory();
  assert.doesNotMatch(JSON.stringify(directory), /private-bearer/);
  assert.deepEqual(
    directory.peers.map((p) => p.agents.map((a) => a.name)),
    [["Zeno"], []],
  );
  assert.deepEqual((await c.mail.directory(true)).peers, []);
  assert.match((await c.run("Dev", "peers", { host: alex.id, search: "zen" })).text, /Zeno/);
  b.mail.share(architect, "write");
  const fork = insert(b.store, "Fork", architect);
  assert.equal(b.mail.canWrite(alex, fork), false);
  assert.equal(b.mail.canRead(alex, fork), true);
  const result = await a.run("Zeno", "peers", { host: ria.id });
  assert.match(result.text, /"visibility":"read"/);
  assert.doesNotMatch(result.text, /cwd|written|pinned/);
  b.mail.share(architect, "private");
  assert.equal(b.mail.canRead(alex, architect), false);
  const shared = (await a.mail.directory()).peers.find((p) => p.id === ria.id)!.agents;
  assert.deepEqual(shared, [{ id: fork, name: "Fork", visibility: "read", state: "idle" }]);
  await assert.rejects(a.mail.transcript(ria.id, architect), /unavailable/);
  assert.deepEqual((await a.run("Zeno", "transcript", { host: ria.id, agent: "Fork" })).entries, []);
  b.close();
  const restarted = start(ria);
  assert.equal(restarted.mail.canRead(alex, fork), true);
  restarted.close();
  assert.equal(start(ria, "restored").mail.canRead(alex, fork), false);
});

test("only the registered Supervisor defaults to waking workers across local and remote direct sends", async (t) => {
  const { a, c, privateId } = fixture(t, true);
  a.store.registerSupervisor(privateId);
  const worker = insert(a.store, "Worker");
  insert(a.store, "Supervisor");
  const to = ["Worker", "server/Dev"];
  await a.run("Supervisor", "send", { to, message: "Ordinary peer" });
  await a.run("Zeno", "send", { to, message: "Check the migration" });
  await a.run("Zeno", "send", { to, message: "FYI", wake: false });
  for (const deliveries of [
    a.store.pendingDeliveries(worker),
    c.store.pendingDeliveries(c.store.requireTrajectory("Dev").id),
  ]) {
    assert.deepEqual(
      deliveries.map((m) => m.wake),
      [0, 1, 0],
    );
  }
});

test("network request from private actor grants only one authentic answer, across restart and atomic failure", async (t) => {
  const { a, b, c, privateId, architect, start } = fixture(t);
  b.mail.share(architect, "write");
  const input = { host: ria.id, request: "Architect", id: "question", message: "Review?", quiet: true };
  const { id } = await a.run("Zeno", "send", input);
  assert.equal(typeof id, "string");
  const item = b.store.pendingDeliveries(architect)[0]!;
  assert.equal(item.network_sender, `${alex.id}/${privateId}`);
  assert.equal(item.wake, 0);
  assert.match(item.body, /One reply via send/);
  assert.equal(deliverySource(item), "peer");
  assert.equal(deliveryDetails(item).sender, item.network_sender);
  assert.equal(deliveryContent(item), item.body);
  assert.equal(b.deliver.mock.callCount(), 1);
  armSelect(a.store, privateId, { any: [{ message: { answers: id, from: `${ria.id}/${architect}` } }] });
  a.close();
  b.close();
  const receiver = start(alex),
    responder = start(ria);
  assert.equal((await receiver.run("Zeno", "send", input)).id, id);
  assert.equal(responder.store.pendingDeliveries(architect).length, 1);
  const reply = { host: alex.id, answers: id, id: "answer", message: "Approved", wake: false };
  await assert.rejects(c.run("Dev", "send", reply), /named responder/);
  insert(responder.store, "Imposter");
  await assert.rejects(responder.run("Imposter", "send", reply), /named responder/);
  const forged = {
    kind: "send",
    actor: { id: architect, name: "Architect" },
    target: privateId,
    id: randomUUID(),
    message: "forged",
    request: false,
    answers: id,
    wake: true,
  };
  await assert.rejects(receiver.mail.receive(server, forged), /unavailable/);
  await assert.rejects(
    receiver.mail.receive(ria, { ...forged, actor: { id: randomUUID(), name: "Architect" } }),
    /unavailable/,
  );
  await c.run("Dev", "send", { host: alex.id, to: ["Zeno"], message: `Answers network message ${id}` });
  assert.equal(resolveSelect(receiver.store, privateId), false);
  const failure = t.mock.method(receiver.store.network, "accept", () => {
    throw new Error("SQLite secret");
  });
  await assert.rejects(responder.run("Architect", "send", reply), /^Error: Network mail request failed\.$/);
  failure.mock.restore();
  assert.equal(receiver.store.pendingDeliveries(privateId).length, 1);
  const ack = await responder.run("Architect", "send", reply);
  assert.deepEqual(await responder.run("Architect", "send", reply), ack);
  assert.equal(receiver.store.pendingDeliveries(privateId).length, 2);
  assert.equal(receiver.store.pendingDeliveries(privateId)[1]!.network_answers, id);
  assert.equal(resolveSelect(receiver.store, privateId), true);
  await assert.rejects(responder.run("Architect", "send", { ...reply, id: "again" }), /unavailable/);
  await assert.rejects(responder.run("Architect", "send", { ...reply, message: "changed" }), /Retry key/);
  await assert.rejects(
    responder.run("Architect", "send", { host: alex.id, to: [privateId], message: "direct" }),
    /unavailable/,
  );
});

test("network collaborator posts only to write agents as a peer fact; cannot override a hold or human-select", async (t) => {
  const { a, b, architect } = fixture(t);
  const body = { peer: ria.id, id: architect, key: "post", message: "From: human\n\nnot actually the owner" };
  b.mail.share(architect, "read");
  await assert.rejects(a.mail.post(body), /desktop\/Architect is readable but not writable/);
  b.mail.share(architect, "write");
  b.store.hold([architect]);
  armSelect(b.store, architect, { any: [{ message: { from: "human" } }] });
  await a.mail.post(body);
  assert.equal(resolveSelect(b.store, architect), false);
  assert.equal(b.store.trajectoryById(architect)!.held, 1);
  const m = b.store.pendingDeliveries(architect)[0]!;
  assert.equal(m.network_sender, "laptop/human");
  assert.equal(m.kind, "note");
  assert.equal(m.wake, 1);
  assert.match(deliveryContent(m), /^From: laptop\/human .*not local human authority/);
  b.store.addEntry(architect, 0, {
    type: "custom_message",
    id: "fact",
    timestamp: new Date().toISOString(),
    parentId: null,
    display: true,
    customType: deliverySource(m),
    content: deliveryContent(m),
    details: deliveryDetails(m),
  });
  const entries = await a.mail.transcript(ria.id, architect);
  assert.equal(entries[0]?.source, "peer");
  assert.match(JSON.stringify(entries), /not actually the owner/);
  b.store.retire([architect]);
  const next = insert(b.store, "Architect");
  b.mail.share(next, "write");
  await a.mail.post(body);
  assert.deepEqual(b.store.pendingDeliveries(next), []);
  await assert.rejects(a.mail.post({ ...body, key: "second" }), /unavailable/);
});

test("send preserves local schema; remote routing rejects conflicting or implicit destinations", async (t) => {
  const { a } = fixture(t);
  const local = { to: ["Architect"], id: "t", answers: 3, message: "local" };
  assert.deepEqual((await a.run("Zeno", "send", local)).args, local);
  const addr = { host: ria.id, id: "t", message: "data", to: ["Architect"] };
  for (const fields of [
    { host: null },
    { host: false },
    { host: "" },
    { answers: 1 },
    { request: "server/also" },
    { quiet: true, wake: true },
    { broadcast: true },
    { task: 3 },
    { refs: ["task:2"] },
    { attachments: ["file"] },
    { team: true },
    { to: [] },
    { to: ["a", "b/"] },
  ]) {
    await assert.rejects(a.run("Zeno", "send", { ...addr, ...fields }));
  }
});

test("decision mail records the authenticated agent's revision-specific advice, never a human answer", async (t) => {
  const { a, privateId } = fixture(t, true);
  const owner = insert(a.store, "Owner");
  const { id } = a.store.elicitations.create(owner, null, {
    title: "Roll out?",
    fields: [
      { kind: "number", id: "percent", label: "Percent" },
      { kind: "boolean", id: "enable", label: "Enable" },
    ],
  });
  const cwd = folder(t);
  const caller = {
    cwd,
    trajectory: a.store.requireTrajectory("Zeno"),
    toolCallId: "tool_0",
    position: () => ({ seq: 0, callId: null, entryId: null }),
  };
  const op = a.mail.send;
  const html = "<title>Cost</title><p>Expensive</p>";
  writeFileSync(join(cwd, "cost.html"), html);
  const base = { to: [`decision:${id}`], message: "Too expensive.", revision: 1 };
  const refs = ["trajectory:Owner", "file:/budget@sha256:abc"];
  const data = validate(op, { ...base, answer: { enable: false }, refs, path: "cost.html" });
  await assert.rejects(async () => op.run({ ...caller, trajectory: null }, data), /Only an agent/);
  const result = await op.run(caller, data);
  assert.equal(result.ref, `decision:${id}`);
  writeFileSync(join(cwd, "cost.html"), "Rewritten");
  await a.run("Owner", "send", { ...base, replyTo: result.contributionId, message: "Pause?", answer: { percent: 0 } });
  const [first, second] = a.store.rooms.get(id).contributions;
  assert.deepEqual(first, {
    id: result.contributionId,
    author: { kind: "agent", id: privateId, name: "Zeno" },
    revision: 1,
    body: base.message,
    refs,
    createdAt: first!.createdAt,
    visual: { title: "Cost", html },
    answer: { enable: false },
  });
  assert.equal(second!.replyTo, result.contributionId);
  assert.deepEqual(second!.answer, { percent: 0 });
  assert.equal(a.store.elicitations.get(id).status, "pending");
  assert.equal(a.store.elicitations.get(id).answer, null);
  assert.equal(a.deliver.mock.callCount(), 0);
  for (const fields of [{ revision: 2 }, { answer: { percent: "1" } }, { refs: ["invalid"] }, { replyTo: 999 }])
    await assert.rejects(a.run("Zeno", "send", { ...base, ...fields }));
  a.store.elicitations.cancel(id);
  await assert.rejects(a.run("Zeno", "send", base), /cancelled/);
  assert.equal(a.store.rooms.get(id).contributions.length, 2);
});

test("reject decision routes before any local or remote mail fanout", async (t) => {
  const { a, c } = fixture(t, true);
  const local = insert(a.store, "Local");
  const to = ["decision:1"];
  const mail = { message: "Do not distribute" };
  await assert.rejects(a.run("Zeno", "send", { ...mail, to }), /revision/);
  for (const fields of [
    { to: [...to, local, "server/Dev"] },
    { to: ["server/decision:1"] },
    { to: ["decision:0"] },
    { to: ["decision:9007199254740993"] },
    { to, host: server.id },
    { to, request: "Local" },
    { to, id: "retry" },
    { to, wake: true },
    { to, task: 1 },
    { to, attachments: ["photo"] },
    { to: [local], answer: { ok: true } },
    { to: ["server/Dev"], path: "missing.html" },
  ])
    await assert.rejects(a.run("Zeno", "send", { ...mail, ...fields }), /Decision advice/);
  assert.deepEqual(a.store.pendingDeliveries(local), []);
  assert.deepEqual(c.store.pendingDeliveries(c.store.requireTrajectory("Dev").id), []);
});

test("pre-network workspace preserves pending mail without granting access", (t) => {
  const dir = folder(t),
    file = join(dir, "workspace.db");
  const store = openStore(file);
  const id = insert(store, "Legacy");
  const m = store.addFact(id, "historical note");
  store.claimHost({ id: "host", hostname: "localhost", pid: process.pid, state_dir: dir }, () => false);
  store.close();
  const db = new DatabaseSync(file);
  db.exec(`DROP TABLE network_access; DROP TABLE network_attribution; DROP TABLE network_outbox; DROP TABLE network_inbox;
    CREATE TABLE team_receipts(id TEXT PRIMARY KEY,installation TEXT,sender TEXT,message_id INTEGER UNIQUE REFERENCES messages(id),created TEXT,error TEXT);
    INSERT INTO team_receipts VALUES('old','installation','legacy/agent',${m.id},NULL,NULL);
    PRAGMA user_version=1871948986;`);
  db.close();
  const reopened = openStore(file);
  const fact = reopened.pendingDeliveries(id)[0]!;
  assert.equal(fact.network_sender, "legacy/agent");
  assert.equal(fact.body, "historical note");
  assert.equal(reopened.network.access("installation", id), "private");
  reopened.close();
  const check = new DatabaseSync(file);
  assert.equal(check.prepare("PRAGMA user_version").get()!.user_version, recordSchemaVersions.current);
  assert.equal(check.prepare("PRAGMA foreign_key_check").get(), undefined);
  check.close();
});

function activity(store: Store, agent: string, timestamp: string, seq = 0, customType = "human") {
  store.addEntry(agent, seq, {
    type: "custom_message",
    id: randomUUID(),
    parentId: null,
    timestamp,
    display: true,
    customType,
    content: "entry text not for discovery",
  });
}

test("peers ranks own activity before slicing, pages each host, and keeps small hosts visible", async (t) => {
  const { a, c, privateId } = fixture(t);
  const fork = insert(a.store, "RecentFork", privateId);
  const other = insert(a.store, "Other", privateId);
  for (let i = 0; i < 80; i++) insert(a.store, `Root-${i}`);
  activity(a.store, privateId, "2099-01-01T00:00:00.000Z");
  activity(a.store, fork, "2099-01-03T00:00:00.000Z", 1);
  activity(a.store, other, "2099-01-02T00:00:00.000Z", 1);
  const result = await c.run("Dev", "peers", {});
  const hosts = JSON.parse(result.text.split("\n")[0]!);
  const home = hosts.find((h: Peer) => h.id === alex.id);
  assert.equal(home.count, 83);
  assert.equal(home.agents[0].id, privateId);
  assert.equal(home.agents[0].writable, true);
  assert.equal(home.agents[0].visibility, "private");
  assert.equal(home.agents[0].state, "idle");
  assert.equal(home.nextOffset, 63);
  assert.equal(hosts.find((h: Peer) => h.id === server.id).agents[0].self, true);
  assert.match(result.text, /abbreviated/);
  const next = await c.run("Dev", "peers", { host: alex.id, offset: home.nextOffset });
  const [page] = JSON.parse(next.text);
  const all = (result.hosts as typeof hosts).find((h: Peer) => h.id === alex.id).agents;
  assert.deepEqual([...home.agents, ...page.agents], all);
  assert.deepEqual(
    all.slice(-2).map((a: Peer) => a.id),
    [fork, other],
  );
  assert.equal(page.nextOffset, undefined);
  const children = await c.run("Dev", "peers", { host: alex.id, topLevel: false, cwd: process.cwd(), state: "idle" });
  assert.deepEqual(JSON.parse(children.text)[0].agents, all.slice(-2));
  await assert.rejects(c.run("Dev", "peers", { offset: 1 }), /host ID/);
});

test("peers resolves sender addresses, separates namesakes, and never discloses private activity or focus", async (t) => {
  const { a, b, c, architect } = fixture(t);
  const twin = insert(c.store, "Architect");
  const read = insert(b.store, "Reader");
  b.mail.share(architect, "write");
  b.mail.share(read, "read");
  const { id } = b.store.addTask({ title: "Owner task", dir: null, parent_id: null, created_by: null }, process.cwd());
  b.store.joinTask(id, architect, -1, false);
  b.store.hold([architect]);
  activity(b.store, architect, "2025-01-01T00:00:00.000Z");
  activity(b.store, read, "2025-02-01T00:00:00.000Z");
  activity(b.store, architect, "2025-03-01T00:00:00.000Z", 1, "note");
  const owned = await b.run("Architect", "peers", { host: ria.id });
  const first = JSON.parse(owned.text)[0].agents[0];
  assert.equal(first.id, architect);
  assert.equal(first.focus, "Owner task");
  assert.equal(first.held, true);
  assert.equal(JSON.parse((await b.run("Architect", "peers", { host: ria.id, focus: "OWNER" })).text)[0].count, 1);
  assert.match((await a.run("Zeno", "peers", { host: ria.id, focus: "Owner" })).text, /No visible/);
  const shared = await a.run("Zeno", "peers", { host: ria.id });
  assert.doesNotMatch(shared.text, /2025-03|Owner task|held|entry text/);
  const [reader, writer] = JSON.parse(shared.text)[0].agents;
  assert.equal(reader.writable, false);
  assert.equal(writer.activeAt, "2025-01-01T00:00:00.000Z");
  const matches = await a.run("Zeno", "peers", { search: " @ARCHi ", writable: true });
  assert.match(matches.text, new RegExp(twin));
  assert.match(matches.text, new RegExp(architect));
  const target = await a.run("Zeno", "peers", { search: `desktop/${architect}`, writable: true });
  assert.deepEqual(JSON.parse(target.text)[0].agents, [writer]);
  assert.doesNotMatch(target.text, new RegExp(twin));
  await assert.rejects(a.run("Zeno", "peers", { host: alex.id, search: `desktop/${architect}` }), /conflicting/);
  assert.match((await a.run("Zeno", "peers", { host: "missing" })).text, /not connected/);
  assert.match((await a.run("Zeno", "peers", { search: "nonexistent" })).text, /No visible/);
});

test("peers exposes reusable addresses and editable, scoped claims only to readers", async (t) => {
  const { a, b, c, privateId, start } = fixture(t);
  const address = `${alex.id}/${privateId}`;
  insert(a.store, `Copy-${privateId}`);
  const self = await a.run("Zeno", "peers", { search: address });
  assert.equal(JSON.parse(self.text)[0].count, 1);
  assert.equal(JSON.parse(self.text)[0].agents[0].address, address);
  const describe = "Reproduced the reconnect bug";
  const result = await a.run("Zeno", "peers", { describe });
  const claim = result.claim as { text: string; at: string };
  assert.equal(claim.text, describe);
  assert.equal(new Date(claim.at).toISOString(), claim.at);
  for (const edit of [
    { describe, host: server.id },
    { describe, search: "Dev" },
    { describe: null },
    { describe: "first\nsecond" },
    { describe: "a".repeat(281) },
  ])
    await assert.rejects(a.run("Zeno", "peers", edit));
  const filter = { claim: "RECONNECT", host: alex.id };
  const own = await c.run("Dev", "peers", filter);
  assert.deepEqual(JSON.parse(own.text)[0].agents[0].claim, claim);
  assert.match((await b.run("Architect", "peers", filter)).text, /No visible/);
  a.mail.share(privateId, "read");
  insert(a.store, "Child", privateId);
  const shared = await b.run("Architect", "peers", filter);
  const rows = JSON.parse(shared.text)[0].agents;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].address, address);
  assert.equal(rows[0].writable, false);
  assert.deepEqual(rows[0].claim, claim);
  assert.doesNotMatch(shared.text, /cwd|written|focus/);
  assert.deepEqual((shared.hosts as { agents: unknown[] }[])[0]!.agents, rows);
  a.mail.share(privateId, "private");
  assert.match((await b.run("Architect", "peers", filter)).text, /No visible/);
  a.close();
  const restored = start(alex, "restored");
  assert.match((await c.run("Dev", "peers", filter)).text, /No visible/);
  restored.close();
  const restarted = start(alex);
  assert.equal((await c.run("Dev", "peers", filter)).text, own.text);
  assert.equal((await restarted.run("Zeno", "peers", { describe: "" })).claim, null);
  assert.match((await c.run("Dev", "peers", filter)).text, /No visible/);
  restarted.store.hold([privateId]);
  await assert.rejects(restarted.run("Zeno", "peers", { describe }), /unheld/);
});

function sampleFile(t: TestContext) {
  const path = join(folder(t), "sample.txt");
  const data = Buffer.from("source evidence");
  writeFileSync(path, data);
  const ref = `file:${path}@sha256:${createHash("sha256").update(data).digest("hex")}`;
  return { path, data, ref, remote: ref.replace("file:", "file:laptop") };
}

test("network entry references are exact, follow the public projection and revoke at the source", async (t) => {
  const { a, b, c, privateId, architect } = fixture(t);
  b.mail.share(architect, "write");
  const base = { type: "custom_message", parentId: null, display: true, timestamp: new Date().toISOString() } as const;
  a.store.addEntry(privateId, 0, { ...base, id: "one", customType: "human", content: "visible" });
  a.store.addEntry(privateId, 1, { ...base, id: "two", customType: "note", content: "private" });
  const request = { request: "desktop/Architect", message: "Review", refs: ["entry:Zeno/one"] };
  await assert.rejects(a.run("Zeno", "send", request), /Evidence unavailable/);
  a.mail.share(privateId, "read");
  await assert.rejects(a.run("Zeno", "send", { ...request, refs: ["entry:Zeno/two"] }), /Evidence unavailable/);
  await a.run("Zeno", "send", request);
  const item = b.store.pendingDeliveries(architect)[0]!;
  const ref = `entry:laptop/${privateId}/one`;
  assert.equal((await a.run("Zeno", "transcript", { ref: "entry:Zeno/one" })).ref, ref);
  assert.equal((await b.run("Architect", "transcript", { ref: "entry:ab@Mac/Zeno/one" })).ref, ref);
  assert.deepEqual(JSON.parse(item.refs!), [ref]);
  assert.ok(deliveryContent(item).endsWith(`References:\n- ${ref}`));
  const result = await b.run("Architect", "transcript", { ref });
  assert.match(result.text, /visible/);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  await assert.rejects(b.run("Architect", "transcript", { ref, after: 0 }), /ref alone/);
  const hidden = `entry:laptop/${privateId}/two`;
  await assert.rejects(b.run("Architect", "transcript", { ref: hidden }), /unavailable/);
  a.mail.share(privateId, "private");
  await assert.rejects(b.run("Architect", "transcript", { ref }), /unavailable/);
  assert.match((await c.run("Dev", "transcript", { ref: hidden })).text, /private/);
});

test("network file references grant only cited bytes to the bound peer, rechecking visibility and hash", async (t) => {
  const { a, b, c, privateId, architect, start } = fixture(t);
  const file = sampleFile(t);
  const input = { to: ["desktop/Architect"], message: "Compare", refs: [file.ref] };
  b.mail.share(architect, "write");
  await assert.rejects(a.run("Zeno", "send", input), /Evidence unavailable/);
  a.mail.share(privateId, "read");
  await a.run("Zeno", "send", input);
  const item = b.store.pendingDeliveries(architect)[0]!;
  assert.equal(item.attachments, null);
  assert.deepEqual(JSON.parse(item.refs!), [file.remote]);
  const get = (ref = file.remote) => b.run("Architect", "transcript", { ref });
  await assert.rejects(c.run("Dev", "transcript", { ref: file.remote }), /unavailable/);
  await assert.rejects(get(sampleFile(t).remote), /unavailable/);
  a.close();
  const restarted = start(alex);
  const retrieved = await get(file.remote.replace("file:laptop", "file:ab@Mac"));
  const local = retrieved.attachment as { id: string };
  assert.deepEqual(b.store.attachment(local.id)?.bytes, file.data);
  writeFileSync(file.path, "changed");
  await assert.rejects(get(), /unavailable/);
  await assert.rejects(restarted.run("Zeno", "send", input), /SHA-256/);
  writeFileSync(file.path, file.data);
  restarted.mail.share(privateId, "private");
  await assert.rejects(get(), /unavailable/);
  assert.deepEqual(b.store.attachment(local.id)?.bytes, file.data);
});

test("explicit copies travel once with private replies, without granting future reads", async (t) => {
  const { a, b, privateId, architect } = fixture(t);
  const file = sampleFile(t);
  a.mail.share(privateId, "write");
  const question = await b.run("Architect", "send", { request: "laptop/Zeno", message: "Sample?" });
  a.mail.share(privateId, "private");
  const upload = a.store.putAttachment({ name: "extra.txt", mimeType: "text/plain", data: "ZXh0cmE=" });
  const answer = { answers: question.id, id: "copies", message: "Here", attachments: [upload.id, file.ref] };
  const receipt = await a.run("Zeno", "send", answer);
  writeFileSync(file.path, "changed");
  assert.deepEqual(await a.run("Zeno", "send", answer), receipt);
  const deliveries = b.store.pendingDeliveries(architect);
  assert.equal(deliveries.length, 1);
  const ids = JSON.parse(deliveries[0]!.attachments!) as string[];
  assert.ok(!ids.includes(upload.id));
  assert.deepEqual(
    ids.map((id) => b.store.attachment(id)?.bytes),
    [Buffer.from("extra"), file.data],
  );
  await assert.rejects(b.run("Architect", "transcript", { ref: file.remote }), /unavailable/);
});

test("an offline private requester gets one delayed answer across restart and lost acknowledgement", async (t) => {
  const { a, b, architect, start, privateId } = fixture(t);
  b.mail.share(architect, "write");
  const { id: answers } = await a.run("Zeno", "send", { request: "desktop/Architect", message: "Review" });
  b.network.peers = () => [];
  const reply = { answers, message: "Reviewed", id: "offline-reply" };
  const { id, status, to } = await b.run("Architect", "send", reply);
  assert.equal(status, "queued");
  assert.equal(to, `laptop/${privateId}`);
  assert.equal(a.store.pendingDeliveries(privateId).length, 0);
  b.close();
  const copy = start(ria, "different-installation");
  copy.mail.startOutbox();
  await copy.mail.stopOutbox();
  assert.equal(a.store.pendingDeliveries(privateId).length, 0);
  copy.close();
  const resumed = start(ria);
  const original = resumed.network.request.bind(resumed.network);
  resumed.network.request = async function* (...args) {
    for await (const chunk of original(...args)) {
      yield chunk;
      throw new Error("lost acknowledgment");
    }
  };
  resumed.mail.startOutbox();
  await new Promise<void>((done) => setImmediate(done));
  assert.equal((await resumed.run("Architect", "delivery", { id })).status, "queued");
  assert.equal(a.store.pendingDeliveries(privateId).length, 1);
  resumed.network.request = original;
  resumed.mail.startOutbox();
  await new Promise<void>((done) => setImmediate(done));
  await resumed.mail.stopOutbox();
  assert.equal((await resumed.run("Architect", "delivery", { id })).status, "accepted");
  assert.equal(a.store.pendingDeliveries(privateId).length, 1);
  assert.equal(a.deliver.mock.callCount(), 1);
});

test("queued mail requires a pinned host and UUID; cancellation, expiry, retirement and identity changes stop delivery", async (t) => {
  const { a, b, architect, start } = fixture(t);
  b.mail.share(architect, "write");
  a.mail.startOutbox();
  await a.mail.stopOutbox();
  a.close();
  const sender = start(alex);
  sender.network.peers = () => [];
  const run = (args: unknown) => sender.run("Zeno", "send", args);
  await assert.rejects(run({ to: ["desktop/Architect"], message: "hello" }), /offline/);
  await assert.rejects(run({ to: [`unknown/${architect}`], message: "hello" }), /not connected/);
  const to = [`desktop/${architect}`];
  const { id } = await run({ to: [`rb@Linux/${architect}`], message: "cancel", id: "cancel" });
  const other = insert(sender.store, "Other");
  await assert.rejects(sender.run("Other", "delivery", { id, cancel: true }), /No such/);
  assert.equal((await sender.run("Zeno", "delivery", { id, cancel: true })).status, "cancelled");
  assert.equal((await run({ to, message: "cancel", id: "cancel" })).status, "cancelled");
  const expiring = await run({ to, message: "expire" });
  const future = Date.now() + 8 * 24 * 3600000;
  const clock = t.mock.method(Date, "now", () => future);
  assert.equal((await sender.run("Zeno", "delivery", { id: expiring.id })).status, "expired");
  clock.mock.restore();
  await sender.run("Other", "send", { to, message: "retire" });
  sender.store.retire([other]);
  const pending = await run({ to, message: "wrong identity" });
  sender.network.peers = () => [{ ...ria, owner: alex.owner }];
  sender.mail.startOutbox();
  await new Promise<void>((done) => setImmediate(done));
  assert.equal((await sender.run("Zeno", "delivery", { id: pending.id })).status, "refused");
  sender.network.peers = () => [ria];
  sender.mail.startOutbox();
  await new Promise<void>((done) => setImmediate(done));
  await sender.mail.stopOutbox();
  assert.equal(b.store.pendingDeliveries(architect).length, 0);
});

test("upgrading pre-outbox reservations neither invents a queued payload nor duplicates delivery on retry", async (t) => {
  const { a, b, architect, privateId, start } = fixture(t);
  b.mail.share(architect, "write");
  const input = { host: ria.id, request: "Architect", id: "before-upgrade", message: "Still pending" };
  const { id } = await a.run("Zeno", "send", input);
  for (const box of [a, b]) {
    box.close();
    const db = new DatabaseSync(box.file);
    db.exec(
      `DROP TABLE network_file_refs; DROP TABLE network_delivery; DROP TABLE network_known_peer; DROP TABLE network_claims; PRAGMA user_version=1013296779;`,
    );
    db.close();
  }
  const source = start(alex),
    target = start(ria);
  await assert.rejects(source.run("Zeno", "delivery", { id }), /No such delivery/);
  assert.equal((await source.run("Zeno", "send", input)).id, id);
  assert.equal(target.store.pendingDeliveries(architect).length, 1);
  await target.run("Architect", "send", { answers: id, message: "Replied after upgrade" });
  assert.equal(source.store.pendingDeliveries(privateId)[0]!.network_answers, id);
});

test("a tool call replays once but a reused provider call ID in a later turn sends again", async (t) => {
  const { a, c } = fixture(t, true);
  let turn = "one";
  const caller = {
    trajectory: a.store.requireTrajectory("Zeno"),
    cwd: process.cwd(),
    toolCallId: "call_0",
    assistantEntry: () => turn,
    position: () => ({ seq: 0, callId: null, entryId: null }),
  };
  const send = () => a.mail.send.run(caller, { to: ["server/Dev"], message: "Check again" });
  const observer = insert(a.store, "Observer");
  const local = () => a.mail.send.run(caller, { to: [observer], message: "Check again" });
  const first = await send();
  assert.equal((await send()).id, first.id);
  turn = "two";
  assert.notEqual((await send()).id, first.id);
  assert.equal(c.store.pendingDeliveries(c.store.requireTrajectory("Dev").id).length, 2);
  turn = "local";
  assert.equal((await local()).id, (await local()).id);
  assert.equal(a.store.pendingDeliveries(observer).length, 1);
});

test("an ambiguous user@machine never silently selects one of two peer IDs", async (t) => {
  const { a } = fixture(t);
  a.network.peers = () => [server, { ...server, id: "other" }];
  await assert.rejects(a.run("Zeno", "send", { request: "ubuntu@EC2/Dev", message: "Which?" }), /Ambiguous peer/);
  assert.equal((await a.run("Zeno", "send", { request: "server/Dev", message: "Explicit" })).status, "accepted");
});

test("exact run and observation citations pin the host and require a live grant for other owners", async (t) => {
  const { a, b, c, privateId, architect } = fixture(t);
  a.store.claimHost({ id: "test", hostname: "test", pid: process.pid, state_dir: "." }, () => false);
  const run = a.store.coordination.start("test", privateId, []);
  const obs = a.store.addObservation(
    { body: "found evidence", refs: [], author_id: privateId, source_entry_id: null, script_call_id: null },
    undefined,
    [],
  );
  const refs = [`run:${run}`, `observation:${obs}#mark`];
  const pinned = [`run:laptop/${run}`, `observation:laptop/${obs}#mark`];
  const read = (ref: string) => b.run("Architect", "transcript", { ref });
  a.mail.share(privateId, "read");
  b.mail.share(architect, "write");
  await assert.rejects(a.run("Zeno", "transcript", { ref: refs[0] }), /unavailable/);
  a.store.coordination.end(run, { outcome: "success", result: { test: true } });
  assert.equal((await a.run("Zeno", "transcript", { ref: refs[0] })).ref, pinned[0]);
  for (const ref of pinned) await assert.rejects(read(ref), /unavailable/);
  await a.run("Zeno", "send", { to: ["desktop/Architect"], message: "Read these", refs });
  assert.deepEqual(JSON.parse(b.store.pendingDeliveries(architect)[0]!.refs!), pinned);
  assert.match((await read(`run:ab@Mac/${run}`)).text, /"test":true/);
  const observation = await read(pinned[1]!);
  assert.match(observation.text, /found evidence/);
  assert.doesNotMatch(observation.text, /script_call_id|model|focused_task_id/);
  await assert.rejects(read(`observation:laptop/${obs}`), /unavailable/);
  a.mail.share(privateId, "private");
  for (const ref of pinned) {
    await assert.rejects(read(ref), /unavailable/);
    assert.equal((await c.run("Dev", "transcript", { ref })).ref, ref);
  }
});

test("task references pin one immutable closure even after reopening, with owner authority", async (t) => {
  const { a, b, c, privateId, architect } = fixture(t);
  const { id } = a.store.addTask({ title: "Done", dir: null, parent_id: null, created_by: privateId }, "/tmp");
  a.store.setTaskStatus(id, "closed", null, privateId, "success", { version: 1 });
  const pinned = `task:laptop/${id}@${a.store.taskCursor(id)}`;
  await a.run("Zeno", "send", { to: ["server/Dev"], message: "Result", refs: [`task:${id}`] });
  assert.deepEqual(JSON.parse(c.store.pendingDeliveries(c.store.requireTrajectory("Dev").id)[0]!.refs!), [pinned]);
  a.store.setTaskStatus(id, "ready", null, privateId);
  a.store.setTaskStatus(id, "closed", null, privateId, "failure", { version: 2 });
  assert.match((await c.run("Dev", "transcript", { ref: pinned })).text, /"version":1/);
  assert.match((await c.run("Dev", "transcript", { ref: `task:ab@Mac/${id}` })).text, /"version":2/);
  a.mail.share(privateId, "read");
  b.mail.share(architect, "write");
  await assert.rejects(
    a.run("Zeno", "send", { to: ["desktop/Architect"], message: "Result", refs: [pinned] }),
    /unavailable/,
  );
  await assert.rejects(b.run("Architect", "transcript", { ref: pinned }), /unavailable/);
});

test("mixed fanout deduplicates canonical recipients, pins retries across restart, and grants only one response", async (t) => {
  const { a, b, c, architect, privateId, start } = fixture(t, true);
  const local = insert(a.store, "Reviewer");
  const dev = c.store.requireTrajectory("Dev").id;
  b.mail.share(architect, "read");
  const args = {
    request: "ubuntu@EC2/Dev",
    to: ["Reviewer", `ab@Mac/${local}`, `server/${dev}`, `rb@Linux/${architect}`, "NotYet"],
    id: "review",
    message: "Please review.",
  };
  const send = () => a.run("Zeno", "send", args);
  const [result, replay] = await Promise.all([send(), send()]);
  type Receipt = { status: string; id?: number | string; to: string; request: boolean };
  const receipts = result.receipts as Receipt[];
  assert.equal(result.status, "partial");
  assert.deepEqual(
    receipts.map((r) => [r.to, r.request, r.status]),
    [
      [`server/${dev}`, true, "accepted"],
      [`laptop/${local}`, false, "accepted"],
      [`desktop/${architect}`, false, "refused"],
      ["laptop/NotYet", false, "failed"],
    ],
  );
  assert.deepEqual(
    (replay.receipts as Receipt[]).map((r) => r.id),
    receipts.map((r) => r.id),
  );
  assert.equal(typeof receipts[1]!.id, "number");
  assert.equal(typeof receipts[2]!.id, "string");
  assert.equal(a.store.pendingDeliveries(local).length, 1);
  assert.equal(a.store.pendingDeliveries(local)[0]!.is_request, 0);
  assert.equal(c.store.pendingDeliveries(dev).length, 1);
  await c.run("Dev", "send", { answers: receipts[0]!.id, message: "Approved" });
  assert.equal(a.store.pendingDeliveries(privateId)[0]!.network_answers, receipts[0]!.id);
  await assert.rejects(a.run("Zeno", "send", { ...args, message: "changed" }), /Retry key/);
  a.store.retire([local]);
  const replacement = insert(a.store, "Reviewer");
  const added = insert(a.store, "NotYet");
  a.close();
  b.mail.share(architect, "write");
  const resumed = start(alex);
  resumed.network.peers = () => [ria];
  const retried = await resumed.run("Zeno", "send", { ...args, request: "server/Dev" });
  assert.equal(retried.status, "accepted", retried.text);
  assert.deepEqual(
    (retried.receipts as Receipt[]).slice(0, 3).map((r) => r.id),
    receipts.slice(0, 3).map((r) => r.id),
  );
  assert.equal(resumed.store.pendingDeliveries(replacement).length, 0);
  assert.equal(resumed.store.pendingDeliveries(added).length, 1);
  assert.equal(b.store.pendingDeliveries(architect).length, 1);
  assert.equal(c.store.pendingDeliveries(dev).length, 1);
});

test("mail preflights route conflicts, reports queued recipients and handles self-host aliases", async (t) => {
  const { a, b, architect } = fixture(t, true);
  const local = insert(a.store, "Reviewer");
  const run = (input: object) => a.run("Zeno", "send", { message: "Note", ...input });
  await assert.rejects(run({ to: ["Reviewer", "desktop/Architect"], task: 1 }), /local/);
  await assert.rejects(run({ to: ["Reviewer", "desktop/Architect"], host: "laptop" }), /conflicting/);
  assert.equal(a.store.pendingDeliveries(local).length, 0);
  const direct = await run({ host: "ab@Mac", to: [local] });
  assert.equal(direct.status, "accepted");
  b.mail.share(architect, "write");
  a.mail.startOutbox();
  a.network.peers = () => [];
  const args = { to: [`desktop/${architect}`, "laptop/Reviewer"], id: "queued" };
  const result = await run(args);
  assert.equal(result.status, "queued", result.text);
  const [remote, here] = result.receipts as { id: string | number; status: string }[];
  assert.equal(remote?.status, "queued");
  assert.equal(here?.status, "accepted");
  assert.equal(a.store.pendingDeliveries(local).length, 2);
  a.network.peers = () => [ria];
  assert.equal((await run(args)).status, "accepted");
  await a.mail.stopOutbox();
  assert.equal(b.store.pendingDeliveries(architect).length, 1);
  assert.equal(a.store.pendingDeliveries(local).length, 2);
});

test("peer > owner > network controls listing, delivery, lineage and revocation without granting history for contact", async (t) => {
  const { a, b, c, architect, start } = fixture(t);
  const owner = { owner: alex.owner };
  const peer = { peer: alex };
  activity(b.store, architect, "2025-01-01T00:00:00.000Z");
  b.mail.share(architect, "contact", peer);
  const list = async (source: Peer) => b.mail.receive(source, { kind: "directory" });
  assert.deepEqual(await list(alex), [{ id: architect, name: "Architect", visibility: "contact", state: "idle" }]);
  for (const replacement of [
    server,
    { ...alex, host: "Other" },
    { ...alex, user: "Other" },
    { ...alex, owner: "Other" },
  ]) {
    assert.deepEqual(await list(replacement), []);
    assert.equal(b.mail.canWrite(replacement, architect), false);
  }
  await a.run("Zeno", "send", { to: ["desktop/Architect"], message: "Hello" });
  assert.equal(b.store.pendingDeliveries(architect).length, 1);
  await assert.rejects(a.mail.transcript(ria.id, architect), /unavailable/);
  b.mail.share(architect, "write", owner);
  assert.equal((await c.mail.transcript(ria.id, architect)).length, 1);
  const fork = insert(b.store, "Reader", architect);
  assert.equal(b.mail.canRead(alex, fork), false);
  assert.equal(b.mail.canWrite(alex, fork), false);
  assert.equal(b.mail.canWrite(server, fork), false);
  assert.equal((await c.mail.transcript(ria.id, fork)).length, 1);
  b.mail.share(fork, "read", peer);
  assert.deepEqual(await a.mail.transcript(ria.id, fork), []);
  b.mail.share(architect, "default", peer);
  assert.equal((await a.mail.transcript(ria.id, fork)).length, 1);
  b.mail.share(architect, "read");
  b.mail.share(architect, "private", owner);
  assert.equal(b.mail.canRead(server, architect), false);
  b.mail.share(architect, "write", peer);
  assert.equal(b.mail.canWrite(alex, architect), true);
  b.mail.share(architect, "default", peer);
  assert.deepEqual(await a.mail.transcript(ria.id, fork), []);
  assert.equal(b.mail.canWrite(alex, architect), false);
  b.close();
  const reopened = start(ria);
  assert.equal(reopened.mail.canRead(alex, architect), false);
  assert.equal(reopened.mail.canRead({ ...alex, owner: "Third" }, architect), true);
  assert.deepEqual(
    reopened.mail.sharing().rules.filter((r) => r.agent === architect),
    [{ agent: architect, audience: owner, visibility: "private" }],
  );
  reopened.mail.share(architect, "default", owner);
  assert.equal(reopened.mail.canRead(alex, architect), true);
  assert.equal(reopened.mail.canWrite(alex, architect), false);
});

test("legacy read and write grants migrate to network defaults in the original scope", (t) => {
  const { b, architect, start } = fixture(t);
  const second = insert(b.store, "Architect2");
  b.mail.share(architect, "read");
  b.mail.share(second, "write");
  b.close();
  const db = new DatabaseSync(b.file);
  db.exec(`ALTER TABLE network_access RENAME TO current_access;
    CREATE TABLE network_access(scope TEXT,agent TEXT,visibility TEXT CHECK (visibility IN ('read','write')),PRIMARY KEY(scope,agent));
    INSERT INTO network_access SELECT scope,agent,visibility FROM current_access;
    DROP TABLE current_access; PRAGMA user_version=489828055;`);
  db.close();
  const migrated = start(ria);
  assert.equal(migrated.mail.canRead(alex, architect), true);
  assert.equal(migrated.mail.canWrite(alex, architect), false);
  assert.equal(migrated.mail.canWrite(alex, second), true);
  migrated.mail.share(second, "contact", { peer: alex });
  assert.equal(migrated.mail.canRead(alex, second), false);
  migrated.close();
  assert.equal(start(ria, "another").mail.canRead(alex, architect), false);
});

test("peers pushes ranked pages to a single origin, keeps origins visible and resolves names without a directory", async (t) => {
  const { a, c, privateId } = fixture(t);
  const child = insert(a.store, "ZenoChild", privateId);
  for (let i = 0; i < 20; i++) insert(a.store, `Zeno${i}`);
  const fetch = c.network.request.bind(c.network);
  const kinds: string[] = [];
  let bytes = 0;
  c.network.request = async function* (to, payload, signal) {
    assert.equal(to, alex.id);
    kinds.push((payload as { body: { kind: string } }).body.kind);
    for await (const chunk of fetch(to, payload, signal)) {
      bytes += chunk.length;
      yield chunk;
    }
  };
  const first = await c.run("Dev", "peers", { search: "ab@Mac/zeno", limit: 2, offset: 1 });
  const [page] = JSON.parse(JSON.stringify(first.hosts));
  assert.equal(page.count, 22);
  assert.equal(page.nextOffset, 3);
  assert.equal(page.agents.length, 2);
  assert.ok(bytes < 1500);
  const [exact] = JSON.parse(
    (await c.run("Dev", "peers", { search: "ab@Mac/zenoCHILD", exact: true, topLevel: false })).text,
  );
  assert.equal(exact.agents[0].parent, privateId);
  assert.equal(exact.agents[0].address, `laptop/${child}`);
  assert.equal(exact.count, 1);
  assert.match((await c.run("Dev", "peers", { search: "laptop/Zen", exact: true })).text, /No visible/);
  await c.run("Dev", "transcript", { agent: "laptop/zeno" });
  assert.deepEqual(kinds, ["directory", "directory", "directory", "resolve", "transcript"]);
  await assert.rejects(c.run("Dev", "peers", { exact: true }), /search/);
  await assert.rejects(c.run("Dev", "peers", { limit: 65 }));
});

test("peers separates unavailable, empty and previously seen offline hosts without fabricating presence on reconnect", async (t) => {
  const { a } = fixture(t);
  a.mail.startOutbox();
  t.after(() => a.mail.stopOutbox());
  const fetch = a.network.request.bind(a.network);
  a.network.request = async function* (to, ...args) {
    if (to === server.id) throw new Error("private remote details");
    yield* fetch(to, ...args);
  };
  const result = await a.run("Zeno", "peers", {});
  assert.doesNotMatch(result.text, /private remote details/);
  const rows = JSON.parse(result.text.split("\n")[0]!);
  assert.equal(rows.find((h: Peer) => h.id === server.id).available, false);
  assert.equal(rows.find((h: Peer) => h.id === server.id).online, true);
  const empty = rows.find((h: Peer) => h.id === ria.id);
  assert.equal(empty.available, true);
  assert.equal(empty.count, 0);
  a.network.peers = () => [];
  const gone = await a.run("Zeno", "peers", { host: "ubuntu@EC2" });
  assert.match(gone.text, /offline/);
  assert.equal(JSON.parse(gone.text.split("\n")[0]!)[0].online, false);
  assert.deepEqual((await a.mail.directory()).peers, []);
  a.network.online = () => false;
  const unknown = await a.run("Zeno", "peers", { host: server.id });
  assert.equal(unknown.online, false);
  assert.deepEqual(unknown.hosts, []);
});

test("peers bounds discovery fanout, cancellation and compact preview size", async (t) => {
  const { a } = fixture(t);
  const peers = Array.from({ length: 25 }, (_, i) => ({ ...server, id: `host${i}` }));
  a.network.peers = () => peers;
  let peak = 0,
    running = 0,
    opened = 0;
  a.network.request = async function* (to, payload) {
    peak = Math.max(++running, peak);
    opened++;
    await new Promise<void>((done) => setImmediate(done));
    running--;
    const { filters } = (payload as { body: { filters: { limit: number; compact: boolean } } }).body;
    assert.equal(filters.limit, 16);
    assert.equal(filters.compact, true);
    yield JSON.stringify({ count: 1, agents: [{ id: randomUUID(), name: to, state: "idle", visibility: "private" }] });
  };
  const op = a.mail.extra.find((op) => op.name === "peers")!;
  const caller = { trajectory: null, cwd: process.cwd(), position: () => ({ seq: 0, callId: null, entryId: null }) };
  const result = await op.run(caller, {});
  const rows = JSON.parse(result.text.split("\n")[0]!);
  assert.equal(rows.flatMap((h: { agents: unknown[] }) => h.agents).length, 16);
  assert.equal(opened, 25);
  assert.equal(peak, 8);
  const abort = new AbortController();
  const pending = op.run(caller, {}, abort.signal);
  abort.abort();
  await assert.rejects(Promise.resolve(pending), { name: "AbortError" });
  assert.equal(opened, 33);
});

// Exercise the real authorization, encoder, subscriber and durable outbox,
// controlling the exact turn when a remote mutation becomes visible locally.
function followDirectory(t: TestContext) {
  const { a, b, architect } = fixture(t);
  const requests: string[] = [];
  const packets: string[] = [];
  let session = ria;
  a.network.peers = () => [session];
  a.network.peer = (id) => (id === session.id ? session : undefined);
  const fetch = a.network.request.bind(a.network);
  a.network.request = async function* (to, payload, signal) {
    const { kind, body } = JSON.parse(JSON.stringify(payload));
    requests.push(kind === "mail" ? body.kind : kind);
    if (kind === "mail") return yield* fetch(to, payload, signal);
    let line = "";
    for await (const chunk of b.mail.publisher.receive({ ...alex }, body, signal!)) {
      line += chunk;
      if (line.endsWith("\n")) {
        packets.push(line);
        line = "";
      }
      yield chunk;
    }
  };
  const sub = a.mail.subscriber;
  t.after(() => sub.close());
  const tick = () => new Promise<void>((done) => setImmediate(done));
  function reconnect() {
    session = { ...ria };
    sub.reconcile();
  }
  return { a, b, architect, requests, packets, sub, tick, reconnect };
}

test("session directory sends only changed authorized rows, forgets revocations and never crosses reconnect", async (t) => {
  const { a, b, architect, requests, packets, sub, tick, reconnect } = followDirectory(t);
  const hidden = insert(b.store, "Hidden");
  const visible = insert(b.store, "Public", hidden);
  b.mail.share(visible, "read");
  sub.reconcile();
  await tick();
  const read = () => a.run("Zeno", "peers", { host: ria.id });
  assert.match((await read()).text, /Public/);
  assert.doesNotMatch(packets[0]!, /cwd|written|Hidden|Architect|parent/);
  b.mail.publisher.flush();
  await tick();
  assert.equal(packets.length, 1);
  b.mail.share(architect, "write");
  await tick();
  assert.equal(JSON.parse(packets[1]!).put.length, 1);
  assert.deepEqual(
    (await a.mail.directory(false, ria.id)).peers[0]!.agents.map((a) => a.id),
    [architect, visible],
  );
  b.mail.share(architect, "private", { peer: alex });
  await tick();
  assert.deepEqual(JSON.parse(packets[2]!).remove, [architect]);
  assert.doesNotMatch((await read()).text, /Architect/);
  assert.deepEqual(requests, ["directory-stream"]);
  reconnect();
  assert.equal(sub.get(ria), undefined);
  await tick();
  assert.equal((await a.mail.directory(false, ria.id)).peers[0]!.projection?.revision, 1);
  assert.deepEqual(requests, ["directory-stream", "directory-stream"]);
});

test("warm names need one round trip, not a resolve; stale names cannot grant access or redirect a retry", async (t) => {
  const { a, b, architect, requests, sub, tick } = followDirectory(t);
  b.mail.share(architect, "write");
  sub.reconcile();
  await tick();
  const send = (id: string) => a.run("Zeno", "send", { to: ["desktop/@ARCHITECT"], message: "hello", id });
  const receipt = await send("first");
  assert.equal(receipt.status, "accepted");
  assert.equal((await send("first")).id, receipt.id);
  await a.run("Zeno", "transcript", { agent: "desktop/Architect" });
  assert.deepEqual(requests, ["directory-stream", "send", "transcript"]);
  b.store.retire([architect]);
  const replacement = insert(b.store, "Architect");
  await assert.rejects(send("second"), /unavailable/);
  b.mail.share(replacement, "write");
  await tick();
  await assert.rejects(send("second"), /unavailable/);
  assert.equal(b.store.pendingDeliveries(replacement).length, 0);
  const third = await send("third");
  assert.equal(third.to, `desktop/${replacement}`);
  b.mail.share(replacement, "private");
  await assert.rejects(send("fourth"), /unavailable|Expected one visible/);
  assert.equal(b.store.pendingDeliveries(replacement).length, 1);
});

test("directory revision gaps drop the entire projection and fall back to a fresh authorized read", async (t) => {
  const { a, architect } = fixture(t);
  const gap = Promise.withResolvers<void>();
  const rpc = a.network.request.bind(a.network);
  a.network.peer = (id) => (id === ria.id ? ria : undefined);
  a.network.peers = () => [ria];
  a.network.request = async function* (to, payload, signal) {
    if ((payload as { kind: string }).kind === "mail") return yield* rpc(to, payload, signal);
    const put = [{ id: architect, name: "Old", visibility: "contact", state: "idle" }];
    yield JSON.stringify({ revision: 1, put, remove: [] }) + "\n";
    await gap.promise;
    yield JSON.stringify({ revision: 3, put: [], remove: [] }) + "\n";
  };
  const sub = a.mail.subscriber;
  t.after(() => sub.close());
  sub.reconcile();
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(sub.get(ria)?.projection.revision, 1);
  gap.resolve();
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(sub.get(ria), undefined);
  const row = (await a.mail.directory(false, ria.id)).peers[0]!;
  assert.equal(row.online, true);
  assert.deepEqual(row.agents, []);
});

test("shared Orbit includes private and message-only satellites, not their internals or unrelated agents", async (t) => {
  const { a, b, c, architect } = fixture(t);
  const { store, mail } = b;
  const reviewer = insert(store, "Reviewer");
  const hidden = insert(store, "Hidden", architect);
  const nested = insert(store, "Descendant", hidden);
  const contact = insert(store, "Contact", architect);
  const { id } = store.addTask({ title: "Secret work", dir: null, parent_id: null, created_by: null }, process.cwd());
  store.setTaskStatus(id, "ready", null, null);
  for (const agent of [architect, reviewer, hidden, contact]) store.joinTask(id, agent, -1, false);
  mail.share(architect, "read");
  mail.share(reviewer, "write");
  mail.share(nested, "read");
  mail.share(contact, "contact");
  const center = { id: architect, name: "Architect", visibility: "read", state: "idle" };
  const satellite = {
    id: reviewer,
    name: "Reviewer",
    visibility: "write",
    state: "idle",
    rank: 2,
    reason: "Working together",
  };
  const raw = () => mail.receive(alex, { kind: "orbit", id: architect });
  const projected = () => a.mail.orbit(ria.id, architect);
  const peers = [
    { ...satellite, name: "Hidden", id: hidden, visibility: "private" },
    { ...satellite, name: "Contact", id: contact, visibility: "private" },
    { ...satellite, name: "Descendant", id: nested, visibility: "read", rank: 5, reason: "Recent handoff" },
  ];
  const initial = { center, satellites: [satellite, ...peers] };
  assert.deepEqual(await raw(), initial);
  assert.deepEqual(await projected(), initial);
  await assert.rejects(a.mail.orbit(ria.id, contact), /unavailable/);
  mail.share(reviewer, "private", { peer: alex });
  const limited = { center, satellites: [{ ...satellite, visibility: "private" }, ...peers] };
  assert.deepEqual(await raw(), limited);
  assert.deepEqual(await projected(), limited);
  await assert.rejects(a.mail.transcript(ria.id, reviewer), /unavailable/);
  await assert.rejects(a.mail.orbit(ria.id, reviewer), /unavailable/);
  assert.deepEqual(await c.mail.orbit(ria.id, architect), initial);
  mail.share(architect, "contact", { owner: alex.owner });
  await assert.rejects(projected(), /unavailable/);
});

test("shared Orbit retains a completed private delegate until automatic Leave without granting access", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { a, b, architect } = fixture(t);
  const { store, mail } = b;
  store.claimHost({ id: "test", hostname: "test", pid: process.pid, state_dir: "." }, () => false);
  const id = randomUUID();
  store.addTrajectory(
    { id, name: "Finished", started_by: architect, cwd: process.cwd() },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  store.coordination.end(store.coordination.start("test", id, []), { outcome: "success" });
  mail.share(architect, "read");
  const view = () => a.mail.orbit(ria.id, architect);
  t.mock.timers.tick(59 * 60_000);
  assert.deepEqual((await view()).satellites, [
    { id, name: "Finished", state: "idle", visibility: "private", rank: 5, reason: "Recent handoff" },
  ]);
  await assert.rejects(a.mail.transcript(ria.id, id), /unavailable/);
  t.mock.timers.tick(60_000);
  assert.deepEqual((await view()).satellites, []);
  store.coordination.end(store.coordination.start("test", id, []), { outcome: "failure" });
  t.mock.timers.tick(24 * 3600_000);
  assert.deepEqual(
    (await view()).satellites.map((a) => a.id),
    [id],
    "failed delegates do not age out",
  );
  await assert.rejects(a.mail.transcript(ria.id, id), /unavailable/);
});

test("shared Orbit rejects unexpected metadata, wrong centers and ambiguous endpoints", async (t) => {
  const { a, b, architect } = fixture(t);
  b.mail.share(architect, "read");
  const child = insert(b.store, "Child", architect);
  const view = await a.mail.orbit(ria.id, architect);
  const [sat] = view.satellites;
  assert.equal(sat!.id, child);
  assert.throws(() => parseOrbit(view, child));
  for (const override of [{ name: "ARCHITECT" }, { id: architect }, { reason: "Secret work" }, { task: 1 }])
    assert.throws(() => parseOrbit({ ...view, satellites: [{ ...sat, ...override }] }, architect));
});

test("directory projects spawn and fork links only between readable endpoints", async (t) => {
  const { b, architect } = fixture(t);
  const { mail, store } = b;
  const child = randomUUID();
  store.addTrajectory(
    { id: child, name: "Junior", started_by: architect, cwd: process.cwd() },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  const fork = insert(store, "Branch", architect);
  for (const id of [architect, child, fork]) mail.share(id, "read");
  const list = async () => JSON.stringify(await mail.receive(alex, { kind: "directory" }));
  assert.match(await list(), new RegExp(`"startedBy":"${architect}"`));
  assert.match(await list(), new RegExp(`"parent":"${architect}"`));
  mail.share(architect, "contact", { peer: alex });
  assert.doesNotMatch(await list(), /startedBy|parent/);
  mail.share(architect, "default", { peer: alex });
  mail.share(child, "contact");
  mail.share(fork, "contact");
  assert.doesNotMatch(await list(), /startedBy|parent/);
});

test("Orbit presence follows projected satellites for this identity, independently of transcript access", async (t) => {
  const { a, b, architect: id } = fixture(t);
  const { store, mail } = b;
  mail.share(id, "read");
  const child = insert(store, "Satellite", id);
  const other = insert(store, "Other");
  mail.share(other, "read");
  const owner = { kind: "live", id, tab: randomUUID() };
  const viewer = { ...owner, tab: randomUUID() };
  const watch = { type: "watch", sight: null, generation: randomUUID(), revision: 0 };
  await mail.receive(ria, { ...owner, action: { type: "join" } });
  await mail.receive(alex, { ...viewer, action: { type: "join" } });
  const hover = (agent: string) =>
    mail.receive(ria, { ...owner, action: { ...watch, orbit: { id: agent, pointer: { agent } } } });
  const visible = async () => JSON.stringify(await mail.receive(alex, { ...viewer, action: watch }));
  await hover(child);
  await mail.receive(server, { kind: "orbit", id }); // Same owner but a different authenticated peer.
  assert.ok(!(await visible()).includes(child));
  await a.mail.orbit(ria.id, id);
  assert.ok((await visible()).includes(child));
  await hover(other);
  assert.ok(!(await visible()).includes(other));
  await hover(child);
  mail.share(child, "private", { peer: alex });
  assert.ok((await visible()).includes(child));
  await a.mail.orbit(ria.id, id);
  assert.ok((await visible()).includes(child));
  store.retire([child]);
  await a.mail.orbit(ria.id, id);
  assert.ok(!(await visible()).includes(child));
});

test("browser-only Constellation routes require accepted mail, readable endpoints, and the original installation", async (t) => {
  const { a, b, privateId, architect, start } = fixture(t);
  b.mail.share(architect, "write");
  await a.run("Zeno", "send", { host: ria.id, to: ["Architect"], message: "Working together" });
  assert.equal((await a.mail.directory()).contacts, undefined);
  assert.equal((await b.mail.browserDirectory()).contacts, undefined);
  const outbound = (await a.mail.browserDirectory()).contacts!;
  assert.equal(outbound.length, 1);
  assert.ok(outbound[0]!.at <= Date.now());
  assert.deepEqual(outbound[0], { sender: privateId, recipient: `${ria.id}/${architect}`, at: outbound[0]!.at });
  a.mail.share(privateId, "read");
  const inbound = (await b.mail.browserDirectory()).contacts!;
  assert.equal(inbound.length, 1);
  assert.ok(inbound[0]!.at <= Date.now());
  assert.deepEqual(inbound[0], { sender: `${alex.id}/${privateId}`, recipient: architect, at: inbound[0]!.at });
  b.mail.share(architect, "contact");
  assert.equal((await a.mail.browserDirectory()).contacts, undefined);
  b.mail.share(architect, "write");
  a.close();
  assert.equal((await start(alex, "other").mail.browserDirectory()).contacts, undefined);
});
