// node --test test/owner-code-room.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { codeRooms } from "../src/code-rooms.ts";
import { roomChatCapacity, roomChatLimit } from "../src/core/code-room.ts";
import { RemoteRefusal } from "../src/network-rpc.ts";
import { networkBrowser, ownerApi } from "../src/network-browser.ts";

const path = "story.txt";
const directory = "/owner/beta/api/network";
const sync = (scope, update) => ({ ...scope, type: "sync", path, update });

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "owner-code-room-"));
  const root = join(dir, "project"),
    state = join(dir, "state");
  const env = process.env;
  process.env = { ...env, HOME: dir, XDG_CONFIG_HOME: dir };
  t.after(() => {
    process.env = env;
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(state);
  mkdirSync(root);
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, env: { HOME: dir, PATH: env.PATH, GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "-q");
  writeFileSync(join(root, path), "one\ntwo\n");
  git("add", path);

  // Only the peer transport and mail directory are synthetic. Both browser hops use loopback HTTP.
  const nodes = new Map(),
    calls = [];
  async function machine(id, owner = "me") {
    const self = { id, host: id, user: "test", owner };
    const network = {
      self,
      online: () => true,
      peer: (key) => (key === id ? undefined : nodes.get(key)?.self),
      peers: () => Array.from(nodes.values(), (n) => n.self).filter((p) => p !== self),
      async *request(key, { kind, body }, signal, binary = false) {
        const target = nodes.get(key);
        if (kind === "owner") {
          assert.equal(target.self.owner, owner);
          yield* target.ownerApi(body, signal, binary, self);
          return;
        }
        assert.equal(kind, "code-room");
        calls.push(body.type);
        yield JSON.stringify(target.rooms.receive(self, body));
      },
      requestBytes(...args) {
        return this.request(...args, true);
      },
    };
    const rooms = codeRooms(() => network, {}, state);
    const connection = {
      rooms,
      network: () => network,
      mail: { routes: { host: (x) => x }, browserDirectory: (local) => ({ self, local }), sharing: () => ({}) },
    };
    const server = createServer(async (req, res) => {
      try {
        await networkBrowser(connection, new URL(req.url, "http://127.0.0.1"), req, res);
      } catch (error) {
        res.writeHead(error.status ?? 500);
        res.end(JSON.stringify({ error: error.message }));
      }
    });
    t.after(() => {
      rooms.close();
      server.close();
      server.closeAllConnections();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;
    async function call(route, body, status = 200) {
      const response = await fetch(origin + "/api/network" + route, {
        method: body ? "POST" : "GET",
        body: JSON.stringify(body),
        headers: { accept: "application/json", "content-type": "application/json" },
      });
      const value = await response.json();
      assert.equal(response.status, status, `${body?.type ?? route}: ${JSON.stringify(value)}`);
      return value;
    }
    const create = (peer) =>
      rooms.browser({ type: "create", root, repository: true, open: !peer, peers: peer ? [peer] : [] });
    const node = { self, rooms, ownerApi: ownerApi(origin, randomUUID()), call, create };
    nodes.set(id, node);
    return node;
  }
  const alpha = await machine("alpha"),
    beta = await machine("beta");
  const remote = (body, status) => alpha.call(directory + "/code-room", body, status);
  return { root, alpha, beta, machine, calls, remote };
}

test("owner tunnel joins an invite as a distinct machine and merges concurrent drafts", async (t) => {
  const { alpha, beta, remote, root } = await fixture(t);
  const local = (body) => alpha.call("/code-room", body);
  const { id } = await alpha.create(beta.self);
  const dir = await alpha.call(directory);
  assert.equal(dir.local, true);
  assert.equal(dir.codeRoomSource, alpha.self.id);
  // Even identical tab IDs on the two machines must not collapse their selections.
  const host = { host: alpha.self, id, tab: randomUUID() },
    guest = { ...host, access: dir.codeRooms[0].access };
  assert.deepEqual(await remote({ ...guest, type: "browse", query: "stor", offset: 0 }), { paths: [path], total: 1 });
  const cursor = (head) => ({ revision: 0, selection: { head, anchor: head } });
  const [first, second] = await Promise.all([local(sync(host, cursor(1))), remote(sync(guest, cursor(6)))]);
  assert.notEqual(first.view.key, second.view.key);
  const { view } = await remote(sync(guest));
  assert.deepEqual(view.members.map((m) => m.peer).sort(), ["alpha", "beta"]);
  assert.equal(view.draft.selections[first.view.key].head, 1);
  assert.equal(view.draft.selections[second.view.key].head, 6);
  const edit = (head, parts) => ({ ...cursor(head), change: { id: randomUUID(), parts } });
  await Promise.all([local(sync(host, edit(1, ["A", 8]))), remote(sync(guest, edit(9, [8, "B"])))]);
  for (const { view } of await Promise.all([local(sync(host)), remote(sync(guest))])) {
    assert.equal(view.draft.text, "Aone\ntwo\nB");
    assert.equal(view.draft.revision, 2);
  }
  assert.equal(readFileSync(join(root, path), "utf8"), "one\ntwo\n");
  await remote({ ...guest, type: "leave" });
  assert.deepEqual(
    (await local(sync(host))).view.members.map((m) => m.peer),
    ["alpha"],
  );
  await local({ type: "revoke", id, peer: beta.self });
  assert.deepEqual((await alpha.call(directory)).codeRooms, []);
  await remote(sync(guest), 410);
});

test("owner tunnel joins network-open offers but cannot route onward or control rooms", async (t) => {
  const { alpha, beta, machine, remote, calls, root } = await fixture(t);
  const other = await machine("charlie"),
    foreign = await machine("delta", "someone else");
  const open = await alpha.create(),
    unrelated = await other.create(beta.self),
    own = await beta.create(alpha.self);
  const { codeRooms: offers } = await alpha.call(directory);
  assert.deepEqual(
    offers.map((r) => r.id),
    [open.id],
  );
  assert.equal(offers[0].open, true);
  const { codeRooms: others } = await other.call(directory + "?local=1");
  assert.deepEqual(
    others.map((r) => r.id),
    [unrelated.id],
  );
  assert.deepEqual((await beta.call("?local=1")).codeRooms, []);
  await foreign.call(directory, undefined, 403);
  const tab = randomUUID(),
    scope = ({ host, id, access }) => ({ host, id, access, tab });
  const guest = scope(offers[0]),
    third = scope(others[0]);
  assert.equal((await remote(sync(guest))).view.members[0].peer, beta.self.id);
  const before = calls.length;
  for (const body of [
    sync(third),
    { ...third, type: "chat", nonce: randomUUID(), text: "No relay" },
    { ...third, type: "browse", query: "", offset: 0 },
    { ...third, type: "leave" },
    sync(scope(own)),
    { ...guest, type: "grant", agent: randomUUID() },
    { ...guest, type: "remove", agent: randomUUID() },
    { ...guest, type: "dismiss" },
    { type: "save", id: own.id, path, revision: 0 },
    { type: "end", id: own.id },
    { type: "visibility", id: own.id, open: true },
    { type: "invite", id: own.id, peers: [other.self] },
    { type: "create", root, repository: true, peers: [other.self], open: false },
  ])
    await remote(body, 403);
  await remote({ ...guest, type: "leave", access: randomUUID() }, 409);
  assert.equal(calls.length, before);
});

const chat = (scope, text) => ({ ...scope, type: "chat", text, nonce: randomUUID() });

test("chat over owner tunnel: authenticated attribution, retry, delta delivery, leave and revoke", async (t) => {
  const { alpha, beta, remote, calls } = await fixture(t);
  const { id } = await alpha.create(beta.self);
  const host = { host: alpha.self, id, tab: randomUUID() };
  const guest = { ...host, access: beta.rooms.list()[0].access };
  const message = { ...chat(guest, " Check this "), path, line: 2 };
  await remote(message, 409);
  const [a, b] = await Promise.all([alpha.rooms.browser(sync(host)), remote(sync(guest))]);
  assert.equal(a.chat, true);
  assert.equal(b.chat, true);
  const sent = await remote(message);
  assert.equal(sent.text, "Check this");
  assert.equal(sent.key, b.view.key);
  assert.equal(sent.peer, beta.self.id);
  assert.equal(sent.name, beta.self.owner);
  assert.equal(sent.path, path);
  assert.equal(sent.line, 2);
  assert.deepEqual(await remote(message), sent);
  const reply = await alpha.rooms.browser({ ...chat(host, "Thanks"), nonce: message.nonce });
  assert.equal(reply.key, a.view.key);
  assert.equal(reply.id, sent.id + 1);
  assert.deepEqual((await alpha.rooms.browser({ ...sync(host), chatAfter: 0 })).view.chat, [sent, reply]);
  assert.equal((await remote(sync(guest))).view.chat, undefined);
  assert.deepEqual((await remote({ ...sync(guest), chatAfter: sent.id })).view.chat, [reply]);
  const before = calls.length;
  assert.equal((await remote({ ...sync(guest), chatAfter: reply.id })).view.chat, undefined);
  assert.deepEqual(calls.slice(before), ["sync"]);
  const { host: _host, ...wire } = message;
  for (const invalid of [
    { name: "spoof" },
    { key: a.view.key },
    { text: "  " },
    { text: "x".repeat(roomChatLimit + 1) },
    { access: randomUUID() },
    { path: "other" },
    { line: 4 },
    { line: undefined },
  ])
    assert.throws(() => alpha.rooms.receive(beta.self, { ...wire, nonce: randomUUID(), ...invalid }), RemoteRefusal);
  assert.throws(() => alpha.rooms.receive({ ...beta.self, owner: "spoof" }, wire), RemoteRefusal);
  await remote({ ...guest, type: "leave" });
  await remote(message, 409);
  await remote(sync(guest));
  await alpha.rooms.browser({ type: "revoke", id, peer: beta.self });
  assert.throws(() => alpha.rooms.receive(beta.self, wire), RemoteRefusal);
  await remote(message, 409);
  await remote(sync(guest), 410);
  await alpha.rooms.browser({ type: "invite", id, peers: [beta.self] });
  const renewed = { ...guest, access: beta.rooms.list()[0].access };
  assert.equal((await remote({ ...sync(renewed), chatAfter: 0 })).view.chat, undefined);
  assert.throws(() => alpha.rooms.receive(beta.self, wire), RemoteRefusal);
  assert.notEqual((await remote({ ...message, access: renewed.access })).key, sent.key);
});

test("chat works without a file and retains only recent messages; no agent or pre-invite history", async (t) => {
  const { alpha, beta, machine } = await fixture(t);
  const { id } = await alpha.create(beta.self);
  const host = { host: alpha.self, id, tab: randomUUID() };
  await alpha.rooms.browser({ ...host, type: "sync" });
  for (let i = 0; i < roomChatCapacity + 5; ++i) await alpha.rooms.browser(chat(host, String(i)));
  const { view } = await alpha.rooms.browser({ ...host, type: "sync", chatAfter: 0 });
  assert.equal(view.path, "");
  assert.equal(view.chat.length, roomChatCapacity);
  assert.equal(view.chat[0].text, "5");
  const makeRequest = (machine) => ({
    type: "sync",
    id,
    tab: randomUUID(),
    access: machine.rooms.list()[0].access,
    chatAfter: 0,
  });
  assert.equal(alpha.rooms.receive(beta.self, { ...makeRequest(beta), agent: "Reader" }).chat, undefined);
  const third = await machine("gamma", "another owner");
  await alpha.rooms.browser({ type: "invite", id, peers: [third.self] });
  const fresh = await alpha.rooms.browser(chat(host, "hello"));
  assert.deepEqual(alpha.rooms.receive(third.self, makeRequest(third)).chat, [fresh]);
});

test("legacy offer fallback never replays sync or sends chat fields to a legacy host", async (t) => {
  const { alpha, beta, remote, calls } = await fixture(t);
  const receive = beta.rooms.receive;
  beta.rooms.receive = (from, body) => {
    if (body.chat) throw new RemoteRefusal("Unknown field");
    return receive(from, body);
  };
  const { id } = await alpha.create(beta.self);
  assert.deepEqual(calls, ["offer", "offer"]);
  const guest = { host: alpha.self, id, tab: randomUUID(), access: beta.rooms.list()[0].access };
  const legacy = alpha.rooms.receive;
  alpha.rooms.receive = (from, body) => {
    assert.ok(!("chatAfter" in body));
    return legacy(from, body);
  };
  assert.equal((await remote({ ...sync(guest), chatAfter: 0 })).chat, false);
  await remote(chat(guest, "not supported"), 409);
  assert.deepEqual(calls, ["offer", "offer", "sync"]);
});

test("a withdrawal overtaking a sync response discards its chat and draft", async (t) => {
  const { alpha, beta, remote } = await fixture(t);
  const { id } = await alpha.create(beta.self);
  const host = { host: alpha.self, id, tab: randomUUID() };
  const guest = { ...host, access: beta.rooms.list()[0].access };
  await alpha.rooms.browser(sync(host));
  await alpha.rooms.browser(chat(host, "in flight"));
  const receive = alpha.rooms.receive;
  alpha.rooms.receive = (from, body) => {
    const reply = receive(from, body);
    beta.rooms.receive(alpha.self, { type: "withdraw", id, access: guest.access });
    return reply;
  };
  await remote({ ...sync(guest), chatAfter: 0 }, 410);
});
