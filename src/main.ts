import { readNetworkConfig } from "./network-transport.ts";
import { issueLinks, openProfile, showLinks } from "./profile.ts";
import { readPeople } from "./people.ts";
import { join } from "node:path";
import { allowedModels, modelId, piAgentDir, readModelSettings } from "./model-settings.ts";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { registerClaudeBridge } from "./claude-bridge.ts";
import { createHost, findModel } from "./host.ts";
import { serve } from "./server.ts";
import { Refusal } from "./store.ts";
import { managedAddress } from "./host-listeners.ts";
import { hostArguments, networkFile, readPort, readPublicOrigin, readStateDir } from "./startup-config.ts";

const desktop = process.env.APPLE_PI_DESKTOP === "1";
const { headless, bind, privateOrigin } = (() => {
  try {
    const options = hostArguments(process.argv.slice(2), desktop);
    return { ...options, privateOrigin: options.bind && managedAddress(options.bind).origin };
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
})();
const cwd = process.cwd();
const view = headless ? undefined : { cwd, desktop };
const stateDir = readStateDir();
if (process.env.APPLE_PI_TEAM_FILE || process.env.APPLE_PI_DESKS_FILE)
  throw new Error(
    "The Team and Desks protocols have been retired. Unset their variables for standalone use. Configure APPLE_PI_NETWORK_FILE to join the network.",
  );
const peerFile = networkFile(stateDir, process.env.APPLE_PI_NETWORK_FILE);
const network = peerFile === undefined ? undefined : readNetworkConfig(peerFile);
if (network?.kind === "hub") throw new Error("Run apple-pi hub <config-path> for the standalone network relay.");
const port = headless && process.env.PORT === undefined ? 0 : readPort();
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

// A second shell needs no provider secrets or model configuration.
const listen = await openProfile(stateDir, view, bind).catch(refuse);
const {
  model: piDefault,
  effort,
  patterns,
} = (() => {
  try {
    return readModelSettings();
  } catch (error) {
    if (headless) throw error;
    console.warn(String(error));
    return { model: undefined, effort: undefined, patterns: [] };
  }
})();
const modelName = process.env.APPLE_PI_MODEL ?? piDefault;
const modelRuntime = await ModelRuntime.create({
  authPath: join(piAgentDir, "auth.json"),
  modelsPath: join(piAgentDir, "models.json"),
  refreshOnCreate: false,
});
const bridge = await registerClaudeBridge(modelRuntime, !!modelName?.startsWith("claude-bridge/")).catch(
  (error: unknown) => {
    if (headless && modelName?.startsWith("claude-bridge/")) throw error;
    console.warn(`Claude Bridge unavailable: ${String(error)}`);
    return undefined;
  },
);
const allowed = await allowedModels(modelRuntime, patterns);
// Interactive hosts can complete setup in Settings. Never substitute a different
// provider for a missing or ambiguous default, even if it has credentials.
async function startupModel() {
  try {
    const models = modelRuntime.getModels();
    const found =
      process.env.APPLE_PI_MODEL !== undefined
        ? findModel(models, process.env.APPLE_PI_MODEL)
        : models.find((m) => modelId(m) === piDefault);
    if (
      found &&
      (!allowed.length || allowed.includes(modelId(found))) &&
      (await modelRuntime.checkAuth(found.provider))
    )
      return found;
  } catch (error) {
    console.warn(`Could not resolve the startup model: ${String(error)}`);
  }
  if (headless) {
    console.error(
      `No usable default model. Configure a model in Apple Pi or set APPLE_PI_MODEL and provider credentials before starting --headless.`,
    );
    process.exit(1);
  }
  return undefined;
}
const model = await startupModel();

const host = await createHost({
  ...(network && { network }),
  stateDir,
  cwd,
  model,
  allowed,
  patterns,
  modelRuntime,
  // The bridge uses only the session identity, not past SDK entries.
  ...(bridge ? { providerExtension: bridge, providerNeedsHistory: false } : {}),
  ...(effort === undefined ? {} : { effort }),
}).catch(refuse);
const server = await (async () => {
  try {
    return await serve(host, port, () => shutdown(), bind);
  } catch (error) {
    await host.stop({ startupFailed: true });
    throw error;
  }
})();

const stopAccepting = await listen((request) => issueLinks(server, publicOrigin, request), server.pair).catch(
  async (error: unknown) => {
    await server.close();
    await host.stop({ startupFailed: true });
    throw error;
  },
);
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

const { hostname, pid } = host.identity;
console.log(
  `Apple Pi host ${hostname} pid ${pid}\nState: ${stateDir}\nModel: ${model ? modelName : "Choose in Settings → Models & providers"}\nUI: ${server.url}`,
);
if (privateOrigin) console.log(`Private HTTPS: ${privateOrigin} (run apple-pi pair to connect a phone)`);
if (view) {
  // Each view opens with a fresh single-use launch code, so a code seen later in ps or browser history is spent.
  const openView = () => {
    if (!shuttingDown) showLinks(issueLinks(server, publicOrigin, view), desktop);
  };
  if (!desktop) console.log("Enter opens another view. Ctrl-C stops the host and its work.");
  openView();
  if (desktop) {
    // Only the original desktop shell owns this host. Attached sidecars never reach this path.
    process.stdin.once("end", shutdown);
    process.stdin.resume();
  } else {
    process.stdin.on("data", openView);
  }
}
