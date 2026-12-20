import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { parseConfig, publicPeer, type HubConfig, type PeerConfig } from "./network-link.ts";
import {
  readPrivate as read,
  savePrivate as save,
  guardRetirements,
  withRosterLock,
  ensurePrivateDir,
  NetworkProblem as Problem,
} from "./network-files.ts";

const usage = "Check arguments. See apple-pi network --help.";

function approve(flag: string | undefined, owner: string | undefined) {
  if (flag !== "--trust-owner" || !owner) throw new Problem(usage);
  return owner;
}

function joinPeer(peer: HubConfig | PeerConfig, [destination, url, flag, owner]: string[]) {
  if (peer.kind !== "peer" || peer.ssh || peer.url !== url || peer.owner !== approve(flag, owner))
    throw new Problem("Check invitation type, URL and owner. Invitations cannot configure SSH.");
  save(destination!, peer);
  return publicPeer(peer);
}

function update(command: string, path: string, args: string[]) {
  const hub = read(path);
  if (hub.kind !== "hub") throw new Problem("Expected a hub roster.");
  const [id] = args;
  const existing = hub.peers.find((peer) => peer.id === id);
  if (command === "invite" ? existing : !existing) throw new Problem("Check peer ID and command.");
  if (command === "revoke") {
    hub.peers = hub.peers.filter((peer) => peer.id !== id);
    guardRetirements(path, [], [id!]);
    save(path, hub, true);
    return { revoked: id };
  }
  const [url, output, flag, owner] = args.slice(-4);
  const trusted = approve(flag, owner);
  if (existing && existing.owner !== owner) throw new Problem("Owner differs from existing identity.");
  const identity = existing ? publicPeer(existing) : { id: id!, host: args[1]!, user: args[2]!, owner: trusted };
  const credential = { ...identity, token: randomBytes(32).toString("base64url") };
  if (existing) existing.token = credential.token;
  else hub.peers.push(credential);
  const next = parseConfig(hub);
  const invitation = parseConfig({ kind: "peer", url, ...credential });
  if (!existing) guardRetirements(path, [id!], []);
  save(output!, invitation); // never activate a new key without writing the peer file first
  save(path, next, true);
  return identity;
}

export function roster(command: string, [path, ...args]: string[]) {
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
    ensurePrivateDir(dirname(path));
    save(path, { kind: "hub", peers: [] });
    return { peers: [] };
  }
  if (command === "join") return joinPeer(read(path), args);
  if (command === "check") {
    const config = read(path);
    return config.kind === "hub"
      ? { peers: config.peers.map(publicPeer) }
      : { ...publicPeer(config), url: config.url, ...(config.ssh && { ssh: config.ssh.host }) };
  }
  return withRosterLock(path, () => update(command, path, args));
}
