import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { NetworkProblem } from "./network-files.ts";
import { loadTeam } from "./network-provision.ts";

const url = "ws://127.0.0.1:5740";
const usage =
  "Usage: apple-pi network provision-users USER... | --manifest TEAM.json [--plan] [--relay-user NAME] [--bin PATH] [--defer-start]";
const path = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

type Run = (command: string, args: string[], input?: string) => string;
const execute: Run = (command, args, input) => {
  const result = spawnSync(command, args, {
    cwd: "/",
    encoding: "utf8",
    input,
    timeout: 60_000,
    env: { PATH: path, LANG: "C" },
  });
  // Never forward arbitrary account output, invitations or OS diagnostics to the operator log.
  if (result.status !== 0) throw new NetworkProblem(`${command} failed.`);
  return result.stdout;
};

function options(args: string[]) {
  try {
    const { values, positionals, tokens } = parseArgs({
      args,
      tokens: true,
      allowPositionals: true,
      options: {
        plan: { type: "boolean" },
        manifest: { type: "string" },
        "relay-user": { type: "string", default: "apple-pi-relay" },
        bin: { type: "string", default: "/usr/local/bin/apple-pi" },
        "defer-start": { type: "boolean" },
      },
    });
    const flags = tokens.filter((t) => t.kind === "option").map((t) => t.name);
    if (new Set(flags).size !== flags.length || !!positionals.length === (values.manifest !== undefined))
      throw new NetworkProblem(usage);
    if (!/^\/[a-zA-Z0-9_./+-]+$/.test(values.bin)) throw new NetworkProblem(usage);
    return { ...values, positionals };
  } catch {
    throw new NetworkProblem(usage);
  }
}

function deployment(opts: ReturnType<typeof options>) {
  const team = opts.manifest !== undefined ? loadTeam("apply", [opts.manifest]) : loadTeam("team", opts.positionals);
  const local = team.peers.filter((peer) => peer.host === "devbox");
  const users = [opts["relay-user"], ...local.map((peer) => peer.user)];
  if (
    new Set(users).size !== users.length ||
    users.some((user) => user === "root" || !/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(user))
  )
    throw new NetworkProblem("Use distinct, non-root Linux account names for the relay and each devbox peer.");
  if (local.some((peer) => (peer.url ?? team.url) !== url))
    throw new NetworkProblem(`Each devbox peer must use ${url}.`);
  const ids = team.peers.map((peer) => peer.id.toLowerCase());
  if (new Set(ids).size !== ids.length) throw new NetworkProblem("Use unique peer IDs.");
  return { team, local, users };
}

function account(run: Run, name: string) {
  let fields;
  try {
    fields = run("getent", ["passwd", name]).trimEnd().split(":");
  } catch {
    throw new NetworkProblem(`Missing Linux account ${name}. Create it first (including its home).`);
  }
  const [login, , uid, , , home] = fields;
  if (
    fields.length !== 7 ||
    login !== name ||
    !uid ||
    !/^[1-9][0-9]*$/.test(uid) ||
    !home?.startsWith("/") ||
    home === "/"
  )
    throw new NetworkProblem(`Invalid or privileged Linux account: ${name}.`);
  const runtime = `/run/user/${uid}`;
  const as = (args: string[], input?: string) =>
    run(
      "runuser",
      [
        "-u",
        name,
        "--",
        "/usr/bin/env",
        "-i",
        `PATH=${path}`,
        `HOME=${home}`,
        `USER=${name}`,
        `LOGNAME=${name}`,
        `XDG_RUNTIME_DIR=${runtime}`,
        `DBUS_SESSION_BUS_ADDRESS=unix:path=${runtime}/bus`,
        ...args,
      ],
      input,
    );
  return { name, uid, home, as };
}
type Account = ReturnType<typeof account>;

function preflight(run: Run, names: string[], bin: string) {
  try {
    run("systemctl", ["show", "--property=Version"]);
  } catch {
    throw new NetworkProblem("No systemd system manager. Check systemctl or use network team instead.");
  }
  const accounts = names.map((name) => account(run, name));
  for (const key of ["uid", "home"] as const) {
    if (new Set(accounts.map((a) => a[key])).size !== names.length)
      throw new NetworkProblem("Require separate Linux UIDs and homes.");
  }
  for (const user of accounts) {
    try {
      user.as(["test", "-w", user.home]);
      user.as([bin, "network", "--help"]);
    } catch {
      throw new NetworkProblem(`Check ${user.name}'s writable home, binary path and noninteractive runtime.`);
    }
  }
  return accounts;
}

