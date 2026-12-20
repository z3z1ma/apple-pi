import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Peer } from "./core/network.ts";
import {
  guardRetirements,
  ensurePrivateDir,
  NetworkProblem,
  readPrivate,
  savePrivate,
  withRosterLock,
} from "./network-files.ts";
import { parseConfig, peerIdentity, publicPeer, relayOrigin, type HubConfig, type PeerConfig } from "./network-link.ts";

const manifest = z.strictObject({
  url: relayOrigin,
  peers: z.array(z.strictObject({ ...peerIdentity, url: relayOrigin.optional() })).max(1024),
});
type Team = z.infer<typeof manifest>;
type Mode = "team" | "plan" | "apply";

function pairs(owners: string[]) {
  if (!owners.length || owners.some((owner) => !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,56}$/.test(owner)))
    throw new NetworkProblem(
      "Usage: apple-pi network team DIR OWNER... (1–57 letters, digits, _ or -, no leading -). Use a manifest for custom labels.",
    );
  return {
    url: "ws://127.0.0.1:5740",
    peers: owners.flatMap((owner) => [
      { id: `${owner}-laptop`, owner, host: `${owner}-laptop`, user: owner },
      { id: `${owner}-box`, owner, host: "devbox", user: owner },
    ]),
  };
}

export function loadTeam(mode: Mode, args: string[]): Team {
  if (mode === "team") return pairs(args);
  const [file, option] = args;
  if (!file || (args.length !== 1 && !(args.length === 2 && mode === "apply" && option === "--prune")))
    throw new NetworkProblem("Expected DIR TEAM.json; only apply accepts --prune.");
  try {
    return manifest.parse(JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8")));
  } catch {
    throw new NetworkProblem(
      "Expected readable team JSON with url and peers [{id, owner, host, user, optional url}]. Use wss:// or ws://127.0.0.1. No tokens or SSH settings.",
    );
  }
}

function current(hub: string, invites: string): HubConfig | undefined {
  if (!lstatSync(hub, { throwIfNoEntry: false })) {
    if (lstatSync(invites, { throwIfNoEntry: false }) && readdirSync(invites).length)
      throw new NetworkProblem(
        "Invitations exist without hub.json. Restore the private roster or use a fresh directory.",
      );
    return;
  }
  const saved = readPrivate(hub);
  if (saved.kind !== "hub") throw new NetworkProblem("Expected hub.json to be a relay roster.");
  return saved;
}

function credentials(identity: Peer, prior: HubConfig["peers"][number] | undefined) {
  if (!prior) return { ...identity, token: randomBytes(32).toString("base64url") };
  if (!isDeepStrictEqual(identity, publicPeer(prior)))
    throw new NetworkProblem(
      `Identity changed for ${identity.id}. Never reassign an ID; use a fresh ID and explicitly revoke the old one.`,
    );
  return prior;
}

function validate(next: HubConfig) {
  const ids = next.peers.map((peer) => peer.id.toLowerCase());
  if (new Set(ids).size !== ids.length)
    throw new NetworkProblem("Peer IDs must be unique even on case-insensitive filesystems.");
  try {
    parseConfig(next);
  } catch {
    throw new NetworkProblem("Check unique host/user pairs, valid identities and the 1024-peer limit.");
  }
}

// Only replace our own invitation for the same identity; never a peer's installed SSH configuration.
function invitation(dir: string, peer: PeerConfig) {
  const path = join(dir, `${peer.id}.json`);
  const existing = lstatSync(path, { throwIfNoEntry: false }) && readPrivate(path);
  if (
    existing &&
    (existing.kind !== "peer" || existing.ssh || !isDeepStrictEqual(publicPeer(existing), publicPeer(peer)))
  )
    throw new NetworkProblem(`Conflicting invitation for ${peer.id}. Check the private invites directory.`);
  return { path, peer, replace: !!existing, changed: !isDeepStrictEqual(existing, peer) };
}

function changes(team: Team, before: HubConfig | undefined, dir: string, additive: boolean) {
  const saved = before?.peers ?? [];
  const known = new Map(saved.map((peer) => [peer.id, peer]));
  const desired = new Set(team.peers.map((peer) => peer.id));
  if (desired.size !== team.peers.length) throw new NetworkProblem("Repeated peer ID in team.");
  const omitted = saved.filter((peer) => !desired.has(peer.id));
  const added = team.peers.filter((peer) => !known.has(peer.id));
  const issued = team.peers.map(({ url, ...identity }) => ({
    kind: "peer" as const,
    url: url ?? team.url,
    ...credentials(identity, known.get(identity.id)),
  }));
  const next: HubConfig = {
    kind: "hub",
    peers: [
      ...saved.filter((peer) => additive || desired.has(peer.id)),
      ...issued
        .filter((peer) => !known.has(peer.id))
        .map(({ token, ...identity }) => ({ ...publicPeer(identity), token })),
    ],
  };
  validate(next);
  const outputs = issued.map((peer) => invitation(dir, peer)).filter((out) => out.changed);
  const summary = {
    add: added.map(publicPeer),
    revoke: additive ? [] : omitted.map(publicPeer),
    invitations: outputs.map(({ peer }) => ({ id: peer.id, url: peer.url })),
    total: next.peers.length,
  };
  return { next, outputs, summary };
}

export function provision(mode: Mode, [directory, ...args]: string[]) {
  if (!directory) throw new NetworkProblem("Expected a private output directory. See apple-pi network --help.");
  const dir = resolve(directory);
  const hub = join(dir, "hub.json");
  const invites = join(dir, "invites");
  const team = loadTeam(mode, args);
  const reconcile = () => {
    const before = current(hub, invites);
    const { next, outputs, summary } = changes(team, before, invites, mode === "team");
    const result = { mode, hub, invites, ...summary };

    if (mode === "apply" && summary.revoke.length && args[1] !== "--prune")
      throw new NetworkProblem(
        "Peers omitted. Review network plan, then explicitly apply with --prune to revoke them.",
      );
    if (mode !== "plan") ensurePrivateDir(invites);
    guardRetirements(
      hub,
      summary.add.map((p) => p.id),
      summary.revoke.map((p) => p.id),
      mode === "plan",
    );
    if (mode === "plan") return result;
    // hub.json is the only authority. Publish it once, then refresh derived invitations.
    // Interrupted copies are repairable by rerunning with the same trusted input.
    if (!isDeepStrictEqual(before, next)) savePrivate(hub, next, !!before);
    try {
      for (const out of outputs) savePrivate(out.path, out.peer, out.replace);
    } catch {
      throw new NetworkProblem(
        "Roster saved but invitations incomplete. Check disk space and permissions and repeat this command before distribution.",
      );
    }
    return result;
  };
  if (mode === "plan") return reconcile();
  ensurePrivateDir(dir);
  return withRosterLock(hub, reconcile);
}
