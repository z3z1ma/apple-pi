import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { ensurePrivateDir, NetworkProblem, readPrivate, savePrivate } from "./network-files.ts";
import { parseConfig, publicPeer, type PeerConfig } from "./network-link.ts";

const usage =
  "Usage: apple-pi network join FILE|- --trust-owner OWNER --url URL [--ssh ALIAS] [--output PATH] [--replace]. Machines with the same owner have full control of one another.";

function options(args: string[]) {
  try {
    const { values, positionals, tokens } = parseArgs({
      args,
      allowPositionals: true,
      tokens: true,
      options: {
        "trust-owner": { type: "string" },
        url: { type: "string" },
        ssh: { type: "string" },
        output: { type: "string" },
        replace: { type: "boolean" },
      },
    });
    const names = tokens.filter((token) => token.kind === "option").map((token) => token.name);
    const [source] = positionals;
    if (
      new Set(names).size !== names.length ||
      positionals.length !== 1 ||
      !source ||
      !values["trust-owner"] ||
      !values.url ||
      values.output === "" ||
      values.ssh === ""
    )
      throw new NetworkProblem(usage);
    return { source, ...values };
  } catch {
    // Parser diagnostics may include user-supplied credential material.
    throw new NetworkProblem(usage);
  }
}

async function fromPipe() {
  if (process.stdin.isTTY)
    throw new NetworkProblem("Pipe a private invitation to stdin; do not paste credentials into a terminal.");
  const buffer = Buffer.alloc(64 * 1024);
  let offset = 0;
  for await (const chunk of process.stdin) {
    if (offset + chunk.length > buffer.length) throw new NetworkProblem("Piped invitation exceeds 64 KiB.");
    offset += chunk.copy(buffer, offset);
  }
  try {
    return parseConfig(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, offset))));
  } catch {
    throw new NetworkProblem("Expected a valid peer invitation as JSON on stdin.");
  }
}

async function invitation(opts: ReturnType<typeof options>) {
  const peer = opts.source === "-" ? await fromPipe() : readPrivate(opts.source);
  if (peer.kind !== "peer" || peer.ssh)
    throw new NetworkProblem(
      "Expected a peer invitation without SSH settings. Select a trusted local alias with --ssh.",
    );
  if (peer.owner !== opts["trust-owner"] || peer.url !== opts.url)
    throw new NetworkProblem(
      "Invitation does not match --trust-owner and --url. Verify both independently before granting full owner access.",
    );
  return peer;
}

function previous(path: string, peer: PeerConfig) {
  if (!lstatSync(path, { throwIfNoEntry: false })) return;
  const existing = readPrivate(path);
  if (existing.kind !== "peer" || !isDeepStrictEqual(publicPeer(peer), publicPeer(existing)))
    throw new NetworkProblem("Refusing to replace a different identity or a hub roster. Use a separate --output path.");
  return existing;
}

function withSsh(peer: PeerConfig, ssh: PeerConfig["ssh"]) {
  if (!ssh) return peer;
  try {
    parseConfig({ ...peer, ssh });
  } catch {
    throw new NetworkProblem("SSH requires a trusted local host alias and a ws://127.0.0.1 relay URL.");
  }
  return { ...peer, ssh };
}

function install(path: string, peer: PeerConfig, opts: ReturnType<typeof options>) {
  ensurePrivateDir(dirname(path));
  const existing = previous(path, peer);
  // Rotating a credential must not silently remove a tunnel or change its SSH config.
  const ssh = opts.ssh ? { ...existing?.ssh, host: opts.ssh } : existing?.ssh;
  const config = withSsh(peer, ssh);
  if (isDeepStrictEqual(existing, config)) return { status: "unchanged", ssh };
  if (existing && !opts.replace)
    throw new NetworkProblem("Peer settings differ. Verify the change and use --replace to update this identity.");
  savePrivate(path, config, !!existing);
  return { status: existing ? "replaced" : "installed", ssh };
}

export async function installPeer(args: string[]) {
  try {
    const opts = options(args);
    const peer = await invitation(opts);
    const home = homedir();
    if (!isAbsolute(home)) throw new NetworkProblem("Apple Pi requires an absolute home directory.");
    const standard = join(home, ".config", "apple-pi", "network.json");
    const path = opts.output ? resolve(opts.output) : standard;
    const { status, ssh } = install(path, peer, opts);
    const next =
      path === standard &&
      process.env.APPLE_PI_NETWORK_FILE === undefined &&
      process.env.APPLE_PI_STATE_DIR === undefined
        ? "Start or restart apple-pi with the default profile. APPLE_PI_NETWORK_FILE=off disables networking."
        : "Set APPLE_PI_NETWORK_FILE to the reported path when starting or restarting apple-pi. Custom profiles do not auto-load network settings; off disables networking.";
    return { status, peer: publicPeer(peer), url: peer.url, ...(ssh && { ssh: ssh.host }), path, next };
  } catch (error) {
    if (error instanceof NetworkProblem) throw error;
    throw new NetworkProblem(
      "Could not install the peer. Check the invitation, destination and private file permissions.",
    );
  }
}
