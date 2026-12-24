import assert from "node:assert/strict";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { get, Server } from "node:https";
import { connect } from "node:net";
import os from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hostListeners, MobileAccessError } from "../src/host-listeners.ts";

const bind = "100.66.0.8:8443";
const other = "[fd00::7]:1024";
const address = (address) => ({ address, internal: false });

function fixture(t) {
  const dir = mkdtempSync(join(os.tmpdir(), "apple-pi-listeners-"));
  const file = join(dir, "mobile-access.json");
  const env = { ...process.env };
  for (const key of ["APPLE_PI_PUBLIC_ORIGIN", "APPLE_PI_TLS_BIND", "APPLE_PI_TLS_CERT", "APPLE_PI_TLS_KEY"])
    delete process.env[key];
  const interfaces = {
    en0: [
      address("FD00:0:0::7"),
      address("192.168.3.1"),
      address("8.8.8.8"),
      address("::ffff:10.0.0.1"),
      address("fe80::1"),
    ],
    lo0: [{ address: "10.0.0.2", internal: true }],
    eth0: [address("192.168.3.1")],
    utun5: [address("100.66.0.8")],
  };
  t.mock.method(os, "networkInterfaces", () => interfaces);
  let listeners;
  const servers = [];
  const busy = new Set();
  let requests = 0;
  const listen = Server.prototype.listen;
  // Never listen on an actual LAN/VPN. Even the failure path stays local.
  t.mock.method(Server.prototype, "listen", function (port, host, ready) {
    servers.push({ server: this, port, host });
    this.emit("request", {}, { destroy() {} });
    if (busy.has(port)) {
      queueMicrotask(() => this.emit("error", Object.assign(new Error("details"), { code: "EADDRINUSE" })));
      return this;
    }
    if (port === 1234) throw new Error("simulated failure, sensitive details");
    return listen.call(this, 0, "127.0.0.1", ready);
  });
  t.after(async () => {
    await listeners?.close();
    for (const key of ["APPLE_PI_PUBLIC_ORIGIN", "APPLE_PI_TLS_BIND", "APPLE_PI_TLS_CERT", "APPLE_PI_TLS_KEY"]) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    file,
    interfaces,
    servers,
    busy,
    get requests() {
      return requests;
    },
    async start(fixed) {
      await listeners?.close();
      listeners = await hostListeners(
        0,
        async (_request, response, direct) => {
          requests++;
          if (direct) response.write("open");
          else response.end("local");
        },
        dir,
        fixed,
      );
      return listeners;
    },
  };
}

test("only a current canonical private address and unprivileged port can be enabled", async (t) => {
  const f = fixture(t);
  const host = await f.start();
  assert.deepEqual(host.mobile(), {
    active: false,
    bind: null,
    addresses: [
      { host: "100.66.0.8", label: "VPN · utun5" },
      { host: "192.168.3.1", label: "en0" },
      { host: "fd00::7", label: "en0" },
    ],
  });
  for (const value of [
    "0.0.0.0:8443",
    "8.8.8.8:8443",
    "10.0.0.2:8443",
    "100.66.0.9:8443",
    "100.66.0.8:1023",
    "100.66.0.8:65536",
    "100.66.0.8:08443",
    "[FD00::7]:8443",
  ])
    await assert.rejects(host.configure(value), MobileAccessError);
  assert.equal(f.servers.length, 0);
  await assert.rejects(
    host.configure("100.66.0.8:1234"),
    (error) => error instanceof MobileAccessError && !error.message.includes("sensitive"),
  );
  assert.equal(host.managed, undefined);
  assert.equal(existsSync(f.file), false);
  await host.configure(other);
  assert.equal(host.fallback, `https://${other}`);
  assert.equal(f.servers.at(-1).host, "fd00::7");
  assert.equal(f.servers.at(-1).port, 1024);
});

test("pin and listener follow a durable explicit choice; restart offline and retry never substitute an IP", async (t) => {
  const f = fixture(t);
  const host = await f.start();
  await host.configure(bind);
  const active = host.managed;
  assert.equal(active.origin, `https://${bind}`);
  assert.equal(host.fallback, active.origin);
  assert.equal(host.savedBind, bind);
  assert.equal(host.mobile().active, true);
  assert.equal(f.requests, 0);
  assert.deepEqual(JSON.parse(readFileSync(f.file, "utf8")), { bind });
  if (process.getuid) assert.equal(statSync(f.file).mode & 0o777, 0o600);
  await host.configure(bind);
  await assert.rejects(host.configure(other), /Disable/);
  assert.equal(f.servers.length, 1);
  const restored = await f.start();
  assert.deepEqual(restored.managed, active);
  f.interfaces.utun5 = [];
  const offline = await f.start();
  assert.equal(offline.savedBind, bind);
  assert.equal(offline.mobile().active, false);
  assert.match(offline.mobile().error, /not available/);
  assert.equal(offline.fallback, undefined);
  assert.equal(await (await fetch(`http://127.0.0.1:${offline.port}`)).text(), "local");
  f.interfaces.utun5 = [address("100.66.0.8")];
  f.busy.add(8443);
  await assert.rejects(offline.configure(bind), /already in use/);
  assert.match(offline.mobile().error, /already in use/);
  assert.equal(offline.savedBind, bind);
  f.busy.clear();
  await offline.configure(bind);
  assert.deepEqual(offline.managed, active);
  assert.equal(offline.mobile().error, undefined);
  await offline.configure(null);
  assert.equal(existsSync(f.file), false);
  assert.equal((await f.start()).managed, undefined);
});

test(
  "disable cuts streaming and pre-handshake sockets; concurrent changes and shutdown serialize",
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    const host = await f.start();
    await host.configure(bind);
    const { server } = f.servers[0];
    const { port } = server.address();
    const raw = connect(port, "127.0.0.1");
    await once(raw, "connect");
    const rawClosed = once(raw, "close");
    const [stream] = await once(
      get(`https://127.0.0.1:${port}`, { rejectUnauthorized: false, agent: false }),
      "response",
    );
    stream.resume();
    const ended = new Promise((resolve) => stream.once("close", resolve));
    assert.equal(f.requests, 1);
    await Promise.all([host.configure(null), rawClosed, ended]);
    assert.equal(server.listening, false);
    assert.equal(host.managed, undefined);
    assert.equal(host.savedBind, null);
    await Promise.all([host.configure(bind), host.configure(null), host.configure(other), host.close()]);
    await assert.rejects(host.configure(bind), MobileAccessError);
    assert.ok(f.servers.every(({ server }) => !server.listening));
    assert.equal(host.savedBind, other);
  },
);

