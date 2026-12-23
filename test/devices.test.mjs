import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { serve } from "../src/server.ts";
import { issueLinks } from "../src/profile.ts";

const origin = "https://phone.example:9443";
const remote = { host: new URL(origin).host };
const owner = { id: "solo", name: "Owner", role: "owner" };
const another = { id: "two", name: "Another", role: "owner" };
const member = { id: "three", name: "Member", role: "member" };
const secret = /^[\w-]{43}$/;

// Real HTTP on an ephemeral loopback port. Simulate the TLS terminator's Host;
// no Tailscale, filesystem profile, agent engines or live workspace required.
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "paired-"));
  const previous = process.env.APPLE_PI_PUBLIC_ORIGIN;
  let server;
  let peer;
  const host = {
    store: { people: [owner, another, member] },
    stateDir: dir,
    cwd: dir,
    browsers: {},
    serving() {},
    trajectoryOf: (token) => (token === "agent" ? "A" : undefined),
    onStreamFailure: () => () => {},
    reportMetrics: () => ({}),
    writerMetrics: () => ({}),
    streamMetrics: () => ({}),
    state: () => ({}),
    partials: () => [],
    subscribe: () => () => {},
    network: {
      start(api) {
        peer = api;
      },
    },
  };
  t.after(async () => {
    await server?.close();
    if (previous === undefined) delete process.env.APPLE_PI_PUBLIC_ORIGIN;
    else process.env.APPLE_PI_PUBLIC_ORIGIN = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  async function restart(publicOrigin = origin) {
    await server?.close();
    process.env.APPLE_PI_PUBLIC_ORIGIN = publicOrigin;
    server = await serve(host, 0, () => {});
  }
  await restart();
  function http(path, body, headers) {
    return new Promise((resolve, reject) => {
      const req = request(
        new URL(path, server.url),
        { headers, method: body === undefined ? "GET" : "POST", agent: false },
        resolve,
      );
      req.on("error", reject);
      req.end(typeof body === "string" ? body : JSON.stringify(body));
    });
  }
  async function api(path, body, headers, status = 200) {
    const response = await http(`/api/${path}`, body, headers);
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    const result = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(response.statusCode, status, `${path}: ${result.error ?? "unexpected success"}`);
    if (status === 200) assert.match(response.headers["cache-control"], /no-store/);
    return result;
  }
  function local(token) {
    return (suffix = "", body, status) => api(`devices${suffix}`, body, { authorization: `Bearer ${token}` }, status);
  }
  const native = (action, body, status) => api(`devices/${action}`, body, remote, status);
  async function login(id = "solo") {
    const code = server.launch(dir, id, false).split("#code=")[1];
    return (await api("session", { code })).token;
  }
  const token = await login();
  const manage = local(token);
  async function pair() {
    const { id, uri, expiresAt } = await manage("/invite", {});
    const code = new URL(uri).searchParams.get("code");
    assert.match(code, secret);
    assert.equal(uri, `applepi://pair?origin=${encodeURIComponent(origin)}&code=${code}`);
    const attempt = { code, name: "Pixel" };
    const result = await native("pair", attempt);
    assert.equal(result.id, id);
    assert.equal(result.expiresAt, expiresAt);
    assert.match(result.match, /^\d{6}$/);
    assert.match(result.claim, secret);
    return { ...result, attempt };
  }
  async function register() {
    const { id, claim } = await pair();
    await manage("/approve", { id });
    return native("claim", { claim });
  }
  return { login, manage, local, native, api, http, pair, register, restart, token, server, dir, peer };
}

test("only the issuing local owner can approve a single-use invitation; credential is not stored or listed", async (t) => {
  const { login, manage, local, native, pair, dir, server } = await fixture(t);
  const { id, claim, match, attempt, expiresAt } = await pair();
  await native("pair", attempt, 401);
  const otherTab = local(await login());
  assert.equal((await otherTab()).pending, null);
  await otherTab("/approve", { id }, 404);
  const list = await manage();
  assert.equal(list.port, Number(new URL(server.url).port));
  assert.equal(list.origin, origin);
  assert.deepEqual(list.pending, { id, match, name: "Pixel", expiresAt });
  assert.deepEqual(await native("claim", { claim }), { status: "pending" });
  await manage("/approve", { id });
  const result = await native("claim", { claim });
  assert.equal(result.id, id);
  assert.equal(result.status, "approved");
  assert.match(result.credential, secret);
  await native("claim", { claim }, 401);
  const other = local(await login("two"));
  assert.deepEqual((await other()).devices, []);
  await other("/revoke", { id }, 404);
  const { devices, pending } = await manage();
  assert.equal(pending, null);
  assert.deepEqual(Object.keys(devices[0]).sort(), ["createdAt", "id", "lastUsedAt", "name"]);
  const path = join(dir, "devices.json");
  if (process.getuid) assert.equal(statSync(path).mode & 0o777, 0o600);
  const stored = readFileSync(path, "utf8");
  for (const key of [result.credential, claim, attempt.code]) assert(!stored.includes(key));
});

test(
  "restart preserves credential but not sessions; revocation closes streams and invalidates outstanding grants",
  { timeout: 5000 },
  async (t) => {
    const { register, native, api, http, restart, local, login } = await fixture(t);
    const { id, credential } = await register();
    const launch = () => native("launch", { credential });
    const first = await api("session", await launch(), remote);
    const session = (token, status) =>
      api("session", undefined, { ...remote, authorization: `Bearer ${token}` }, status);
    await restart();
    await session(first.token, 401);
    const grant = await launch();
    assert.match(grant.code, secret);
    await api("session", grant, {}, 401);
    const { token, person } = await api("session", grant, remote);
    assert.equal(person.id, "solo");
    await api("session", grant, remote, 401);
    await local(token)("/invite", {}, 401);
    await api("devices/invite", {}, { ...remote, authorization: `Bearer ${token}` }, 403);
    const stream = await http("/api/events", undefined, { ...remote, authorization: `Bearer ${token}` });
    assert.equal(stream.statusCode, 200);
    stream.resume();
    const closed = once(stream, "aborted");
    const unused = await launch();
    await local(await login())("/revoke", { id });
    await closed;
    await session(token, 401);
    await api("session", unused, remote, 401);
    await native("launch", { credential }, 401);
    await restart();
    await native("launch", { credential }, 401);
  },
);

test("deny peer, forwarded, member, agent and remote management and wrong-origin redemptions", async (t) => {
  const { login, local, token, api, server, dir, peer } = await fixture(t);
  await local(await login("three"))("", undefined, 403);
  await local("agent")("/invite", {}, 403);
  await api("devices", undefined, { authorization: `Bearer ${token}`, "x-forwarded-for": "127.0.0.1" }, 403);
  await api("devices/pair", {}, {}, 403);
  await api("devices/pair", {}, { ...remote, origin: "https://evil.example" }, 403);
  await api("devices/pair", {}, { host: "evil.example", "x-forwarded-host": remote.host }, 403);
  const malformed = await api("devices/pair", "private credential", remote, 400);
  assert(!malformed.error.includes("private"));
  await api("devices/pair", "x".repeat(4200), remote, 413);
  const link = () => issueLinks(server, origin, { cwd: dir, desktop: false }).links[0].remote.split("#code=")[1];
  await api("session", { code: link() }, {}, 401);
  const session = await api("session", { code: link() }, remote);
  await local(session.token)("", undefined, 401);
  await api("devices", undefined, { ...remote, authorization: `Bearer ${session.token}` }, 403);
  await assert.rejects(
    peer({ path: "/api/devices/invite", method: "POST", json: true, body: "{}" }, AbortSignal.timeout(1000)).next(),
    /local only/,
  );
});

test("cancel, timeout, origin change, replacement WebView and self-forget fail closed", async (t) => {
  const { pair, native, manage, api, register, restart } = await fixture(t);
  const old = await pair();
  await manage("/cancel", { id: old.id });
  await native("claim", { claim: old.claim }, 401);
  const pending = await pair();
  const clock = t.mock.method(Date, "now", () => pending.expiresAt);
  await native("claim", { claim: pending.claim }, 401);
  clock.mock.restore();
  const { credential } = await register();
  const launch = async () => api("session", await native("launch", { credential }), remote);
  const first = await launch();
  await launch();
  await api("session", undefined, { ...remote, authorization: `Bearer ${first.token}` }, 401);
  await restart("https://new.example");
  await api("devices/launch", { credential }, { host: "new.example" }, 401);
  await restart();
  await native("forget", { credential });
  await native("launch", { credential }, 401);
});

test("malformed registry cannot grant access or be silently overwritten", async (t) => {
  const { dir, native, manage } = await fixture(t);
  const file = join(dir, "devices.json");
  writeFileSync(file, "not json", { mode: 0o600 });
  await manage("", undefined, 503);
  await native("launch", { credential: "a".repeat(43) }, 503);
  assert.equal(readFileSync(file, "utf8"), "not json");
});
