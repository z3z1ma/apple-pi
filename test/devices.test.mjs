import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openStore } from "../src/store.ts";
import { deviceAlerts } from "../src/device-alerts.ts";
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
async function fixture(t, store = {}) {
  const dir = mkdtempSync(join(tmpdir(), "paired-"));
  const previous = process.env.APPLE_PI_PUBLIC_ORIGIN;
  let server;
  let peer;
  const changes = new EventEmitter();
  const host = {
    onChanges(fn) {
      changes.on("change", fn);
      return () => changes.off("change", fn);
    },
    store: { ...store, people: [owner, another, member] },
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
  return { login, manage, local, native, api, http, pair, register, restart, token, server, dir, peer, changes };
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

async function alerts(http, credential) {
  const response = await http("/api/devices/alerts", { credential }, remote);
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["content-type"], "application/x-ndjson");
  assert.match(response.headers["cache-control"], /no-store/);
  const lines = [];
  const ready = new EventEmitter();
  let buffer = "";
  response.setEncoding("utf8");
  response.on("data", (chunk) => {
    const next = (buffer + chunk).split("\n");
    buffer = next.pop();
    lines.push(...next);
    ready.emit("line");
  });
  async function read(count) {
    while (!lines.length) await once(ready, "line");
    const record = JSON.parse(lines.shift());
    assert.deepEqual(Object.keys(record).sort(), ["count", "revision"]);
    assert.equal(record.count, count);
    assert.match(record.revision, secret);
    return record.revision;
  }
  return { read, response };
}

test(
  "background snapshots use only owner Needs You; live updates, restart and revoke are independent of WebView",
  { timeout: 8000 },
  async (t) => {
    const store = openStore(":memory:");
    t.after(() => store.close());
    const { register, http, native, api, changes, dir, restart, local, login } = await fixture(t, store);
    const { id, credential } = await register();
    await api("devices/alerts", { credential }, {}, 403);
    await native("alerts", { credential: "a".repeat(43) }, 401);
    assert.equal(changes.listenerCount("change"), 0);
    const grant = await native("launch", { credential });
    const path = join(dir, "devices.json");
    const before = statSync(path).ino;
    const stream = await alerts(http, credential);
    const empty = await stream.read(0);
    assert.equal(statSync(path).ino, before);
    assert.equal(changes.listenerCount("change"), 1);
    const session = await api("session", grant, remote);
    const spec = { title: "confidential", fields: [{ id: "text", label: "answer", kind: "text" }] };
    const other = store.elicitations.create(null, null, spec, undefined, another);
    const shared = store.elicitations.create(null, null, spec);
    changes.emit("change");
    const first = await stream.read(1);
    assert.notEqual(first, empty);
    store.elicitations.cancel(shared.id);
    store.rooms.invite(other.id, 1, { kind: "person", ...another }, { kind: "person", ...owner }, "private");
    changes.emit("change");
    const invited = await stream.read(1);
    assert.notEqual(first, invited);
    store.elicitations.cancel(other.id);
    changes.emit("change");
    assert.equal(await stream.read(0), empty);
    store.consultations.create(
      { phase: "awaiting_decision", elicitationId: null, createdAt: "2026-01-01", title: "private" },
      null,
      [],
    );
    for (const name of ["one", "two"]) {
      store.addExtensionFile({
        kind: "service",
        name,
        path: `/private/${name}`,
        revision: "123",
        owner_id: null,
        task_id: null,
      });
      store.updateExtensionFile(store.extensionFiles().at(-1).id, { state: "waiting" });
    }
    changes.emit("change");
    const waiting = await stream.read(2);
    const replaced = once(stream.response, "aborted");
    const second = await alerts(http, credential);
    assert.equal(await second.read(2), waiting);
    await replaced;
    await api("session", undefined, { ...remote, authorization: `Bearer ${session.token}` });
    await restart();
    const last = await alerts(http, credential);
    assert.equal(await last.read(2), waiting);
    const closed = once(last.response, "aborted");
    await local(await login())("/revoke", { id });
    await closed;
    assert.equal(changes.listenerCount("change"), 0);
    await native("alerts", { credential }, 401);
  },
);

test(
  "slow alert clients keep only the latest line; unchanged epochs skip record decoding",
  { timeout: 5000 },
  async (t) => {
    const response = new EventEmitter();
    const output = [];
    response.writeHead = () => {};
    response.write = (line) => {
      output.push(JSON.parse(line));
      return false;
    };
    response.destroy = () => {
      response.destroyed = true;
    };
    let refresh;
    let reads = 0;
    let revision = 0;
    const alerts = deviceAlerts({
      onChanges(fn) {
        refresh = fn;
        return () => {
          refresh = null;
        };
      },
      store: {
        alertEpoch: () => ({ revision, services: "[]" }),
        elicitations: {
          pending: () => {
            reads++;
            return Array.from({ length: revision }, (_, id) => ({ id }));
          },
        },
        consultations: { active: () => [] },
      },
    });
    let heartbeat;
    const interval = t.mock.method(globalThis, "setInterval", (fn, delay) => {
      assert.equal(delay, 25000);
      heartbeat = fn;
      return { unref: () => undefined };
    });
    alerts.open({ id: "one", hash: "verification", personId: "solo" }, response);
    interval.mock.restore();
    heartbeat();
    response.emit("drain");
    assert.deepEqual(output[1], output[0]);
    for (revision of [0, 1, 2]) {
      refresh();
      await new Promise((resolve) => setTimeout(resolve, 310));
    }
    assert.equal(reads, 3);
    assert.equal(output.length, 2);
    response.emit("drain");
    assert.equal(output[2].count, 2);
    response.emit("close");
    assert.equal(refresh, null);
  },
);
