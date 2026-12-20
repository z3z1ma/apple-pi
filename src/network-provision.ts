import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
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

const teamUsage =
  "Choose peers explicitly: team DIR --host HOST USER... or team DIR --owner OWNER HOST... [--user USER]. For existing IDs or arbitrary peers use team DIR --manifest FILE|-. See apple-pi network --help.";

function teamOptions(args: string[]) {
  try {
    const { values, positionals, tokens } = parseArgs({
      args,
      tokens: true,
      allowPositionals: true,
      options: {
        host: { type: "string" },
        owner: { type: "string" },
        user: { type: "string" },
        id: { type: "string" },
        url: { type: "string" },
        manifest: { type: "string" },
        plan: { type: "boolean" },
      },
    });
    const flags = tokens.filter((t) => t.kind === "option").map((t) => t.name);
    if (new Set(flags).size !== flags.length || Object.values(values).includes("")) throw new NetworkProblem(teamUsage);
    return { ...values, positionals };
  } catch {
    throw new NetworkProblem(teamUsage);
  }
}

function additions(args: string[]) {
  const { plan, manifest: file, positionals, ...opts } = teamOptions(args);
  if (file) {
    if (positionals.length || Object.keys(opts).length) throw new NetworkProblem(teamUsage);
    return { team: readManifest(file), plan };
  }
  return { team: generateTeam({ ...opts, positionals }), plan, implicitOwner: !!opts.host, defaultUrl: !opts.url };
}

export function generateTeam({ positionals, ...opts }: ReturnType<typeof teamOptions>) {
  if (!positionals.length || !!opts.owner === !!opts.host || (opts.host && opts.user))
    throw new NetworkProblem(teamUsage);
  if (opts.id && positionals.length !== 1) throw new NetworkProblem("Use --id with exactly one peer.");
  const peers = positionals.map((name) => {
    const host = opts.host ?? name;
    const owner = opts.owner ?? name;
    const user = opts.user ?? owner;
    return { id: opts.id ?? `${user}-${host}`, owner, host, user };
  });
  const team = manifest.safeParse({ url: opts.url ?? "ws://127.0.0.1:5740", peers });
  if (!team.success)
    throw new NetworkProblem(
      "Check labels and URL (wss:// or ws://127.0.0.1). USER-HOST must be a valid ID (1–64 letters, digits, _ or -); use --id for one peer or --manifest for many.",
    );
  return team.data;
}

export function readManifest(file: string): Team {
  try {
    return manifest.parse(JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8")));
  } catch {
    throw new NetworkProblem(
      "Expected readable team JSON with url and peers [{id, owner, host, user, optional url}]. Use wss:// or ws://127.0.0.1. No tokens or SSH settings.",
    );
  }
}

function request(mode: Mode, args: string[]) {
  if (mode === "team") return additions(args);
  const [file, option] = args;
  if (!file || (args.length !== 1 && !(args.length === 2 && mode === "apply" && option === "--prune")))
    throw new NetworkProblem("Expected DIR TEAM.json; only apply accepts --prune.");
  return { team: readManifest(file), plan: mode === "plan" };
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
function invitation(dir: string, peer: PeerConfig, defaultUrl?: boolean) {
  const path = join(dir, `${peer.id}.json`);
  const existing = lstatSync(path, { throwIfNoEntry: false }) && readPrivate(path);
  if (
    existing &&
    (existing.kind !== "peer" || existing.ssh || !isDeepStrictEqual(publicPeer(existing), publicPeer(peer)))
  )
    throw new NetworkProblem(`Conflicting invitation for ${peer.id}. Check the private invites directory.`);
  if (defaultUrl && existing) peer.url = existing.url;
  return { path, peer, replace: !!existing, changed: !isDeepStrictEqual(existing, peer) };
}

type Policy = { additive: boolean; implicitOwner?: boolean; defaultUrl?: boolean };

function changes(team: Team, before: HubConfig | undefined, dir: string, policy: Policy) {
  const { additive, implicitOwner, defaultUrl } = policy;
  const saved = before?.peers ?? [];
  const known = new Map(saved.map((peer) => [peer.id, peer]));
  const desired = new Set(team.peers.map((peer) => peer.id));
  if (desired.size !== team.peers.length) throw new NetworkProblem("Repeated peer ID in team.");
  const omitted = saved.filter((peer) => !desired.has(peer.id));
  const added = team.peers.filter((peer) => !known.has(peer.id));
  const owners = new Set(saved.map((peer) => peer.owner));
  if (implicitOwner && added.some((peer) => owners.has(peer.owner)))
    throw new NetworkProblem(
      "A username already owns another peer. Same-owner peers have full control of one another. Choose --owner OWNER HOST --user USER explicitly or use a manifest.",
    );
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
  const outputs = issued.map((peer) => invitation(dir, peer, defaultUrl)).filter((out) => out.changed);
  const summary = {
    add: added.map(publicPeer),
    revoke: additive ? [] : omitted.map(publicPeer),
    invitations: outputs.map(({ peer }) => ({ id: peer.id, url: peer.url })),
    total: next.peers.length,
  };
  return { next, outputs, summary };
}

export function provision(mode: Mode, [directory, ...args]: string[]) {
  if (!directory || directory.startsWith("-"))
    throw new NetworkProblem("Expected a private output directory. See apple-pi network --help.");
  const dir = resolve(directory);
  const hub = join(dir, "hub.json");
  const invites = join(dir, "invites");
  const { team, plan, ...policy } = request(mode, args);
  const reconcile = () => {
    const before = current(hub, invites);
    const { next, outputs, summary } = changes(team, before, invites, { additive: mode === "team", ...policy });
    const result = { mode: plan ? "plan" : mode, hub, invites, ...summary };

    if (mode === "apply" && summary.revoke.length && args[1] !== "--prune")
      throw new NetworkProblem(
        "Peers omitted. Review network plan, then explicitly apply with --prune to revoke them.",
      );
    if (!plan) ensurePrivateDir(invites);
    guardRetirements(
      hub,
      summary.add.map((p) => p.id),
      summary.revoke.map((p) => p.id),
      plan,
    );
    if (plan) return result;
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
  if (plan) return reconcile();
  ensurePrivateDir(dir);
  return withRosterLock(hub, reconcile);
}
