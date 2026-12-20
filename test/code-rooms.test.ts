import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { directoryIdentity } from "../src/base-directory.ts";
import { codeRooms } from "../src/code-rooms.ts";
import { codebaseFile } from "../src/codebase-files.ts";
import { roomCatalog, roomCapacity, roomView, type RoomEntry } from "../src/core/code-room.ts";
import type { Peer } from "../src/core/network.ts";
import { RemoteRefusal, type Network } from "../src/network-rpc.ts";
import { openStore } from "../src/store.ts";
import { tempDir } from "./harness.ts";

const host = { id: "desk", host: "box", user: "dev", owner: "Sam" };
const peer = { id: "lab", host: "book", user: "dev", owner: "Pat" };
const path = "main.ts";
function change(revision: number, ...parts: (string | number)[]) {
  return { revision, selection: null, change: { id: randomUUID(), parts } };
}

async function fixture(t: TestContext, setup?: (root: string) => void) {
  const root = join(tempDir("code-room-work-"), "project");
  mkdirSync(root);
  const state = tempDir("code-room-state-");
  const disk = join(root, path);
  writeFileSync(disk, "old\r\n");
  function pin(path: string) {
    return { root, path, identity: directoryIdentity(root), revision: codebaseFile(root, state, path).revision };
  }
  // Keep transport deterministic but cross the JSON and authenticated-sender boundary both ways.
  const routes = new Map<string, ReturnType<typeof codeRooms>>();
  function endpoint(self: Peer, other: Peer) {
    const store = openStore(":memory:");
    let connected: Peer | undefined = other;
    const sent: string[] = [];
    const net: Network = {
      self,
      peers: () => (connected ? [connected] : []),
      peer: (id) => (id === other.id ? connected : undefined),
      online: () => true,
      close: async () => {},
      async *request(to, request) {
        assert.equal(to, other.id);
        const { kind, body } = JSON.parse(JSON.stringify(request));
        assert.equal(kind, "code-room");
        sent.push(body.type);
        yield JSON.stringify(routes.get(to)!.receive(self, body));
      },
    };
    const rooms = codeRooms(() => net, store, state);
    routes.set(self.id, rooms);
    t.after(() => {
      rooms.close();
      store.close();
    });
    return {
      ...rooms,
      sent,
      store,
      link: (online: boolean) => {
        connected = online ? { ...other } : undefined;
        rooms.reconcile();
      },
    };
  }
  const owner = endpoint(host, peer),
    guest = endpoint(peer, host);
  setup?.(root);
  await owner.browser({ type: "create", root, file: pin(path), peers: [peer], open: false, repository: !!setup });
  const offer = guest.list()[0] as RoomEntry;
  const { id, access } = offer;
  assert.ok(access);
  const scope = { host, id, access, tab: randomUUID() };
  const sync = { type: "sync", id, access, tab: scope.tab };
  const view = (patch: object = {}) => roomView.parse(owner.receive(peer, { ...sync, ...patch }));
  return { root, disk, pin, owner, guest, offer, id, scope, sync, view };
}

test("a room invite pins peer and access; remote sync cannot open another path, save or add", async (t) => {
  const { root, pin, owner, guest, offer, id, scope, sync, view } = await fixture(t);
  assert.deepEqual(offer, { host, id, title: path, access: scope.access, invited: [] });
  const result = await guest.browser({ ...scope, type: "sync" });
  assert.ok("view" in result);
  assert.equal(result.view.draft.text, "old\n");
  assert.ok(!JSON.stringify(result).includes(root));
  for (const field of ["owner", "user", "host", "id"])
    assert.throws(() => owner.receive({ ...peer, [field]: "other" }, sync), RemoteRefusal);
  writeFileSync(join(root, "other.ts"), "private");
  const file = pin("other.ts");
  for (const body of [
    { ...sync, access: undefined },
    { ...sync, access: randomUUID() },
    { ...sync, path: file.path },
    { type: "save", id, path, revision: 0 },
    { type: "add", id, file },
    { type: "end", id },
  ])
    assert.throws(() => owner.receive(peer, body), RemoteRefusal);
  await owner.browser({ type: "add", id, file });
  assert.equal(view({ path: file.path }).draft.text, "private");
  await owner.browser({ type: "end", id });
  assert.throws(() => view(), RemoteRefusal);
});

