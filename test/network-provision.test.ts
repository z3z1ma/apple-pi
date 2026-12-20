import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import { authorization, publicPeer, readNetworkConfig } from "../src/network-link.ts";
import { provision } from "../src/network-provision.ts";
import { serveHub } from "./relay.ts";

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "network-team-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, "relay");
  const hub = join(dir, "hub.json");
  const path = join(home, "team.json");
  const write = (value: unknown) => writeFileSync(path, JSON.stringify(value));
  const invite = (id: string) => join(dir, "invites", `${id}.json`);
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, ["src/network-cli.ts", "network", ...args], {
      encoding: "utf8",
      env: { HOME: home },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  return { home, dir, hub, path, write, invite, run };
}

test("team provisions separate credentials, replays without rewriting, adds incrementally and joins via the CLI", (t) => {
  const { dir, home, hub, invite, run } = fixture(t);
  assert.equal(JSON.parse(run("check")).mode, "standalone");
  const names = Array.from({ length: 10 }, (_, i) => `user${i}`);
  const summary = run("team", dir, ...names);
  const saved = readNetworkConfig(hub);
  assert.ok(saved.kind === "hub");
  assert.equal(saved.peers.length, 20);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(hub).mode & 0o777, 0o600);
  const ino = statSync(hub).ino;
  const again = run("team", dir, ...names.reverse());
  assert.deepEqual(JSON.parse(again).invitations, []);
  assert.equal(statSync(hub).ino, ino);
  for (const peer of saved.peers) {
    assert.ok(!(summary + again).includes(peer.token));
    assert.deepEqual(readNetworkConfig(invite(peer.id)), { kind: "peer", url: "ws://127.0.0.1:5740", ...peer });
    assert.equal(peer.owner, peer.user);
  }
  const source = invite("user0-laptop");
  rmSync(source);
  assert.deepEqual(
    provision("team", [dir, "user0", "new"]).invitations.map((p) => p.id),
    ["user0-laptop", "new-laptop", "new-box"],
  );
  assert.equal(provision("team", [dir, "new"]).total, 22);
  const result = run("join", source, "--trust-owner", "user0", "--url", "ws://127.0.0.1:5740", "--ssh", "box");
  assert.ok(!result.includes(saved.peers[0]!.token));
  const checked = run("check");
  assert.equal(JSON.parse(checked).ssh, "box");
  assert.ok(!checked.includes(saved.peers[0]!.token));
  assert.deepEqual(readNetworkConfig(join(home, ".config/apple-pi/network.json")), {
    ...readNetworkConfig(source),
    ssh: { host: "box" },
  });
});

const alex = { id: "a", owner: "alex", user: "local", host: "mac" };
const sam = { id: "b", owner: "sam", user: "sam", host: "devbox" };
const url = "wss://relay.example";

test("manifest previews and reconciles a mixed-origin roster; changing URL does not rotate, omissions require prune", (t) => {
  const { dir, hub, invite, write, path } = fixture(t);
  const args = [dir, path];
  write({ url, peers: [alex, { ...sam, url: "ws://127.0.0.1:5740" }] });
  assert.deepEqual(provision("plan", args).add, [alex, sam]);
  assert.ok(!existsSync(dir));
  provision("apply", args);
  const saved = readNetworkConfig(hub);
  assert.ok(saved.kind === "hub");
  const local = readNetworkConfig(invite("b"));
  assert.ok(local.kind === "peer" && local.url === "ws://127.0.0.1:5740");
  write({ url, peers: [sam, alex] });
  assert.deepEqual(provision("apply", args).invitations, [{ id: "b", url }]);
  assert.deepEqual(readNetworkConfig(hub), saved);
  write({ url, peers: [sam] });
  assert.deepEqual(provision("plan", args).revoke, [alex]);
  assert.throws(() => provision("apply", args), /--prune/);
  assert.deepEqual(readNetworkConfig(hub), saved);
  provision("apply", [...args, "--prune"]);
  assert.deepEqual(readNetworkConfig(hub), { kind: "hub", peers: saved.peers.slice(1) });
  assert.deepEqual(provision("apply", args).invitations, []);
  rmSync(invite("a"));
  write({ url, peers: [alex, sam] });
  assert.throws(() => provision("apply", args), /retired/);
  assert.throws(() => provision("plan", args), /retired/);
});

test("validation, unsafe files, reassignment and lock conflicts never publish partial changes", (t) => {
  const { dir, hub, invite, write, path } = fixture(t);
  const apply = () => provision("apply", [dir, path, "--prune"]);
  write({ url, peers: [alex] });
  apply();
  const original = readFileSync(hub);
  for (const peers of [
    [alex, alex],
    [alex, { ...sam, id: "A" }],
    [alex, { ...alex, id: "new" }],
    [{ ...alex, owner: "sam" }],
    [{ ...alex, token: "secret" }],
    [{ ...sam, user: "\ud800" }],
    [{ ...alex, url: "ws://example.org" }],
  ]) {
    write({ url, peers });
    assert.throws(apply);
  }
  write({ url, peers: [alex, sam] });
  writeFileSync(hub + ".lock", "");
  assert.throws(apply, /lock/);
  rmSync(hub + ".lock");
  chmodSync(invite("a"), 0o644);
  assert.throws(apply, /private/);
  assert.deepEqual(readFileSync(hub), original);
  assert.ok(!existsSync(invite("b")));
  rmSync(hub);
  assert.throws(apply, /without hub/);
});

test(
  "live relay accepts both generated accounts and sees one atomic manifest change",
  { timeout: 300000 },
  async (t) => {
    const { path, write } = fixture(t);
    const relay = await serveHub({ kind: "hub", peers: [] }, 0);
    t.after(() => relay.close());
    const dir = dirname(relay.path);
    write({ url: relay.url, peers: [alex, sam] });
    provision("apply", [dir, path]);
    await t.waitFor(() => assert.match(relay.log(), /Hub roster reloaded/), { timeout: 10000 });
    const clients = [];
    for (const identity of [alex, sam]) {
      const peer = readNetworkConfig(join(dir, "invites", identity.id + ".json"));
      assert.ok(peer.kind === "peer");
      const client = new WebSocket(peer.url, {
        headers: { "x-apple-pi-peer": peer.id, Authorization: authorization(peer) },
      });
      clients.push(client);
      t.after(() => client.terminate());
      const [frame] = await once(client, "message");
      assert.deepEqual(
        JSON.parse(String(frame).slice(1))
          .map(publicPeer)
          .sort((a: typeof alex, b: typeof alex) => a.id.localeCompare(b.id)),
        [alex, sam].slice(0, clients.length),
      );
    }
    const closed = once(clients[1]!, "close");
    write({ url: relay.url, peers: [alex] });
    provision("apply", [dir, path, "--prune"]);
    await closed;
    assert.equal(clients[0]!.readyState, WebSocket.OPEN);
  },
);

test("individual revocations also guard against replaying a team command with reused logins", (t) => {
  const { dir, hub, run, invite } = fixture(t);
  run("team", dir, "alex");
  run("revoke", hub, "alex-laptop");
  rmSync(invite("alex-laptop"));
  assert.throws(() => provision("team", [dir, "alex"]), /retired/);
  assert.throws(() => provision("team", [dir, "new", "new"]), /Repeated/);
});
