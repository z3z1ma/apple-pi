import { installPeer } from "./network-install.ts";
import { NetworkProblem } from "./network-files.ts";
import { provisionUsers } from "./network-systemd.ts";
import { provision } from "./network-provision.ts";
import { networkFile, readStateDir } from "./startup-config.ts";
import { roster } from "./network-roster.ts";

const usage = `Usage: apple-pi network <command>

Shared Linux server: existing accounts, lingering systemd user services (root to install)
  provision-users USER... | --manifest TEAM.json
    [--plan] [--relay-user NAME] [--bin PATH] [--defer-start]
  Default dedicated account: apple-pi-relay; binary: /usr/local/bin/apple-pi.
  Only manifest peers with host devbox are installed locally. See docs/network.md.

Operator: create a private directory with hub.json and invites/ID.json
  team DIR OWNER...             Add laptop + devbox accounts per owner (loopback/SSH)
  plan DIR TEAM.json            Preview a manifest without writes
  apply DIR TEAM.json [--prune] Reconcile; only --prune revokes omitted peers
  Example TEAM.json (repeat entries for more machines):
  {"url":"wss://relay.example","peers":[{"id":"a","owner":"alex","host":"mac","user":"alex"}]}
  Run apple-pi hub DIR/hub.json. Deliver each invitation privately to its account.

Peer: install an invitation from a private file or stdin (-)
  join FILE|- --trust-owner OWNER --url URL [--ssh ALIAS] [--output PATH] [--replace]
  Example: apple-pi network join - --trust-owner alex --url ws://127.0.0.1:5740 --ssh devbox
  Only use a verified relay and local SSH alias. Start or restart apple-pi when safe.

Individual roster operations
  check [FILE]                  Show saved public details (default: next startup, not live status)
  init HUB
  invite HUB ID HOST USER URL INVITATION --trust-owner OWNER
  rotate HUB ID URL INVITATION --trust-owner OWNER
  revoke HUB ID

Machines with the same owner have FULL CONTROL of one another. Never reuse IDs.
Keep the directory and credentials outside source control. Protect manifest integrity.`;

function checkStartup() {
  try {
    const path = networkFile(readStateDir(), process.env.APPLE_PI_NETWORK_FILE);
    if (!path)
      return {
        mode: "standalone",
        next: "No peer selected. Check APPLE_PI_NETWORK_FILE and APPLE_PI_STATE_DIR or use network join.",
      };
    const settings = roster("check", [path]);
    if ("peers" in settings)
      throw new NetworkProblem("The selected file is a roster, not a peer. Run apple-pi hub FILE instead.");
    if (process.env.APPLE_PI_USERS_FILE)
      throw new NetworkProblem("Network peers require solo sign-in. Unset APPLE_PI_USERS_FILE.");
    return { mode: "peer", path, ...settings };
  } catch (error) {
    if (error instanceof NetworkProblem) throw error;
    throw new NetworkProblem("Check the profile path and network file permissions (owner only, mode 600).");
  }
}

function run([command, ...args]: string[]) {
  if (!command || ["--help", "help", "-h"].includes(command)) return usage;
  if (command === "check" && !args.length) return checkStartup();
  if (command === "provision-users") return provisionUsers(args);
  if (command === "join") return installPeer(args);
  if (command === "team" || command === "plan" || command === "apply") return provision(command, args);
  return roster(command, args);
}

try {
  const result = await run(process.argv.slice(3));
  console.log(typeof result === "string" ? result : JSON.stringify(result));
} catch (error) {
  console.error(
    error instanceof NetworkProblem
      ? error.message
      : "Network operation failed. Check arguments, configuration, permissions and unused output paths. See apple-pi network --help.",
  );
  process.exitCode = 1;
}