test("late invitations cannot retrieve deleted source, even by requesting earlier history", async (t) => {
  const { owner, guest, id, sync } = await fixture(t);
  await owner.browser({ type: "revoke", id, peer });
  const local = { type: "sync", host, id, tab: randomUUID() };
  await owner.browser({ ...local, update: change(0, "removed", 4) });
  await owner.browser({ ...local, update: change(1, -10, "now", 1) });
  await owner.browser({ type: "invite", id, peers: [peer] });
  const access = (guest.list()[0] as RoomEntry).access;
  assert.notEqual(access, sync.access);
  const current = { ...sync, access };
  assert.throws(() => owner.receive(peer, sync), RemoteRefusal);
  const view = roomView.parse(owner.receive(peer, current));
  assert.deepEqual(view.draft.history, []);
  assert.equal(view.draft.text, "now\n");
  assert.doesNotMatch(JSON.stringify(view), /old|removed/);
  assert.throws(() => owner.receive(peer, { ...current, type: "base", path }), RemoteRefusal);
  assert.deepEqual(await owner.browser({ type: "base", path, id }), { base: "old\n" });
  assert.throws(() => owner.receive(peer, { ...current, update: { revision: 0, selection: null } }), RemoteRefusal);
  assert.equal(
    roomView.parse(owner.receive(peer, { ...current, update: change(2, "new", -3, 1) })).draft.text,
    "new\n",
  );
});

test("rejoining after a lost acknowledgement deduplicates the browser edit; stale agent edits are refused", async (t) => {
  const { owner, view, sync } = await fixture(t);
  const update = change(0, "prefix ", 4);
  const first = view({ update });
  owner.receive(peer, { ...sync, type: "leave" });
  const retry = view({ update });
  assert.equal(retry.key, first.key);
  assert.equal(retry.draft.text, "prefix old\n");
  assert.equal(retry.draft.revision, 1);
  assert.throws(() => view({ tab: randomUUID(), agent: "Kit", update: change(0, "stale", 4) }), RemoteRefusal);
  assert.equal(view().draft.text, retry.draft.text);
});

test("only explicit host saves write reviewed revisions, preserving line endings and refusing disk conflicts", async (t) => {
  const { owner, view, disk, id } = await fixture(t);
  assert.equal(view({ update: change(0, "new", -3, 1) }).files[0]!.saved, false);
  const save = (revision: number) => owner.browser({ type: "save", id, path, revision });
  await assert.rejects(save(0), /draft changed/i);
  assert.equal(readFileSync(disk, "utf8"), "old\r\n");
  await save(1);
  assert.equal(readFileSync(disk, "utf8"), "new\r\n");
  assert.equal(view().files[0]!.saved, true);
  view({ update: change(1, "draft", -3, 1) });
  writeFileSync(disk, "external");
  await assert.rejects(save(2), /disk changed/i);
  assert.equal(readFileSync(disk, "utf8"), "external");
  assert.equal(view().draft.text, "draft\n");
});

test("sharing requires the pinned file revision and saves reject replacement project directories", async (t) => {
  const { owner, root, pin, disk, id, view } = await fixture(t);
  const other = join(root, "other.ts");
  writeFileSync(other, "first");
  const file = pin("other.ts");
  writeFileSync(other, "second");
  await assert.rejects(owner.browser({ type: "add", id, file }), /file changed/i);
  view({ update: change(0, "new", -3, 1) });
  renameSync(root, root + "-old");
  mkdirSync(root);
  writeFileSync(disk, "old\r\n");
  await assert.rejects(owner.browser({ type: "save", id, path, revision: 1 }), /directory changed/i);
  assert.equal(readFileSync(disk, "utf8"), "old\r\n");
});

test("a guest agent can edit but its old grant cannot follow a revoked and reissued invitation", async (t) => {
  const { guest, owner, id, scope, view, disk } = await fixture(t);
  const cwd = tempDir("code-room-guest-");
  const agent = randomUUID();
  guest.store.addTrajectory(
    { id: agent, name: "Mira", cwd, started_by: null },
    { base_seq: -1, origin: "start", note: null, messages: [] },
  );
  const caller = {
    trajectory: guest.store.requireTrajectory("Mira"),
    cwd,
    position: () => ({ seq: 0, entryId: null, callId: null }),
  };
  const run = async (params: Record<string, unknown>) => guest.operation.run(caller, params);
  await guest.browser({ ...scope, type: "grant", agent });
  const grant = JSON.parse((await run({})).text).rooms[0].grant;
  await run({ grant, path, edit: { revision: 0, find: "old", replace: "new" } });
  const snapshot = view();
  assert.equal(snapshot.draft.text, "new\n");
  assert.ok(snapshot.members.some((m) => m.agent && m.name.includes("Mira")));
  assert.equal(readFileSync(disk, "utf8"), "old\r\n");
  await owner.browser({ type: "revoke", id, peer });
  await assert.rejects(run({ grant }));
  await owner.browser({ type: "invite", id, peers: [peer] });
  await assert.rejects(run({ grant }));
});

