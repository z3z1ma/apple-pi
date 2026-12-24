import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { request as secureRequest, Server as SecureServer } from "node:https";
import { createServer } from "node:net";
import { execFileSync, spawnSync } from "node:child_process";
import os, { tmpdir } from "node:os";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { openStore } from "../src/store.ts";
import { deviceAlerts } from "../src/device-alerts.ts";
import { serve } from "../src/server.ts";
import { checkServerIdentity } from "node:tls";
import { createHash, createHmac, X509Certificate } from "node:crypto";
import { spawn } from "node-pty";
import decodeQR from "qr/decode.js";
import { issueLinks, openProfile } from "../src/profile.ts";

const origin = "https://phone.example:9443";
const remote = { host: new URL(origin).host };
const owner = { id: "solo", name: "Owner", role: "owner" };
const another = { id: "two", name: "Another", role: "owner" };
const member = { id: "three", name: "Member", role: "member" };
const secret = /^[\w-]{43}$/;

// Real HTTP on an ephemeral loopback port. Simulate the TLS terminator's Host;
// no Tailscale, filesystem profile, agent engines or live workspace required.
async function fixture(t, store = {}, tls = {}, managedBind, editable = false) {
  const dir = mkdtempSync(join(tmpdir(), "paired-"));
  const previous = {};
  for (const key of ["APPLE_PI_PUBLIC_ORIGIN", "APPLE_PI_TLS_BIND", "APPLE_PI_TLS_KEY", "APPLE_PI_TLS_CERT"]) {
    previous[key] = process.env[key];
    if (tls[key]) process.env[key] = tls[key];
    else delete process.env[key];
  }
  let server;
  let secure;
  if (managedBind) {
    // Exercise the real TLS listener without exposing the test to a network or
    // requiring this machine to have any particular private address assigned.
    const listen = SecureServer.prototype.listen;
    t.mock.method(SecureServer.prototype, "listen", function (port, address, ready) {
      assert.equal(`${address}:${port}`, managedBind);
      secure = this;
      return listen.call(this, 0, "127.0.0.1", ready);
    });
  }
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
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  async function restart(publicOrigin = origin) {
    await server?.close();
    if (!managedBind && !editable) process.env.APPLE_PI_PUBLIC_ORIGIN = publicOrigin;
    server = await serve(host, 0, () => {}, editable ? undefined : managedBind);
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
  return {
    login,
    manage,
    local,
    native,
    api,
    http,
    pair,
    register,
    restart,
    token,
    server,
    dir,
    peer,
    changes,
    securePort: () => secure.address().port,
  };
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
  const access = { bind: "10.20.30.40:4740" };
  await local("agent")("/access", access, 403);
  await local(await login("three"))("/access", access, 403);
  await local(token)("/access", access, 409); // fixed public origin
  await api("devices/access", access, { authorization: `Bearer ${token}`, ...remote }, 403);
  await api("devices/access", access, { authorization: `Bearer ${token}`, forwarded: "for=localhost" }, 403);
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

function tlsClient(host, options) {
  return async function tls(path, body, headers = {}, expected = 200) {
    const response = await new Promise((resolve, reject) => {
      const req = secureRequest(
        {
          hostname: "127.0.0.1",
          ...options(),
          path: `/api/${path}`,
          agent: false,
          method: body ? "POST" : "GET",
          headers: { host, ...headers },
        },
        resolve,
      );
      req.on("error", reject);
      req.end(JSON.stringify(body));
    });
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    const result = JSON.parse(Buffer.concat(chunks));
    assert.equal(response.statusCode, expected, `${path}: ${result.error ?? "unexpected success"}`);
    return result;
  };
}

test("direct HTTPS pairs and reconnects with a trusted private certificate; spoofing loopback never grants management", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "device-tls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cert = join(dir, "cert.pem");
  const key = join(dir, "key.pem");
  writeFileSync(
    join(dir, "cert.cnf"),
    "[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=DNS:phone.example\n",
  );
  execFileSync(
    "openssl",
    [
      "req",
      "-new",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=phone.example",
      "-config",
      join(dir, "cert.cnf"),
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "pipe" },
  );
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const { manage, token, server, restart } = await fixture(
    t,
    {},
    {
      APPLE_PI_TLS_BIND: `127.0.0.1:${port}`,
      APPLE_PI_TLS_CERT: cert,
      APPLE_PI_TLS_KEY: key,
    },
  );
  const ca = readFileSync(cert);
  const tls = tlsClient(remote.host, () => ({ port, servername: "phone.example", ca }));
  const authorization = `Bearer ${token}`;
  const local = new URL(server.url).host;
  await tls("devices", undefined, { authorization }, 403);
  await tls("devices", undefined, { authorization, host: local }, 403);
  await tls("session", undefined, { authorization, host: local }, 403);
  await tls("session", undefined, { authorization }, 401);
  const { id, uri } = await manage("/invite", {});
  const code = new URL(uri).searchParams.get("code");
  const { claim } = await tls("devices/pair", { code, name: "Private phone" });
  await manage("/approve", { id });
  const { credential } = await tls("devices/claim", { claim });
  const launch = async () => tls("session", await tls("devices/launch", { credential }), { origin });
  assert.equal((await launch()).person.id, "solo");
  await restart();
  assert.equal((await launch()).person.id, "solo");
});

// Reconstruct the terminal's white half-blocks as pixels and scan them, not just
// the text URI. This catches polarity, line-break and wrong-payload regressions.
function scanTerminal(output) {
  const rows = [...output.matchAll(/\x1b\[97;40m([█▀▄ ]+)\x1b\[0m/g)].map((match) => match[1]);
  const width = rows[0].length * 4;
  const height = rows.length * 8;
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const white = y % 8 < 4 ? "█▀" : "█▄";
    for (let x = 0; x < width; x++) {
      const pixel = (y * width + x) * 3;
      if (white.includes(rows[y >> 3][x >> 2])) data.fill(255, pixel, pixel + 3);
    }
  }
  return decodeQR({ width, height, data });
}

function terminal(t, dir, ...args) {
  const proc = spawn(process.execPath, ["src/pair-cli.ts", "pair", ...args], {
    env: { APPLE_PI_STATE_DIR: dir, HOME: dir },
    cols: 160,
    rows: 60,
  });
  const events = new EventEmitter();
  let text = "";
  proc.onData((data) => {
    text += data;
    events.emit("data");
  });
  const exit = new Promise((resolve) => proc.onExit(({ exitCode }) => resolve(exitCode)));
  t.after(() => proc.kill());
  async function waitFor(pattern) {
    while (!pattern.test(text)) await once(events, "data");
    return text;
  }
  return { waitFor, exit, write: (answer) => proc.write(answer + "\r") };
}

const manualSecret = (manual) => createHash("sha256").update(`apple-pi/pair/v1:${manual}`).digest("base64url");
test(
  "private headless terminal: QR, URI and device code share a one-use invitation; compare before approval",
  { skip: process.platform === "win32", timeout: 15000 },
  async (t) => {
    const { dir, server, native, manage, api } = await fixture(t);
    const listen = await openProfile(dir);
    const stop = await listen(() => assert.fail("must not issue a browser launch"), server.pair);
    t.after(stop);
    const redirected = spawnSync(process.execPath, ["src/pair-cli.ts", "pair"], { env: { APPLE_PI_STATE_DIR: dir } });
    assert.equal(redirected.status, 1);
    assert.equal(redirected.stdout.length, 0);
    const member = terminal(t, dir, "three");
    assert.equal(await member.exit, 1);
    assert.doesNotMatch(await member.waitFor(/valid owner ID/), /applepi:\/\/pair/);
    assert.equal(manualSecret("0123456789ABCDEFGHJK"), "OzEWBGNtJqOi0WacnB8KGkFphqsHhICetZbgQrFn6Oo");
    for (const approve of [false, true]) {
      const cli = terminal(t, dir);
      const output = await cli.waitFor(/Device code: [A-Z0-9-]{24}/);
      const manual = output.match(/Device code: ((?:[0-9A-HJKMNP-TV-Z]{4}-){4}[0-9A-HJKMNP-TV-Z]{4})/)[1];
      assert(output.includes(`Host: ${origin}`));
      const code = manualSecret(manual.replaceAll("-", ""));
      const uri = output.match(/applepi:\/\/pair\?\S+/)[0];
      assert.equal(uri, `applepi://pair?origin=${encodeURIComponent(origin)}&code=${code}`);
      assert.equal(scanTerminal(output), uri);
      const { id, claim, match } = await native("pair", { code, name: "Android" });
      await native("pair", { code, name: "Android" }, 401);
      await manage("/approve", { id }, 404);
      assert.equal((await native("claim", { claim })).status, "pending");
      assert((await cli.waitFor(/approve owner access:/)).includes(`Compare with your phone: ${match}`));
      cli.write(approve ? match : "no");
      assert.equal(await cli.exit, approve ? 0 : 1);
      if (!approve) await native("claim", { claim }, 401);
      else {
        const { credential } = await native("claim", { claim });
        const session = await api("session", await native("launch", { credential }), remote);
        assert.equal(session.person.id, "solo");
      }
    }
  },
);

test("managed TLS binds pairing to the leaf, isolates mobile loopback sessions, and reconnects after restart", async (t) => {
  const ip = "100.64.0.7";
  const bind = `${ip}:8443`;
  const address = `https://${bind}`;
  const { manage, local, login, token, api, server, restart, dir, securePort } = await fixture(t, {}, {}, bind);
  const leaf = new X509Certificate(readFileSync(join(dir, `private-tls-${ip}.pem`)));
  const pin = createHash("sha256").update(leaf.raw).digest("base64url");
  const tls = tlsClient(bind, () => ({
    port: securePort(),
    ca: leaf.toString(),
    checkServerIdentity: (_, peer) => checkServerIdentity(ip, peer),
  }));
  assert.equal((await manage()).origin, address);
  let comparison;
  const terminal = await server.pair("solo", (value) => {
    comparison = value;
  });
  assert.match(terminal.manual, /^[0-9A-HJKMNP-TV-Z]{24}$/);
  const manualKey = createHash("sha256").update(`apple-pi/pair/v2:${terminal.manual}`).digest("base64url");
  assert.equal(terminal.invite.uri, `applepi://pair?origin=${encodeURIComponent(address)}&key=${manualKey}`);
  const manualCode = createHmac("sha256", manualKey)
    .update(`apple-pi/request/v2:${address}:${pin}`)
    .digest("base64url");
  const manualPair = await tls("devices/pair", { code: manualCode, name: "Terminal phone" });
  assert.equal(manualPair.match, comparison);
  terminal.decide(false);
  await tls("devices/claim", { claim: manualPair.claim }, {}, 401);

  const { id, uri } = await manage("/invite", {});
  const key = new URL(uri).searchParams.get("key");
  assert.match(key, secret);
  assert.equal(uri, `applepi://pair?origin=${encodeURIComponent(address)}&key=${key}`);
  const mac = (text) => createHmac("sha256", key).update(text).digest("base64url");
  const code = mac(`apple-pi/request/v2:${address}:${pin}`);
  const name = "Private phone";
  await api("devices/pair", { code, name }, { host: bind }, 403);
  await tls("devices/pair", { code: key, name }, {}, 401);
  await tls("devices/pair", { code: mac(`apple-pi/request/v2:${address}:${"a".repeat(43)}`), name }, {}, 401);
  const response = await tls("devices/pair", { code, name });
  assert.equal(response.id, id);
  const { claim, match, proof } = response;
  assert.equal(proof, mac(`apple-pi/response/v2:${address}:${pin}:${id}:${claim}:${match}`));
  await tls("devices/pair", { code, name }, {}, 401);
  await manage("/approve", { id });
  const { credential } = await tls("devices/claim", { claim });
  await tls("devices/launch", { credential }, {}, 400);
  await tls("devices/launch", { credential, webPort: 80 }, {}, 400);

  // Even a phone choosing the real host's own loopback port must not gain
  // management privileges or redeem a CLI session. Same Host, different scopes.
  const host = new URL(server.url).host;
  const webPort = Number(new URL(server.url).port);
  const web = { host, origin: `http://${host}` };
  const launch = () => tls("devices/launch", { credential, webPort });
  const grant = await launch();
  await api("session", grant, {}, 401);
  await tls("session", grant, {}, 401);
  await tls("session", grant, { host: `127.0.0.1:${webPort === 1234 ? 1235 : 1234}` }, 401);
  const cli = { code: server.launch(dir, "solo", false).split("#code=")[1] };
  await tls("session", cli, web, 401);
  await tls("session", grant, { host, origin: address }, 403);
  await tls("session", undefined, { ...web, authorization: `Bearer ${token}` }, 401);
  await tls("session", undefined, { ...web, authorization: "Bearer agent" }, 401);
  await tls("devices", undefined, { ...web, authorization: `Bearer ${token}` }, 403);
  const mobile = await tls("session", grant, web);
  assert.equal(mobile.person.id, "solo");
  const authorized = { ...web, authorization: `Bearer ${mobile.token}` };
  await tls("session", undefined, authorized);
  await tls("devices/invite", {}, authorized, 403);
  await api("session", undefined, authorized, 401);
  await restart();
  await tls("session", undefined, authorized, 401);
  const fresh = await tls("session", await launch(), web);
  assert.equal(fresh.person.id, "solo");
  const unused = await launch();
  await local(await login())("/revoke", { id });
  await tls("session", undefined, { ...web, authorization: `Bearer ${fresh.token}` }, 401);
  await tls("session", unused, web, 401);
  await tls("devices/launch", { credential, webPort }, {}, 401);
});

test("Devices enables TLS and pairing live, remembers the selection and drops stale grants on Turn off", async (t) => {
  // Simulate an assigned VPN, never probe a real installation or listen off loopback.
  const ip = "100.77.1.2",
    bind = `${ip}:4740`,
    address = `https://${bind}`;
  const exists = fs.existsSync;
  const stub = t.mock.method(fs, "existsSync", (path) => (/tailscale/i.test(String(path)) ? false : exists(path)));
  syncBuiltinESMExports();
  t.after(() => {
    stub.mock.restore();
    syncBuiltinESMExports();
  });
  t.mock.method(os, "networkInterfaces", () => ({ utun1: [{ address: ip, internal: false }] }));
  const { manage, login, local, api, dir, securePort, restart } = await fixture(t, {}, {}, bind, true);
  const before = await manage();
  assert.equal(before.origin, null);
  assert.equal(before.mobile.active, false);
  assert.equal(before.mobile.addresses[0].host, ip);
  await manage("/access", {}, 400);
  await manage("/access", { bind: "0.0.0.0:4740" }, 409);
  await manage("/access", { bind: "10.0.0.1:4740" }, 409);
  await manage("/access", { bind });
  assert.equal((await manage()).origin, address);
  const leaf = new X509Certificate(readFileSync(join(dir, `private-tls-${ip}.pem`)));
  const pin = createHash("sha256").update(leaf.raw).digest("base64url");
  const tls = tlsClient(bind, () => ({
    port: securePort(),
    ca: leaf.toString(),
    checkServerIdentity: (_, peer) => checkServerIdentity(ip, peer),
  }));
  const { id, uri } = await manage("/invite", {});
  const key = new URL(uri).searchParams.get("key");
  assert.match(key, secret);
  const code = createHmac("sha256", key).update(`apple-pi/request/v2:${address}:${pin}`).digest("base64url");
  const { claim } = await tls("devices/pair", { code, name: "Android" });
  await manage("/approve", { id });
  const { credential } = await tls("devices/claim", { claim });
  await restart();
  const owner = local(await login());
  assert.equal((await owner()).mobile.bind, bind);
  const launch = () => tls("devices/launch", { credential, webPort: 12345 });
  const web = { host: "127.0.0.1:12345" };
  const { token } = await tls("session", await launch(), web);
  const unused = await launch();
  await tls("devices/access", { bind: null }, { ...web, authorization: `Bearer ${token}` }, 403);
  const pending = await owner("/invite", {});
  await owner("/access", { bind: null });
  assert.equal((await owner()).origin, null);
  await owner("/invite", {}, 409);
  await api("devices/pair", { code, name: "Other" }, { host: bind }, 403);
  await owner("/access", { bind });
  await owner("/approve", { id: pending.id }, 404);
  await tls("session", unused, web, 401);
  await tls("session", undefined, { ...web, authorization: `Bearer ${token}` }, 401);
  assert.equal((await tls("session", await launch(), web)).person.id, "solo");
  await owner("/access", { bind: null });
  await restart();
  const after = await local(await login())();
  assert.equal(after.mobile.bind, null);
  assert.equal(after.origin, null);
  assert.equal(after.devices[0].id, id);
});
