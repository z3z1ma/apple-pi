import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WebSocket } from "ws";
import { authorization, readNetworkConfig } from "../src/network-link.ts";
import { serveHub } from "./relay.ts";

const url = "wss://relay.example";
const trust = ["--trust-owner", "alex"];
function roster(ok: boolean, ...args: string[]) {
  const result = spawnSync(process.execPath, ["scripts/network-roster.mjs", ...args], { encoding: "utf8" });
  assert.equal(result.status, ok ? 0 : 1, result.stderr);
  return result.stdout + result.stderr;
}

test("private enrolment files require explicit trust, never leak tokens and do not overwrite", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hub-private-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hub = join(dir, "hub.json");
  const file = join(dir, "invite.json");
  const dest = join(dir, "network.json");
  roster(true, "init", hub);
  const invite = ["invite", hub, "a", "laptop", "alex", url, file];
  roster(false, ...invite);
  const log = roster(true, ...invite, ...trust);
  const peer = readNetworkConfig(file);
  assert.ok(peer.kind === "peer");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const summary = roster(true, "check", hub);
  assert.match(summary, /laptop/);
  assert.ok(!(summary + log).includes(peer.token));
  roster(false, "rotate", hub, "a", url, file, ...trust);
  assert.deepEqual(readNetworkConfig(hub), {
    kind: "hub",
    peers: [{ id: "a", host: "laptop", user: "alex", owner: "alex", token: peer.token }],
  });
  roster(false, "join", file, dest, url, "--trust-owner", "sam");
  roster(false, "join", file, dest, "wss://other.example", ...trust);
  const loopback = "ws://127.0.0.1:5740";
  const unsafe = join(dir, "unsafe.json");
  writeFileSync(unsafe, JSON.stringify({ ...peer, url: loopback, ssh: { host: "alias" } }), { mode: 0o600 });
  roster(false, "join", unsafe, dest, loopback, ...trust);
  roster(true, "join", file, dest, url, ...trust);
  assert.deepEqual(readNetworkConfig(dest), peer);
  roster(false, "join", file, dest, url, ...trust);
  roster(true, "revoke", hub, "a");
  assert.deepEqual(readNetworkConfig(hub), { kind: "hub", peers: [] });
});

const a = { id: "a", owner: "alex", user: "alex", host: "laptop", token: "A".repeat(43) };
const b = { ...a, id: "b", host: "linux", token: "B".repeat(43) };
function socket(origin: string, peer: typeof a, incremental = false) {
  return new WebSocket(origin, {
    headers: {
      "x-apple-pi-peer": peer.id,
      Authorization: authorization(peer),
      ...(incremental ? { "x-apple-pi-presence": "1" } : {}),
    },
  });
}
async function presence(ws: WebSocket) {
  const [message] = await once(ws, "message");
  assert.ok(String(message).startsWith("!"));
  return JSON.parse(String(message).slice(1));
}

test(
  "invalid edits preserve authority; rotation and revocation end only changed sessions",
  { timeout: 300000 },
  async (t) => {
    const hub = await serveHub({ kind: "hub", peers: [a, b] }, 0);
    t.after(() => hub.close());
    const left = socket(hub.url, a, true);
    t.after(() => left.terminate());
    const [first] = await presence(left);
    const joinFrame = presence(left);
    const right = socket(hub.url, b);
    t.after(() => right.terminate());
    const snapshot = await presence(right);
    const second = snapshot.find((p: typeof b) => p.id === "b");
    assert.deepEqual(await joinFrame, { joined: [second], left: [] });
    const good = readFileSync(hub.path);
    writeFileSync(hub.path, a.token);
    await t.waitFor(() => assert.match(hub.log(), /keeping previous credentials/), { timeout: 5000 });
    assert.ok(!hub.log().includes(a.token));
    const delivered = once(right, "message");
    left.send(second.session + "hello");
    assert.equal(String((await delivered)[0]), first.session + "hello");
    writeFileSync(hub.path, good);
    const file = hub.path + ".invite";
    const leaveFrame = presence(left);
    const ended = once(right, "close");
    roster(true, "rotate", hub.path, "b", url, file, ...trust);
    await ended;
    assert.deepEqual(await leaveFrame, { joined: [], left: [second.session] });
    await assert.rejects(once(socket(hub.url, b), "open"), /401/);
    const next = readNetworkConfig(file);
    assert.ok(next.kind === "peer");
    const replacement = socket(hub.url, next);
    t.after(() => replacement.terminate());
    assert.deepEqual(
      (await presence(replacement)).find((p: typeof a) => p.id === "a"),
      first,
    );
    const closed = once(left, "close");
    const remaining = presence(replacement);
    roster(true, "revoke", hub.path, "a");
    await closed;
    assert.equal((await remaining).length, 1);
    await assert.rejects(once(socket(hub.url, a), "open"), /401/);
  },
);
