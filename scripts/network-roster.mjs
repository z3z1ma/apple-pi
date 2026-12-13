// Offline operator helper. The relay needs only hub.json, not Node or this script.
import { randomBytes, randomUUID } from "node:crypto";
import { linkSync, lstatSync, renameSync, unlinkSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseConfig, publicPeer, readNetworkConfig } from "../src/network-link.ts";

const usage = `Usage: node scripts/network-roster.mjs
  init HUB
  check FILE
  invite HUB ID HOST USER URL INVITATION --trust-owner OWNER
  rotate HUB ID URL INVITATION --trust-owner OWNER
  revoke HUB ID
  join INVITATION DESTINATION URL --trust-owner OWNER
Machines with the same owner have full control of one another.`;

class Problem extends Error {}

function privatePath(path) {
  const dir = lstatSync(dirname(path));
  if (!dir.isDirectory() || dir.uid !== process.getuid?.() || dir.mode & 0o077)
    throw new Problem("Use a private directory owned by you (mode 700).");
}

function read(path) {
  privatePath(path);
  const file = lstatSync(path);
  if (!file.isFile() || file.uid !== process.getuid?.() || file.mode & 0o077 || file.size > 8 * 1024 * 1024)
    throw new Problem("Expected a private regular file owned by you (mode 600, at most 8 MiB).");
  return readNetworkConfig(path);
}

function save(path, value, replace = false) {
  privatePath(path);
  const temp = join(dirname(path), `.roster-${randomUUID()}`);
  try {
    writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx", flush: true });
    if (replace) renameSync(temp, path);
    else linkSync(temp, path); // fail rather than overwrite an invitation or local config
  } finally {
    rmSync(temp, { force: true });
  }
}

function approve(flag, owner) {
  if (flag !== "--trust-owner" || !owner) throw new Problem(usage);
  return owner;
}

function joinPeer(peer, [destination, url, flag, owner]) {
  if (peer.kind !== "peer" || peer.ssh || peer.url !== url || peer.owner !== approve(flag, owner))
    throw new Problem("Check invitation type, URL and owner. Invitations cannot configure SSH.");
  save(destination, peer);
  return publicPeer(peer);
}

function update(command, path, args) {
  const hub = read(path);
  if (hub.kind !== "hub") throw new Problem("Expected a hub roster.");
  const [id] = args;
  const existing = hub.peers.find((peer) => peer.id === id);
  if (command === "invite" ? existing : !existing) throw new Problem("Check peer ID and command.");
  if (command === "revoke") {
    hub.peers = hub.peers.filter((peer) => peer.id !== id);
    save(path, hub, true);
    return { revoked: id };
  }
  const [url, output, flag, owner] = args.slice(-4);
  approve(flag, owner);
  if (existing && existing.owner !== owner) throw new Problem("Owner differs from existing identity.");
  const identity = existing ? publicPeer(existing) : { id, host: args[1], user: args[2], owner };
  const credential = { ...identity, token: randomBytes(32).toString("base64url") };
  if (existing) existing.token = credential.token;
  else hub.peers.push(credential);
  const next = parseConfig(hub);
  const invitation = parseConfig({ kind: "peer", url, ...credential });
  save(output, invitation); // never activate a new key without writing the peer file first
  save(path, next, true);
  return identity;
}

function run([command, path, ...args]) {
  const counts = new Map([
    ["init", 0],
    ["check", 0],
    ["join", 4],
    ["invite", 7],
    ["rotate", 5],
    ["revoke", 1],
  ]);
  if (!path || counts.get(command) !== args.length) throw new Problem(usage);
  if (command === "init") {
    save(path, { kind: "hub", peers: [] });
    return { peers: [] };
  }
  if (command === "join") return joinPeer(read(path), args);
  if (command === "check") {
    const config = read(path);
    return config.kind === "hub" ? { peers: config.peers.map(publicPeer) } : { ...publicPeer(config), url: config.url };
  }
  privatePath(path);
  const lock = `${path}.lock`;
  writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
  try {
    return update(command, path, args);
  } finally {
    unlinkSync(lock);
  }
}

try {
  console.log(JSON.stringify(run(process.argv.slice(2))));
} catch (error) {
  // Neither JSON errors nor exceptions from file I/O may print credential material.
  console.error(
    error instanceof Problem
      ? error.message
      : "Operation failed. Check configuration, permissions, lock and unused output path.",
  );
  process.exitCode = 1;
}
