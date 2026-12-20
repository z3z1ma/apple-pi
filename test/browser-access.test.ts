import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai";
import type { BrowserSession } from "../src/browser-contract.ts";
import { readPeople } from "../src/people.ts";
import { call, say, scriptedProvider, serve, settled, startHost, tempDir } from "./harness.ts";

const member = { id: "sam", name: "Sam" };
const owner = { id: "alex", name: "Sam", role: "owner" };
type Server = Awaited<ReturnType<typeof serve>>;

function usersFile(...users: unknown[]) {
  const path = join(tempDir("people-"), "users.json");
  writeFileSync(path, JSON.stringify({ users }));
  return path;
}

test("the roster is opt-in, rejects malformed configuration and reserves solo history", () => {
  const path = usersFile(member, owner);
  assert.deepEqual(readPeople(path), [{ ...member, role: "member" }, owner]);
  for (const bad of [
    [],
    [member, member],
    [{ ...member, id: "solo" }],
    [{ ...member, id: "bad:id" }],
    [{ ...member, name: " " }],
    [{ ...member, role: "admin" }],
    [{ ...member, token: "do-not-store" }],
  ]) {
    assert.throws(() => readPeople(usersFile(...bad)), /APPLE_PI_USERS_FILE/);
  }
  writeFileSync(path, "{");
  for (const invalid of [path, "", path + ".missing"]) assert.throws(() => readPeople(invalid), /APPLE_PI_USERS_FILE/);
});

function useRoster(path?: string) {
  const old = process.env.APPLE_PI_USERS_FILE;
  if (path === undefined) delete process.env.APPLE_PI_USERS_FILE;
  else process.env.APPLE_PI_USERS_FILE = path;
  return () => {
    if (old === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = old;
  };
}

async function start(path?: string, stateDir = tempDir("named-host-")) {
  const work = tempDir("named-work-");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "printenv APPLE_PI_TOKEN > token" }), say("done"), say("awake")],
  });
  const restore = useRoster(path);
  try {
    const host = await startHost(stateDir, work, faux);
    const server = await serve(host, 0, () => assert.fail("Not authorized to stop this host."));
    return { host, server, work };
  } finally {
    restore();
  }
}