function git(root: string, ...args: string[]) {
  execFileSync("git", args, { cwd: root });
}
function repository(root: string) {
  git(root, "init", "-q");
  mkdirSync(join(root, "src"));
  for (let i = 0; i < roomCapacity + 10; i++) writeFileSync(join(root, `src/file-${i}`), "start");
  writeFileSync(join(root, "binary"), "a\0b");
  writeFileSync(join(root, ".gitignore"), "ignored\n");
  writeFileSync(join(root, "ignored"), "secret");
  symlinkSync("main.ts", join(root, "link"));
  git(root, "add", ".");
  writeFileSync(join(root, "private"), "not tracked");
}

test("repository guests page and search tracked names, opening working drafts lazily through the same session", async (t) => {
  const { guest, owner, offer, root, scope, view, id } = await fixture(t, repository);
  assert.equal(offer.repository, true);
  assert.equal(owner.list()[0]?.repository, true);
  const browse = { ...scope, type: "browse", query: "", offset: 0 };
  const first = roomCatalog.parse(await guest.browser(browse));
  assert.equal(first.paths.length, 100);
  const second = roomCatalog.parse(await guest.browser({ ...browse, offset: 100 }));
  assert.equal(first.total, roomCapacity + 13);
  assert.equal(new Set([...first.paths, ...second.paths]).size, first.total);
  const other = "src/file-45";
  assert.deepEqual(await guest.browser({ ...browse, query: "FILE-45" }), { paths: [other], total: 1 });
  assert.deepEqual(await owner.browser({ ...browse, host, query: "FILE-45" }), { paths: [other], total: 1 });
  assert.equal(view().files.length, 1);
  const disk = join(root, other);
  writeFileSync(disk, "now");
  const file = view({ path: other, agent: "Kit", browse: { query: "FILE-45", offset: 0 } });
  assert.deepEqual(file.catalog, { paths: [other], total: 1 });
  assert.equal(file.draft.text, "now");
  view({ path: other, update: change(0, "then", -3) });
  assert.equal(readFileSync(disk, "utf8"), "now");
  await owner.browser({ type: "save", id, path: other, revision: 1 });
  assert.equal(readFileSync(disk, "utf8"), "then");
  await owner.browser({ type: "revoke", id, peer });
  await assert.rejects(guest.browser(browse));
  assert.throws(() => view({ path: other }), RemoteRefusal);
});

test("repository sharing grants exact starting names, not arbitrary paths or links, even after disk replacements", async (t) => {
  const { root, view, owner, pin, id, sync } = await fixture(t, repository);
  git(root, "add", "private");
  await assert.rejects(owner.browser({ type: "add", file: pin("private"), id }));
  assert.throws(
    () => owner.receive(peer, { ...sync, type: "browse", query: "", offset: 0, access: randomUUID() }),
    RemoteRefusal,
  );
  unlinkSync(join(root, "src/file-1"));
  symlinkSync("../private", join(root, "src/file-1"));
  for (const path of [
    "private",
    "ignored",
    "link",
    "binary",
    ".git/config",
    "src/../private",
    "src/file-1",
    "/etc/hosts",
  ])
    assert.throws(() => view({ path }), RemoteRefusal);
  renameSync(root, root + "-old");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/file-2"), "private");
  assert.throws(() => view({ path: "src/file-2" }), RemoteRefusal);
});

test("browsing beyond cache capacity preserves dirty and active drafts and rejects stale operations on reopened disk files", async (t) => {
  const { root, view } = await fixture(t, repository);
  const active = "src/file-0",
    dirty = "src/file-1",
    clean = "src/file-2";
  view({ tab: randomUUID(), path: active });
  view({ path: dirty, update: change(0, "edit", -5) });
  const before = view({ path: clean });
  for (let i = 3; i < roomCapacity + 10; i++) view({ path: `src/file-${i}` });
  const files = view().files;
  assert.equal(files.length, roomCapacity);
  assert.ok(files.some((f) => f.path === active));
  assert.ok(!files.some((f) => f.path === clean));
  assert.equal(view({ path: dirty }).draft.text, "edit");
  writeFileSync(join(root, clean), "fresh");
  assert.throws(() => view({ path: clean, update: change(before.draft.revision, "stale", -5) }), RemoteRefusal);
  const reopened = view({ path: clean });
  assert.equal(reopened.draft.text, "fresh");
  assert.ok(reopened.draft.revision > before.draft.revision);
});

test("explicit rooms cannot be widened by the caller; non-Git and untracked seeds cannot start repository sessions", async (t) => {
  const { owner, root, guest, scope, pin, view } = await fixture(t);
  await assert.rejects(guest.browser({ ...scope, type: "browse", query: "", offset: 0 }));
  assert.throws(() => view({ browse: { query: "", offset: 0 } }), RemoteRefusal);
  const create = { type: "create", root, peers: [peer], open: false, repository: true, file: pin(path) };
  await assert.rejects(owner.browser(create), /Git working tree/);
  git(root, "init", "-q");
  await assert.rejects(owner.browser(create), /tracked/);
});

