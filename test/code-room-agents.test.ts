import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { codeRoomAgents } from "../src/code-room-agents.ts";
import { roomSync, type RoomSync } from "../src/core/code-room.ts";
import { codeLimit } from "../src/core/shared-edit.ts";
import { validate } from "../src/operations.ts";
import { SharedEdit } from "../src/shared-edit.ts";
import { openStore, type Trajectory } from "../src/store.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const host = { id: "desk", owner: "sam", host: "book", user: "dev" };
const id = randomUUID(),
  tab = randomUUID(),
  access = randomUUID();
const path = "lib/main.ts";
function fixture(t: TestContext, initial = "aaa 👋 test") {
  const cwd = tempDir("code-room-agent-");
  const store = openStore(":memory:");
  t.after(() => store.close());
  function agent(name: string) {
    store.addTrajectory(
      { id: randomUUID(), name, started_by: null, cwd },
      { base_seq: -1, origin: "start", note: null, messages: [] },
    );
    return store.requireTrajectory(name);
  }
  const mira = agent("Mira");
  const kit = agent("Kit");
  const draft = new SharedEdit(initial, codeLimit);
  const calls: RoomSync[] = [];
  const key = randomUUID();
  const rooms = codeRoomAgents(store, async (peer, body) => {
    assert.deepEqual(peer, host);
    calls.push(roomSync.parse(body));
    if (body.update) draft.apply(key, body.update);
    const member = { key, peer: "here", name: body.agent!, line: 1, color: "#123456", path, agent: true };
    return {
      key,
      path,
      members: [member],
      files: [{ path, revision: draft.revision, saved: false }],
      ...(body.browse && { catalog: { paths: [path], total: 12 } }),
      draft: draft.snapshot(),
    };
  });
  const op = rooms.operation;
  async function run(params: object, trajectory: Trajectory | null = mira) {
    return op.run({ trajectory, cwd, position: () => ({ seq: 0, entryId: null, callId: null }) }, validate(op, params));
  }
  async function grant() {
    rooms.grant(host, id, tab, mira.id, access);
    return JSON.parse((await run({})).text).rooms[0].grant as string;
  }
  return { rooms, mira, kit, run, calls, grant, draft };
}

test("code_room is a network peer HTTP control for trajectory scripts, not a model tool", async () => {
  const cwd = tempDir("code-room-work-");
  const command = `curl -fsS -H "Authorization: Bearer $APPLE_PI_TOKEN" -d '{}' "$APPLE_PI_URL/api/ops/code_room" > rooms.json`;
  const { faux } = scriptedProvider({ Mira: [call("bash", { command }), say("Ready.")] });
  const peer = await startHost(tempDir("code-room-state-"), cwd, faux, {
    ...host,
    kind: "peer",
    token: "x".repeat(48),
    url: "ws://127.0.0.1:1",
  });
  const server = await serve(peer, 0, () => {});
  assert.ok(!peer.operations.some((op) => op.name === "code_room"));
  const headers = { authorization: `Bearer ${await humanToken(server)}`, accept: "application/json" };
  const discovery = await fetch(`${server.url}api/ops?q=code_room`, { headers });
  assert.equal((await discovery.json()).operations[0].callerScope, "Trajectory HTTP only");
  const post = (route: string) => fetch(`${server.url}api/${route}/code_room`, { headers, method: "POST", body: "{}" });
  assert.equal((await post("tools")).status, 404);
  assert.match((await (await post("ops")).json()).error, /trajectory/);
  await send(peer, "Mira", "List grants.");
  await settled(peer);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, "rooms.json"), "utf8")), { rooms: [] });
});

test("code_room browses only on request and returns catalog pages to scripts", async (t) => {
  const { run, calls, grant: add } = fixture(t);
  const grant = await add();
  for (const params of [{ query: "" }, { offset: 0 }]) await assert.rejects(run(params), /Specify a grant/);
  for (const offset of [-1, Number.MAX_SAFE_INTEGER + 1]) await assert.rejects(run({ grant, offset }));
  assert.equal(calls.length, 0);
  assert.equal((await run({ grant })).catalog, undefined);
  const page = await run({ grant, query: "lib", offset: 11 });
  assert.deepEqual(calls.at(-1)?.browse, { query: "lib", offset: 11 });
  assert.deepEqual(page.catalog, { paths: [path], total: 12 });
  assert.deepEqual(JSON.parse(page.text).catalog, page.catalog);
  await run({ grant, query: "" });
  assert.deepEqual(calls.at(-1)?.browse, { query: "", offset: 0 });
  await run({ grant, offset: 3 });
  assert.deepEqual(calls.at(-1)?.browse, { query: "", offset: 3 });
});

