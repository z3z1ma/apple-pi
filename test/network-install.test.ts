import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { NetworkProblem } from "../src/network-files.ts";
import { installPeer } from "../src/network-install.ts";
import { readNetworkConfig } from "../src/network-link.ts";

const identity = { id: "a", host: "server", user: "dev", owner: "alex" };
const peer = { ...identity, kind: "peer", token: "X".repeat(43), url: "ws://127.0.0.1:5740" };
const trust = ["--trust-owner", peer.owner, "--url", peer.url];

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "peer-install-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const source = join(home, "invitation");
  const path = join(home, "new", "profile", "network.json");
  const write = (value: unknown) => writeFileSync(source, JSON.stringify(value), { mode: 0o600 });
  write(peer);
  return { home, path, source, write, args: [source, "--output", path, ...trust] };
}

test("join installs private settings, preserves the local tunnel on rotation and refuses identity changes", async (t) => {
  const { args, write, path } = fixture(t);
  const result = await installPeer([...args, "--ssh", "relay"]);
  assert.equal(result.status, "installed");
  assert.deepEqual(result.peer, identity);
  assert.equal(result.ssh, "relay");
  assert.ok(!JSON.stringify(result).includes(peer.token));
  assert.match(result.next, /APPLE_PI_NETWORK_FILE/);
  assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const ino = statSync(path).ino;
  assert.equal((await installPeer(args)).status, "unchanged");
  assert.equal(statSync(path).ino, ino);
  const rotated = { ...peer, token: "Y".repeat(43) };
  write(rotated);
  await assert.rejects(installPeer(args), /--replace/);
  assert.equal((await installPeer([...args, "--replace"])).status, "replaced");
  for (const field of Object.keys(identity)) {
    write({ ...rotated, [field]: "other" });
    const replace = args.map((value) => (field === "owner" && value === peer.owner ? "other" : value));
    await assert.rejects(installPeer([...replace, "--replace"]), /different identity/);
  }
  assert.deepEqual(readNetworkConfig(path), { ...rotated, ssh: { host: "relay" } });
});

test("join requires explicit trust, validates SSH locally, and refuses unsafe input and output", async (t) => {
  const { args, path, source, write } = fixture(t);
  for (const invalid of [
    args.slice(0, 3),
    [...args, ...trust],
    [...args, "--ssh", "bad alias"],
    [...args, `--${peer.token}`],
    args.slice(0, -1).concat("wss://other.example"),
    args.map((value) => (value === peer.owner ? "other" : value)),
  ]) {
    await assert.rejects(
      installPeer(invalid),
      (error) => error instanceof NetworkProblem && !error.message.includes(peer.token),
    );
  }
  write({ ...peer, ssh: { host: "alias", config: "/untrusted" } });
  await assert.rejects(installPeer([...args, "--ssh", "safe"]), /without SSH/);
  write({ kind: "hub", peers: [] });
  await assert.rejects(installPeer(args), /peer invitation/);
  write(peer);
  chmodSync(source, 0o644);
  await assert.rejects(installPeer(args), /private/);
  assert.ok(!existsSync(path));
  chmodSync(source, 0o600);
  await installPeer(args);
  rmSync(path);
  symlinkSync(source, path);
  await assert.rejects(installPeer([...args, "--replace"]), /private/);
});

test("join accepts bounded stdin and selects only the default profile path despite overrides", (t) => {
  const { home, path } = fixture(t);
  const run = (input: string) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
    import {installPeer} from './src/network-install.ts';
    try { console.log(JSON.stringify(await installPeer(['-', ...process.argv.slice(1)]))); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  `,
        "--",
        ...trust,
      ],
      { input, encoding: "utf8", env: { HOME: home, APPLE_PI_NETWORK_FILE: path } },
    );
  const expected = join(home, ".config/apple-pi/network.json");
  for (const input of [peer.token, JSON.stringify(peer) + " ".repeat(65536)]) {
    const failure = run(input);
    assert.equal(failure.status, 1, failure.stderr);
    assert.ok(!failure.stderr.includes(peer.token));
    assert.ok(!existsSync(expected));
  }
  const result = run(JSON.stringify(peer));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /APPLE_PI_NETWORK_FILE/);
  assert.ok(!result.stdout.includes(peer.token));
  assert.deepEqual(readNetworkConfig(expected), peer);
  assert.ok(!existsSync(path));
});
