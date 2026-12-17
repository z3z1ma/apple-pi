import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { parseConfig, publicPeer } from "../src/network-link.ts";
import { connectNetwork, type Network, type PeerConfig } from "../src/network-transport.ts";
import { serveHub } from "./relay.ts";

const a = { id: "a", owner: "Alex", host: "laptop", user: "alex", token: "A".repeat(43) };
const b = { ...a, id: "b", host: "linux", token: "B".repeat(43) };
const ssh = { host: "private-hub.example", config: "/tmp/private SSH config" };
const peer = { ...a, kind: "peer" as const, url: "ws://127.0.0.1:8123", ssh };
const timeout = { timeout: 5000, interval: 10 };

async function* echo(_from: unknown, body: unknown) {
  yield JSON.stringify(body);
}

test("SSH is a local peer setting for loopback WS only, not a command or an arbitrary destination", () => {
  assert.deepEqual(parseConfig(peer), peer);
  for (const host of ["", "-v", "-oProxyCommand=bad", "name@host", "x y", "x\n", "x;cmd", "a/b"]) {
    assert.throws(() => parseConfig({ ...peer, ssh: { host } }), /Invalid network configuration/);
  }
  for (const invalid of [
    { ...peer, url: "wss://127.0.0.1" },
    { ...peer, url: "wss://hub.example" },
    { ...peer, url: "ws://127.0.0.1:0" },
    { ...peer, ssh: { ...ssh, config: "relative" } },
    { ...peer, ssh: { ...ssh, config: "/tmp/path\0invalid" } },
    { ...peer, ssh: { ...ssh, options: ["-v"] } },
    { kind: "hub", peers: [{ ...a, ssh }] },
  ])
    assert.throws(() => parseConfig(invalid), /Invalid network configuration/);
});

function mockSsh(t: TestContext, config: PeerConfig, body: string) {
  const dir = mkdtempSync(join(tmpdir(), "network-ssh-"));
  const log = join(dir, "calls");
  const old = process.env;
  process.env = { ...old, PATH: dir, APPLE_PI_TOKEN: "secret", UNRELATED: "private" };
  let client: Network | undefined;
  t.after(async () => {
    await client?.close();
    process.env = old;
    rmSync(dir, { force: true, recursive: true });
  });
  writeFileSync(log, "");
  writeFileSync(
    join(dir, "ssh"),
    `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const record = { args, pid: process.pid, keys: Object.keys(process.env) };
const log = ${JSON.stringify(log)};
fs.appendFileSync(log, JSON.stringify(record) + "\\n");
${body}
`,
    { mode: 0o700 },
  );
  const calls = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((s) => JSON.parse(s) as { pid: number; args: string[]; keys: string[] });
  client = connectNetwork(config, echo);
  return { client, calls };
}

test("SSH stdio carries authenticated requests, reconnects on loss and keeps local settings private", async (t) => {
  const hub = await serveHub({ kind: "hub", peers: [a, b] }, 0);
  t.after(() => hub.close());
  const { client, calls } = mockSsh(
    t,
    { ...peer, url: hub.url },
    `
const port = Number(args[args.indexOf("-W") + 1].split(":")[1]);
const socket = require("node:net").connect(port, "127.0.0.1");
process.stdin.pipe(socket).pipe(process.stdout);
socket.on("close", () => process.exit());`,
  );
  const direct = connectNetwork({ kind: "peer", ...b, url: hub.url }, echo);
  t.after(() => direct.close());
  await t.waitFor(() => assert.deepEqual(direct.peers(), [publicPeer(a)]), timeout);
  const first = calls()[0]!;
  assert.deepEqual(first.args, [
    "-F",
    ssh.config,
    "-S",
    "none",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ClearAllForwardings=yes",
    "-o",
    "PermitLocalCommand=no",
    "-o",
    "ForkAfterAuthentication=no",
    "-W",
    new URL(hub.url).host,
    ssh.host,
  ]);
  assert.ok(!first.keys.some((k) => ["APPLE_PI_TOKEN", "UNRELATED"].includes(k)));
  await t.waitFor(() => assert.ok(direct.diagnostics!().sessions.get("a")?.bulk), timeout);
  const secondary = calls()[1]!;
  assert.deepEqual(secondary.args, first.args);
  assert.notEqual(secondary.pid, first.pid);
  const connectedAt = client.diagnostics!().relay!.connectedAt;
  const body = "hello".repeat(100000);
  assert.deepEqual(await Array.fromAsync(direct.request("a", body)), [JSON.stringify(body)]);
  assert.ok(client.diagnostics!().relay!.mux!.secondary.sentBytes > 0);
  process.kill(secondary.pid, "SIGKILL");
  await t.waitFor(() => assert.equal(direct.diagnostics!().sessions.get("a")?.bulk, false), timeout);
  assert.deepEqual(await Array.fromAsync(direct.request("a", "interactive")), ['"interactive"']);
  await t.waitFor(() => assert.ok(direct.diagnostics!().sessions.get("a")?.bulk), timeout);
  assert.equal(client.diagnostics!().relay!.connectedAt, connectedAt);
  assert.equal(client.diagnostics!().relay!.mux!.bulkReconnects, 1);
  process.kill(first.pid, "SIGKILL");
  await t.waitFor(() => assert.ok(!client.online()), timeout);
  await t.waitFor(() => assert.deepEqual(client.peers(), [publicPeer(b)]), timeout);
  assert.deepEqual(await Array.fromAsync(client.request("b", 42)), ["42"]);
  await t.waitFor(() => assert.ok(direct.diagnostics!().sessions.get("a")?.bulk), timeout);
  assert.equal(calls().length, 5);
  await client.close();
  for (const { pid } of calls()) assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("failed SSH never falls back to direct TCP, and shutdown reaps a stuck handshake", async (t) => {
  const hub = await serveHub({ kind: "hub", peers: [a] }, 0);
  t.after(() => hub.close());
  const { client, calls } = mockSsh(
    t,
    { ...peer, url: hub.url, ssh: { host: ssh.host } },
    `
if (fs.readFileSync(log, "utf8").trim().split("\\n").length === 1) process.exit(1);
process.on("SIGTERM", () => {});
setInterval(() => {}, 30000);`,
  );
  await t.waitFor(() => assert.equal(calls().length, 2), timeout);
  assert.equal(client.online(), false);
  assert.ok(!calls()[0]!.args.includes("-F"));
  await client.close();
  assert.throws(() => process.kill(calls()[1]!.pid, 0), { code: "ESRCH" });
  await wait(450);
  assert.equal(calls().length, 2);
});
