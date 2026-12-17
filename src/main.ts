import { readNetworkConfig } from "./network-transport.ts";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { issueLinks, openProfile, showLinks } from "./profile.ts";
import { readPeople } from "./people.ts";
import { join, resolve } from "node:path";
import { findEnvKeys } from "@earendil-works/pi-ai/compat";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { registerClaudeBridge } from "./claude-bridge.ts";
import { restoreCheckpoint } from "./checkpoint.ts";
import { EFFORTS } from "./parameters.ts";
import { createHost, findModel } from "./host.ts";
import { serve } from "./server.ts";
import { Refusal } from "./store.ts";
import { networkFile, readPort, readPublicOrigin, readStateDir } from "./startup-config.ts";
import { useInstalledEngines } from "./verify.ts";

const desktop = process.env.APPLE_PI_DESKTOP === "1";
const cwd = process.cwd();
const stateDir = readStateDir();
const piAgentDir = join(homedir(), ".pi", "agent");
const piSettings = existsSync(join(piAgentDir, "settings.json"))
  ? JSON.parse(readFileSync(join(piAgentDir, "settings.json"), "utf8"))
  : {};
const piDefaultModel =
  piSettings.defaultProvider && piSettings.defaultModel
    ? `${piSettings.defaultProvider}/${piSettings.defaultModel}`
    : undefined;
const modelName = process.env.APPLE_PI_MODEL ?? piDefaultModel ?? "fireworks/accounts/fireworks/models/kimi-k3p1-pro";
if (process.env.APPLE_PI_TEAM_FILE || process.env.APPLE_PI_DESKS_FILE)
  throw new Error(
    "The Team and Desks protocols have been retired. Unset their variables for standalone use. Configure APPLE_PI_NETWORK_FILE to join the network.",
  );
const [command, dir] = process.argv.slice(2);
const peerFile = networkFile(stateDir, command === "restore", process.env.APPLE_PI_NETWORK_FILE);
const network = peerFile === undefined ? undefined : readNetworkConfig(peerFile);
if (network?.kind === "hub") throw new Error("Run apple-pi hub <config-path> for the standalone network relay.");
const port = readPort();
const publicOrigin = readPublicOrigin();
const people = readPeople();
if (network && people[0]?.id !== "solo")
  throw new Error("A network peer represents one owner. Unset APPLE_PI_USERS_FILE.");
if (desktop && people[0]?.id !== "solo") throw new Error("Named sign-in requires the browser CLI, not desktop mode.");
const refuse = (error: unknown): never => {
  if (!(error instanceof Refusal)) throw error;
  console.error(error.message);
  process.exit(1);
};

if (command === "restore" && !dir) throw new Error("Usage: restore <checkpoint directory>");
if (command && command !== "restore") throw new Error(`Unknown command ${command}. Commands: restore <dir>.`);

// A second shell needs no provider secrets. Check an already configured profile after startup-option
// validation, but never initialize a new profile until the owner has a usable model.
const existing =
  !command && existsSync(join(stateDir, "profile-owner.db")) && existsSync(join(stateDir, "installation.json"))
    ? await openProfile(stateDir, false, { cwd, desktop }).catch(refuse)
    : undefined;
const modelRuntime = await ModelRuntime.create({
  authPath: join(piAgentDir, "auth.json"),
  modelsPath: join(piAgentDir, "models.json"),
  refreshOnCreate: false,
});
const bridge = await registerClaudeBridge(modelRuntime, modelName.startsWith("claude-bridge/")).catch(
  (error: unknown) => {
    if (modelName.startsWith("claude-bridge/")) throw error;
    console.warn(`Claude Bridge unavailable: ${String(error)}`);
    return undefined;
  },
);
const unusable = (reason: string): never => {
  console.error(`Model ${modelName} is not usable: ${reason}. Set APPLE_PI_MODEL to another provider/id.`);
  process.exit(1);
};
let found;
try {
  found = findModel(modelRuntime.getModels(), modelName);
} catch (error) {
  unusable((error as Error).message.replace(/\.$/, ""));
}
const model = found ?? unusable("it is not in Pi's model catalog");
const { provider } = model;
// findEnvKeys lists only the variables that are set; an environment where every name is set yields all of them.
const keyNames = () =>
  findEnvKeys(provider, new Proxy({}, { get: () => "set" }))?.join(" or ") ?? `an API key for ${provider}`;
if (!(await modelRuntime.checkAuth(provider))) unusable(`${keyNames()} is not set`);

const listen = existing ?? (await openProfile(stateDir, command === "restore", { cwd, desktop }).catch(refuse));
if (command === "restore") {
  let restored;
  try {
    restored = restoreCheckpoint(resolve(dir!), stateDir, cwd, { underProfileLock: true });
  } catch (error) {
    refuse(error);
  }
  console.log(`Restored ${dir} into ${stateDir}: ${JSON.stringify(restored)}`);
}

useInstalledEngines();
const effort = EFFORTS.find((effort) => effort === piSettings.defaultThinkingLevel);
const host = await createHost({
  ...(network && { network }),
  stateDir,
  cwd,
  model,
  modelRuntime,
  // The bridge uses only the session identity, not past SDK entries.
  ...(bridge ? { providerExtension: bridge, providerNeedsHistory: false } : {}),
  ...(effort === undefined ? {} : { effort }),
}).catch(refuse);
const server = await (async () => {
  try {
    return await serve(host, port, () => shutdown());
  } catch (error) {
    await host.stop({ startupFailed: true });
    throw error;
  }
})();

const stopAccepting = await listen((view) => issueLinks(server, publicOrigin, view)).catch(async (error: unknown) => {
  await server.close();
  await host.stop({ startupFailed: true });
  throw error;
});
let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  stopAccepting();
  console.log("Stopping host...");
  try {
    await host.stop();
  } finally {
    await server.close();
  }
  console.log("Host stopped.");
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

const { hostname, pid } = host.state().host;
console.log(
  `Apple Pi host ${hostname} pid ${pid}\nState: ${stateDir}\nModel: ${modelName}\nUI: ${server.url}${desktop ? "" : "\nEnter opens another view. Ctrl-C stops the host and its work."}`,
);
// Each view opens with a fresh single-use launch code, so a code seen later in ps or browser history is spent.
function openView() {
  if (!shuttingDown) showLinks(issueLinks(server, publicOrigin, { cwd, desktop }), desktop);
}
openView();
if (desktop) {
  // Only the original desktop shell owns this host. Attached sidecars never reach this path.
  process.stdin.once("end", shutdown);
  process.stdin.resume();
} else {
  process.stdin.on("data", openView);
}
