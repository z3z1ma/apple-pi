import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { findEnvKeys } from "@earendil-works/pi-ai/compat";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { registerClaudeBridge } from "./claude-bridge.ts";
import { restoreCheckpoint } from "./checkpoint.ts";
import { EFFORTS } from "./parameters.ts";
import { createHost, findModel } from "./host.ts";
import { serve } from "./server.ts";
import { Refusal } from "./store.ts";
import { readPort, readPublicOrigin } from "./startup-config.ts";
import { useInstalledEngines } from "./verify.ts";

const desktop = process.env.APPLE_PI_DESKTOP === "1";
const cwd = process.cwd();
const stateDir = process.env.APPLE_PI_STATE_DIR ?? join(cwd, ".apple-pi");
const piAgentDir = join(homedir(), ".pi", "agent");
const piSettings = existsSync(join(piAgentDir, "settings.json"))
  ? JSON.parse(readFileSync(join(piAgentDir, "settings.json"), "utf8"))
  : {};
const piDefaultModel =
  piSettings.defaultProvider && piSettings.defaultModel
    ? `${piSettings.defaultProvider}/${piSettings.defaultModel}`
    : undefined;
const modelName = process.env.APPLE_PI_MODEL ?? piDefaultModel ?? "fireworks/accounts/fireworks/models/kimi-k3p1-pro";
const port = readPort();
const publicOrigin = readPublicOrigin();
const [command, dir] = process.argv.slice(2);
const refuse = (error: unknown): never => {
  if (!(error instanceof Refusal)) throw error;
  console.error(error.message);
  process.exit(1);
};

if (command === "restore" && !dir) throw new Error("Usage: restore <checkpoint directory>");
if (command && command !== "restore") throw new Error(`Unknown command ${command}. Commands: restore <dir>.`);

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

if (command === "restore") {
  let restored;
  try {
    restored = restoreCheckpoint(resolve(dir!), stateDir, cwd);
  } catch (error) {
    refuse(error);
  }
  console.log(`Restored ${dir} into ${stateDir}: ${JSON.stringify(restored)}`);
}

useInstalledEngines();
const effort = EFFORTS.find((effort) => effort === piSettings.defaultThinkingLevel);
const host = await createHost({
  stateDir,
  cwd,
  model,
  modelRuntime,
  ...(bridge ? { providerExtension: bridge } : {}),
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

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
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
  const url = server.launch();
  console.log(`Sign in: ${url}`);
  if (publicOrigin) console.log(`Remote sign in: ${publicOrigin}/#code=${new URL(server.launch()).hash.slice(6)}`);
  spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore", detached: true }).unref();
}
if (desktop) {
  console.log(`APPLE_PI_DESKTOP_URL=${server.launch()}`);
  // The desktop shell owns the stdin pipe. Closing it (or exiting abruptly) stops the host.
  process.stdin.once("end", shutdown);
  process.stdin.resume();
} else {
  openView();
  process.stdin.on("data", openView);
}