test("unsafe records fail closed; a failed save rolls back the new listener", async (t) => {
  const f = fixture(t);
  writeFileSync(f.file, JSON.stringify({ bind: "0.0.0.0:8443" }), { mode: 0o600 });
  assert.ok((await f.start()).mobile().error);
  if (process.getuid) {
    writeFileSync(f.file, JSON.stringify({ bind }));
    chmodSync(f.file, 0o644);
    assert.ok((await f.start()).mobile().error);
    chmodSync(f.file, 0o600);
    const link = f.file + ".target";
    writeFileSync(link, JSON.stringify({ bind }), { mode: 0o600 });
    rmSync(f.file);
    symlinkSync(link, f.file);
    assert.ok((await f.start()).mobile().error);
  }
  assert.equal(f.servers.length, 0);
  rmSync(f.file);
  const host = await f.start();
  mkdirSync(f.file);
  await assert.rejects(host.configure(bind), /Could not save/);
  assert.equal(f.servers[0].server.listening, false);
  assert.equal(host.managed, undefined);
  assert.equal(host.savedBind, null);
  assert.equal(f.requests, 0);
});

test("fixed CLI bind and public origin ignore rather than overwrite Settings", async (t) => {
  const f = fixture(t);
  writeFileSync(f.file, JSON.stringify({ bind }), { mode: 0o600 });
  const fixed = await f.start("10.0.0.1:443");
  assert.equal(fixed.mobile(), undefined);
  assert.equal(fixed.managed.origin, "https://10.0.0.1");
  await assert.rejects(fixed.configure(null), MobileAccessError);
  process.env.APPLE_PI_PUBLIC_ORIGIN = "https://example.com";
  const proxy = await f.start();
  assert.equal(proxy.mobile(), undefined);
  assert.equal(proxy.managed, undefined);
  await assert.rejects(proxy.configure(other), MobileAccessError);
  delete process.env.APPLE_PI_PUBLIC_ORIGIN;
  process.env.APPLE_PI_TLS_BIND = "10.0.0.1:9443";
  process.env.APPLE_PI_TLS_CERT = process.env.APPLE_PI_TLS_KEY = join(f.dir, "private-tls-10.0.0.1.pem");
  const tls = await f.start();
  assert.equal(tls.mobile(), undefined);
  assert.equal(tls.managed, undefined);
  assert.equal(tls.fallback, "https://10.0.0.1:9443");
  await assert.rejects(tls.configure(null), MobileAccessError);
  assert.deepEqual(JSON.parse(readFileSync(f.file, "utf8")), { bind });
});

test("unable to forget a saved address still stops HTTPS and reports the risk of restart", async (t) => {
  const f = fixture(t);
  const host = await f.start();
  await host.configure(bind);
  rmSync(f.file);
  mkdirSync(f.file);
  await assert.rejects(host.configure(null), /may restart/);
  assert.equal(f.servers[0].server.listening, false);
  assert.equal(host.managed, undefined);
  assert.equal(host.mobile().active, false);
  assert.equal(host.savedBind, bind);
  rmSync(f.file, { recursive: true });
  await host.configure(null);
  assert.equal(host.savedBind, null);
  assert.equal(host.mobile().error, undefined);
});