function api(server: Server, token: string, path: string, body?: unknown) {
  return fetch(`${server.url}api/${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  });
}

function launchCode(link: string) {
  return new URLSearchParams(new URL(link).hash.slice(1)).get("code")!;
}

async function login(server: Server, personId: string, cwd?: string, desktop = false) {
  const code = launchCode(server.launch(cwd, personId, desktop));
  const body = { code, person: owner, personId: owner.id, role: "owner", cwd: "/not-the-seed" };
  const response = await api(server, "none", "session", body);
  assert.equal(response.status, 200);
  const data = (await response.json()) as BrowserSession & { token: string };
  assert.equal(data.person.id, personId);
  assert.equal((await api(server, "none", "session", body)).status, 401);
  return data;
}

test("solo labels the OS account; desktop preferences belong to the launched session, not every tab", async () => {
  const { server } = await start();
  const web = await login(server, "solo");
  assert.equal(await (await api(server, web.token, "network")).json(), null);
  assert.deepEqual(web.person, { id: "solo", name: userInfo().username, role: "owner" });
  assert.ok(!("preferences" in web));
  assert.equal((await api(server, web.token, "desktop-preferences", {})).status, 404);
  const desktop = await login(server, "solo", undefined, true);
  assert.ok("preferences" in desktop);
  assert.equal(await (await api(server, desktop.token, "network")).json(), null);
  assert.equal((await api(server, desktop.token, "desktop-preferences", { "apple-pi-theme": "dark" })).status, 200);
});

test("person-bound sessions resist replay, identity substitution and stale credentials; restart closes streams", async () => {
  const path = usersFile(owner, member);
  const { host, server, work } = await start(path);
  const other = tempDir("launch-seed-");
  const [a, b, c] = await Promise.all([
    login(server, member.id),
    login(server, member.id, other),
    login(server, owner.id),
  ]);
  assert.deepEqual(a.person, b.person);
  assert.equal(a.person.role, "member");
  assert.equal(c.person.role, "owner");
  assert.equal(a.cwd, work);
  assert.equal(b.cwd, other);
  assert.notEqual(a.token, b.token);
  assert.notEqual(a.sessionId, b.sessionId);
  assert.throws(() => server.launch(), /Unknown person/);
  assert.throws(() => server.launch(work, "missing"), /Unknown person/);
  assert.throws(() => server.launch(work, member.id, true), /solo/);
  assert.equal((await api(server, a.sessionId, "state")).status, 401);
  const { token, ...publicSession } = b;
  assert.deepEqual(await (await api(server, token, "session")).json(), publicSession);
  const code = launchCode(server.launch(work, member.id));
  const stream = await api(server, token, "events");
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  assert.ok(!(await reader.read()).done);
  await server.close();
  // Depending on socket timing, fetch reports either EOF or an aborted transfer.
  await reader.closed.catch(() => {});
  await host.stop();
  writeFileSync(path, JSON.stringify({ users: [owner] }));
  const restarted = await start(path, host.stateDir);
  assert.throws(() => restarted.server.launch(work, member.id), /Unknown person/);
  assert.equal((await api(restarted.server, token, "state")).status, 401);
  assert.equal((await api(restarted.server, "none", "session", { code })).status, 401);
});

const deniedReads = [
  "diagnostics/performance",
  "browsers/abc/stream",
  "local-browser/desktop",
  "local-browser/abc/commands",
  "terminals/private",
  "terminals/private/stream?view=v",
  "file",
  "path",
  "watch",
  "directories",
  "codebase/file",
  "codebase/grep",
  "workspace/history",
  "workspace/changes",
  "prompts",
  "view",
  "choices/open",
  "tasks/1/files",
  "tasks/1/instruments",
  "inferences/1/stack",
  "ops",
  "tools",
];
const deniedWrites = [
  "browsers",
  "browsers/abc/take",
  "browser-agent",
  "local-browser/grant",
  "local-browser/abc/update",
  "local-browser/abc/reply",
  "local-browser/abc/revoke",
  "terminals",
  "terminals/private/take",
  "terminals/private/input",
  "desktop-preferences",
  "stop",
  "host/stop",
  "services",
  "commands/1/cancel",
  "rewind",
  "trajectories/Mira/model",
  "bash/budget",
  "workspace/git/mutate",
  "workspace/changes/patch",
  "codebase/file",
  "views/read",
  "views/data",
  "choices",
  "needs/dismiss",
  "tools/send?proposed_by=message:1",
  ...["spawn", "%73pawn", "fork", "link", "task_control", "introspect"].map((name) => `tools/${name}`),
  ...["stop", "retire", "budget", "agent_installed_script"].map((name) => `ops/${name}`),
];

test("a member can watch and write, not operate the host, launch arbitrary work or release a hold", async () => {
  const { server, work, host } = await start(usersFile(owner, member));
  const { token } = await login(server, member.id);
  const admin = (await login(server, owner.id)).token;
  const command = { message: "Hello", to: ["Mira"] };
  assert.equal((await api(server, admin, "tools/send", command)).status, 200);
  await settled(host);
  const agent = readFileSync(join(work, "token"), "utf8").trim();
  assert.equal((await api(server, agent, "session")).status, 403);
  assert.equal((await api(server, agent, "diagnostics/performance")).status, 403);
  const performance = await api(server, admin, "diagnostics/performance");
  assert.equal(performance.status, 200);
  assert.equal(performance.headers.get("cache-control"), "private, no-store");
  const reading = await performance.json();
  assert.ok(reading.streams.started > 0);
  assert.equal(typeof reading.reports.queued, "number");
  assert.ok(Object.keys(reading.writer).length > 0);
  for (const secret of [admin, agent, token, work, "Mira"]) assert.ok(!JSON.stringify(reading).includes(secret));
  assert.equal((await api(server, agent, "browsers/abc/stream")).status, 403);
  assert.equal((await api(server, agent, "browsers", {})).status, 403);
  for (const bearer of [admin, token, agent]) assert.equal((await api(server, bearer, "network")).status, 403);
  assert.equal((await api(server, agent, "host/stop", {})).status, 403);
  assert.equal((await api(server, admin, "ops/stop", { names: ["Mira"] })).status, 200);
  for (const path of deniedReads) assert.equal((await api(server, token, path)).status, 403, path);
  for (const path of deniedWrites)
    assert.equal((await api(server, token, path, { kind: "choice", ...command })).status, 403, path);
  assert.equal((await api(server, token, "trajectories/Mira/entries")).status, 200);
  assert.equal((await api(server, token, "tools/send", { ...command, message: "I am Alex" })).status, 200);
  const snapshot = await (await api(server, token, "state")).json();
  assert.equal(snapshot.trajectories.find((t: { name: string }) => t.name === "Mira").held, true);
  assert.equal(snapshot.terminals.length, 0);
  assert.equal((await api(server, admin, "tools/send", command)).status, 200);
  await settled(host);
  assert.equal(host.state().trajectories.find((t) => t.name === "Mira")!.held, false);
});

test("simultaneous exchange spends a launch code once and unused codes expire", async (t) => {
  const { server } = await start(usersFile(member));
  const exchange = (code: string) => api(server, "none", "session", { code });
  const issue = () => launchCode(server.launch(undefined, member.id));
  const code = issue();
  const responses = await Promise.all([exchange(code), exchange(code)]);
  assert.deepEqual(
    responses.map((r) => r.status).sort((a, b) => a - b),
    [200, 401],
  );
  const expired = issue();
  const future = Date.now() + 15 * 60_000;
  t.mock.method(Date, "now", () => future);
  assert.equal((await exchange(expired)).status, 401);
});

test("even knowing an owner's live terminal and view IDs grants a member no control or stream access", async () => {
  const { server, work } = await start(usersFile(owner, member));
  const admin = (await login(server, owner.id)).token;
  const viewer = (await login(server, member.id)).token;
  const view = "known";
  const opened = await api(server, admin, `terminals?root=${encodeURIComponent(work)}`, { view });
  assert.equal(opened.status, 200);
  const { id } = await opened.json();
  const terminal = `terminals/${id}`;
  assert.equal((await api(server, viewer, terminal)).status, 403);
  assert.equal((await api(server, viewer, `${terminal}/stream?view=${view}`)).status, 403);
  for (const action of ["take", "input", "release", "hangup"]) {
    assert.equal((await api(server, viewer, `${terminal}/${action}`, { view, data: "x" })).status, 403);
  }
  assert.equal((await api(server, admin, terminal)).status, 200);
  assert.equal((await api(server, admin, `${terminal}/hangup`, { view })).status, 200);
});

test("members page assistant replies by exclusive sequence, matching the roster without tool or thinking blocks", async () => {
  const { host, server, work } = await start(usersFile(owner, member));
  const { token } = await login(server, member.id);
  host.store.addTrajectory(
    { id: "a", name: "Ada", started_by: null, cwd: work },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  const path = "trajectories/Ada/replies";
  const page = async (suffix = "") => {
    const response = await api(server, token, path + suffix);
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.deepEqual(await page(), { items: [], hasMore: false });
  for (let seq = 0; seq < 23; seq++) {
    const blocks = seq < 21 ? [fauxText(String(seq)), fauxThinking("hidden"), fauxText(" \n"), fauxText("end")] : [];
    host.store.addEntry("a", seq, {
      type: "message",
      id: `entry-${seq}`,
      parentId: null,
      timestamp: new Date(seq).toISOString(),
      message: fauxAssistantMessage([...blocks, fauxToolCall("yield", {})]),
    });
  }
  const first = await page();
  const row = host.store.trajectorySummaries().find((r) => r.id === "a")!;
  const unattributed = { wakes: [], wakeCount: 0, originWakes: [], originWakeCount: 0 };
  assert.deepEqual(first.items[0], {
    ...unattributed,
    entry: row.last_text_id,
    at: row.last_text_at,
    body: row.last_text,
    seq: 20,
  });
  assert.equal(first.items.length, 20);
  assert.equal(first.hasMore, true);
  assert.deepEqual(await page(`?before=${first.items.at(-1).seq}`), {
    items: [{ ...unattributed, entry: "entry-0", at: new Date(0).toISOString(), body: "0\n\nend", seq: 0 }],
    hasMore: false,
  });
  assert.deepEqual(await page("?before=0"), { items: [], hasMore: false });
  assert.equal((await api(server, token, path + "?before=-1")).status, 400);
});