test("an explicit invitation survives restriction while the invitee is offline", async (t) => {
  const { owner, guest, id, scope } = await fixture(t);
  await owner.browser({ type: "visibility", id, open: true });
  assert.equal(guest.list()[0]?.open, true);
  owner.link(false);
  guest.link(false);
  await owner.browser({ type: "visibility", id, open: false });
  guest.link(true);
  owner.link(true);
  const restored = guest.list()[0] as RoomEntry;
  assert.equal(restored.access, scope.access);
  assert.ok(!restored.open);
  const result = await guest.browser({ ...scope, type: "sync" });
  assert.ok("view" in result && result.view.draft.text === "old\n");
});

test("open sessions welcome later peers but restriction invalidates their previous tickets and presence", async (t) => {
  const { owner, guest, id, root } = await fixture(t, repository);
  await owner.browser({ type: "end", id });
  owner.link(false);
  guest.link(false);
  const created = await owner.browser({ type: "create", root, repository: true, open: true, peers: [] });
  assert.ok("id" in created && created.open);
  assert.deepEqual(guest.list(), []);
  guest.link(true);
  owner.link(true);
  const offered = guest.list()[0] as RoomEntry;
  assert.equal(offered.title, "project");
  assert.ok(!JSON.stringify(offered).includes(root));
  assert.deepEqual(owner.list()[0]?.invited, []);
  const sync = { type: "sync", id: created.id, tab: randomUUID(), access: offered.access };
  const landing = roomView.parse(owner.receive(peer, sync));
  assert.equal(landing.path, "");
  assert.deepEqual(landing.files, []);
  assert.throws(() => owner.receive(peer, { ...sync, update: change(0, "oops") }), RemoteRefusal);
  const read = roomView.parse(owner.receive(peer, { ...sync, path }));
  assert.equal(read.draft.text, "old\n");
  await owner.browser({ type: "visibility", id: created.id, open: false });
  assert.throws(() => owner.receive(peer, sync), RemoteRefusal);
  assert.deepEqual(guest.list(), []);
  const local = await owner.browser({ ...sync, access: undefined, host });
  assert.ok("view" in local && local.view.members.length === 1);
  await owner.browser({ type: "visibility", id: created.id, open: true });
  assert.notEqual((guest.list()[0] as RoomEntry).access, offered.access);
  assert.throws(() => owner.receive(peer, sync), RemoteRefusal);
});

test("partial batch failure keeps successful invitations; complete failure creates no room", async (t) => {
  const { owner, guest, id, root, pin } = await fixture(t);
  await owner.browser({ type: "end", id });
  const offline = { ...peer, id: "offline" };
  const body = { type: "create", file: pin(path), root, open: false };
  await assert.rejects(owner.browser({ ...body, peers: [offline] }), /Could not invite/);
  assert.deepEqual(owner.list(), []);
  const created = await owner.browser({ ...body, peers: [offline, peer] });
  assert.ok("id" in created && "failed" in created);
  assert.deepEqual(created.failed, [offline.id]);
  assert.deepEqual(created.invited, [peer]);
  assert.equal(guest.list()[0]?.id, created.id);
});

test("an agent searching the catalog keeps its last file and selection", async (t) => {
  const { view } = await fixture(t, repository);
  const path = "src/file-42",
    agent = "Kit";
  const read = view({ path, agent });
  assert.equal(read.members[0]?.line, 0);
  const update = { ...change(0, "one\ntwo", -5), selection: { anchor: 4, head: 7 } };
  const edited = view({ path, agent, update });
  const search = view({ agent, browse: { query: "45", offset: 0 } });
  assert.equal(search.path, path);
  assert.equal(search.members[0]?.line, 2);
  assert.deepEqual(search.draft.selections, edited.draft.selections);
  assert.deepEqual(search.catalog?.paths, ["src/file-45"]);
});

for (const open of [false, true])
  test(`reconnect confirms a missed ${open ? "open" : "private"} session ending without sending edits`, async (t) => {
    const { owner, guest, id, scope } = await fixture(t);
    if (open) await owner.browser({ type: "visibility", id, open: true });
    const sync = { ...scope, type: "sync" };
    await guest.browser(sync);
    owner.link(false);
    guest.link(false);
    await assert.rejects(guest.browser(sync), { status: 409 });
    assert.deepEqual(guest.list(), []);
    await owner.browser({ type: "end", id });
    guest.sent.length = 0;
    guest.link(true);
    owner.link(true);
    await assert.rejects(guest.browser({ ...sync, update: change(0, "pending", 4) }), { status: 410 });
    assert.deepEqual(guest.list(), []);
    assert.deepEqual(guest.sent, ["check"]);
  });