test("code_room scopes grants to caller UUID, room, host and browser; only the display name crosses the wire", async (t) => {
  const { rooms, mira, kit, run, calls, grant: add } = fixture(t);
  assert.throws(() => rooms.grant(host, id, tab, mira.name), /local agent/);
  const grant = await add();
  assert.deepEqual(rooms.list(host, id, tab), [{ id: mira.id, name: mira.name }]);
  assert.deepEqual((await run({}, kit)).rooms, []);
  await assert.rejects(run({ grant }, kit), /No active/);
  await assert.rejects(run({ grant }, null), /trajectory/);
  rooms.revoke(host, id, randomUUID());
  rooms.revoke(host, randomUUID(), tab);
  rooms.revoke({ ...host, id: "other" }, id, tab);
  rooms.revoke(host, id, tab, kit.id);
  const read = await run({ grant });
  assert.equal(calls.length, 1);
  const client = calls[0]!.tab;
  assert.ok(![grant, tab, mira.id].includes(client));
  assert.deepEqual(calls[0], { type: "sync", id, tab: client, agent: "Mira", access });
  assert.equal(read.content, "aaa 👋 test");
  assert.match(read.text, /Mira/);
  for (const secret of [client, access, tab, id]) assert.ok(!read.text.includes(secret));
  rooms.revoke(host, id, tab, mira.id);
  await assert.rejects(run({ grant }), /No active/);
  assert.deepEqual(rooms.list(host, id, tab), []);
});

test("code_room changes one literal span at an explicit path and revision, including empty drafts", async (t) => {
  const { calls, run, grant: add, draft } = fixture(t);
  const grant = await add();
  const edit = (find: string, replace: string, revision = 0) => run({ grant, path, edit: { revision, find, replace } });
  for (const find of ["aa", "absent", ""]) await assert.rejects(edit(find, "new"), /exactly once/);
  await assert.rejects(run({ grant, edit: { find: "test", replace: "try", revision: 0 } }), /path/);
  await assert.rejects(edit("test", "x".repeat(codeLimit)), /limit/);
  await assert.rejects(
    run({ grant, path: "other", edit: { find: "test", replace: "try", revision: 0 } }),
    /another file/,
  );
  assert.ok(calls.every((c) => !c.update));
  const result = await edit("👋", "$&");
  assert.equal(result.revision, 1);
  assert.equal(draft.text, "aaa $& test");
  assert.deepEqual(calls.at(-1)?.update?.selection, { anchor: 4, head: 6 });
  assert.ok(calls.every((c) => c.tab === calls[0]!.tab && c.access === access));
  await assert.rejects(edit("test", "try"), /revision changed/);
  await edit(draft.text, "", 1);
  await edit("", "ok", 2);
  assert.equal(draft.text, "ok");
});

test("revocation during a read blocks the pending edit; grants expire and close clears them", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { rooms, run, grant: add, calls } = fixture(t);
  const grant = await add();
  const pending = run({ grant, path, edit: { revision: 0, find: "test", replace: "new" } });
  rooms.revoke(host, id, tab);
  await assert.rejects(pending, /No active/);
  assert.equal(calls.length, 1);
  const renewed = await add();
  t.mock.timers.tick(3_600_000);
  await assert.rejects(run({ grant: renewed }), /No active/);
  assert.deepEqual(rooms.list(host, id, tab), []);
  await add();
  rooms.close();
  assert.deepEqual((await run({})).rooms, []);
});

test("a code draft may exceed the chat editor limit and reach the code limit", async (t) => {
  const { run, grant: add, draft } = fixture(t, "x".repeat(codeLimit - 2) + "z");
  const grant = await add();
  await run({ grant, path, edit: { revision: 0, find: "z", replace: "hi" } });
  assert.equal(draft.text.length, codeLimit);
  assert.ok(draft.text.endsWith("hi"));
});