function unit(bin: string, hub: boolean) {
  const command = hub ? "hub %h/relay/hub.json" : "--headless";
  return `[Unit]
Description=Apple Pi ${hub ? "loopback relay" : "host for this user"}
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
WorkingDirectory=%h
Environment=PATH=${path}
Environment=PORT=${hub ? "5740" : "0"}
${hub ? "" : "Environment=APPLE_PI_NETWORK_FILE=%h/.config/apple-pi/network.json\nEnvironmentFile=-%h/.config/apple-pi/service.env\n"}ExecStart=${bin} ${command}
KillMode=mixed
Restart=on-failure
RestartSec=10
UMask=0077

[Install]
WantedBy=default.target
`;
}

// Files in account-controlled trees are only touched after switching UID. Don't overwrite
// custom units; use a systemd drop-in for local differences. No variable shell source.
const writeUnit = `set -eu
umask 077
dir="$HOME/.config/systemd/user"
mkdir -p "$dir"
file="$dir/$1"
if [ -e "$file" ] || [ -L "$file" ]; then
  cmp -s - "$file"
else
  tmp=$(mktemp "$dir/.apple-pi.XXXXXXXX")
  trap 'rm -f "$tmp"' EXIT
  cat > "$tmp"
  ln "$tmp" "$file"
fi`;

function service(run: Run, user: Account, bin: string, hub: boolean, start: boolean) {
  const name = hub ? "apple-pi-hub.service" : "apple-pi.service";
  try {
    user.as(["/bin/sh", "-c", writeUnit, "install-unit", name], unit(bin, hub));
  } catch {
    throw new NetworkProblem(
      `Cannot install ${name} for ${user.name}. Check permissions or a conflicting ~/.config/systemd/user/${name}; use drop-ins for overrides.`,
    );
  }
  try {
    run("loginctl", ["enable-linger", user.name]);
    // Linger alone does not synchronously bring up a bus on every distribution.
    run("systemctl", ["start", `user@${user.uid}.service`]);
    user.as(["systemctl", "--user", "daemon-reload"]);
    user.as(["systemctl", "--user", "enable", ...(start ? ["--now"] : []), name]);
  } catch {
    throw new NetworkProblem(
      `Check logind, user bus and systemctl --user status ${name} as ${user.name}. Fix and rerun.`,
    );
  }
  return { user: user.name, unit: name, linger: true, enabled: true, startRequested: start };
}

function enroll(relay: Account, user: Account, bin: string, peer: { id: string; owner: string }) {
  try {
    const data = relay.as(["cat", `${relay.home}/relay/invites/${peer.id}.json`]);
    user.as([bin, "network", "join", "-", "--trust-owner", peer.owner, "--url", url], data);
  } catch {
    throw new NetworkProblem(
      `Cannot join ${user.name} as ${peer.id}. Check network check and private file permissions; never overwrite a different identity. Resolve and rerun.`,
    );
  }
}

export function provisionUsers(args: string[], run: Run = execute) {
  const opts = options(args);
  const { team, local, users } = deployment(opts);
  const summary = {
    relay: users[0],
    bin: opts.bin,
    local,
    remote: team.peers.filter((p) => p.host !== "devbox"),
    deferHosts: !!opts["defer-start"],
  };
  if (opts.plan) return { mode: "preview only; accounts and installed state not checked", ...summary };
  if (run === execute && (process.platform !== "linux" || process.getuid?.() !== 0))
    throw new NetworkProblem("Requires root on a systemd Linux server. Use --plan for an offline preview.");
  const accounts = preflight(run, users, opts.bin);
  const relay = accounts[0]!;
  const directory = `${relay.home}/relay`;
  try {
    if (opts.manifest) relay.as([opts.bin, "network", "apply", directory, "-"], JSON.stringify(team));
    else relay.as([opts.bin, "network", "team", directory, ...opts.positionals]);
  } catch {
    throw new NetworkProblem(
      `Roster update failed. As ${relay.name}, check network plan, ${directory} permissions, conflicting IDs or omitted peers. Provisioning never prunes.`,
    );
  }
  const services = [service(run, relay, opts.bin, true, true)];
  for (const [index, peer] of local.entries()) {
    const user = accounts[index + 1]!;
    enroll(relay, user, opts.bin, peer);
    services.push(service(run, user, opts.bin, false, !opts["defer-start"]));
  }
  return { ...summary, services, invites: `${directory}/invites` };
}
