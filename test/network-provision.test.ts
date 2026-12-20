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
  const summary = run("team", dir, "--host", "lab", ...names);
  const saved = readNetworkConfig(hub);
  assert.ok(saved.kind === "hub");
  assert.equal(saved.peers.length, 10);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(hub).mode & 0o777, 0o600);
  const ino = statSync(hub).ino;
  const again = run("team", dir, "--host", "lab", ...names.reverse());
  assert.deepEqual(JSON.parse(again).invitations, []);
  assert.equal(statSync(hub).ino, ino);
  for (const peer of saved.peers) {
    assert.ok(!(summary + again).includes(peer.token));
    assert.deepEqual(readNetworkConfig(invite(peer.id)), { kind: "peer", url: "ws://127.0.0.1:5740", ...peer });
    assert.equal(peer.owner, peer.user);
  }
  const source = invite("user0-lab");
  rmSync(source);
  assert.deepEqual(
    provision("team", [dir, "--host", "lab", "user0", "new"]).invitations.map((p) => p.id),
    ["user0-lab", "new-lab"],
  );
  assert.equal(provision("team", [dir, "--host", "lab", "new"]).total, 11);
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

test("compose one owner's fleet, one shared machine and a partial manifest without implicit grants", (t) => {
  const { dir, hub, path, write, run } = fixture(t);
  const fleet = [dir, "--owner", "alex", "studio", "lab", "compute", "--user", "ab", "--url", url];
  const preview = JSON.parse(run("team", ...fleet, "--plan"));
  assert.equal(preview.mode, "plan");
  assert.ok(!existsSync(dir));
  const created = provision("team", fleet);
  assert.deepEqual(
    created.add,
    ["studio", "lab", "compute"].map((host) => ({ id: `ab-${host}`, owner: "alex", host, user: "ab" })),
  );
  assert.deepEqual(created.invitations, preview.invitations);
  assert.ok(created.invitations.every((p) => p.url === url));
  assert.equal(provision("team", [dir, "--host", "lab", "sam", "dev"]).total, 5);
  assert.deepEqual(provision("team", [dir, "--owner", "alex", "lab.example", "--id", "custom"]).add, [
    { id: "custom", owner: "alex", host: "lab.example", user: "alex" },
  ]);
  write({ url, peers: [alex] });
  const prior = readFileSync(hub);
  const args = [dir, "--manifest", path];
  assert.deepEqual(provision("team", [...args, "--plan"]).revoke, []);
  assert.deepEqual(readFileSync(hub), prior);
  assert.equal(provision("team", args).total, 7);
  assert.deepEqual(provision("team", args).invitations, []);
});

test("a repeated login cannot implicitly extend owner access; adding peers preserves existing URLs", (t) => {
  const { dir, hub } = fixture(t);
  const east = [dir, "--host", "east", "ubuntu"];
  provision("team", [...east, "--url", url]);
  assert.deepEqual(provision("team", east).invitations, []);
  const prior = readFileSync(hub);
  const west = [dir, "--host", "west", "ubuntu", "sam"];
  assert.throws(() => provision("team", [...west, "--plan"]), /full control/);
  assert.throws(() => provision("team", west), /--owner/);
  assert.deepEqual(readFileSync(hub), prior);
  assert.deepEqual(provision("team", [dir, "--owner", "ubuntu", "east", "west"]).invitations, [
    { id: "ubuntu-west", url: "ws://127.0.0.1:5740" },
  ]);
  assert.deepEqual(provision("team", [dir, "--owner", "ubuntu", "west", "--url", url]).invitations, [
    { id: "ubuntu-west", url },
  ]);
});

test("ambiguous or invalid grants fail before creating a directory", (t) => {
  const { dir } = fixture(t);
  assert.throws(() => provision("team", [dir, "alex", "sam"]), /--host.*--owner.*--manifest/);
  for (const args of [
    ["--host", "lab"],
    ["--host", "lab", "--owner", "sam", "alex"],
    ["--host", "lab", "--user", "dev", "alex"],
    ["--owner", "sam", "--owner", "alex", "lab"],
    ["--owner", "alex", "lab", "a", "--id", "one"],
    ["--owner", "alex", "lab", "--url", "ws://relay.example"],
    ["--manifest", "-", "--host", "lab"],
    ["--host", "lab", "alex", "--prune"],
  ])
    assert.throws(() => provision("team", [dir, ...args]));
  assert.ok(!existsSync(dir));
});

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
  run("team", dir, "--host", "lab", "alex");
  run("revoke", hub, "alex-lab");
  rmSync(invite("alex-lab"));
  assert.throws(() => provision("team", [dir, "--host", "lab", "alex"]), /retired/);
  assert.throws(() => provision("team", [dir, "--host", "lab", "new", "new"]), /Repeated/);
});
