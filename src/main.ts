import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { restoreCheckpoint } from "./checkpoint.ts";
import { createHost } from "./host.ts";
import { serve } from "./server.ts";

const cwd = process.cwd();
const stateDir = process.env.APPLE_PI_STATE_DIR ?? join(cwd, ".apple-pi");
const modelName = process.env.APPLE_PI_MODEL ?? "openai/gpt-6.2-sol";
const port = Number(process.env.PORT ?? 4740);
const [command, dir] = process.argv.slice(2);

if (command === "checkpoint") {
  if (!dir) throw new Error("Usage: checkpoint <empty directory>");
  const response = await fetch(`http://127.0.0.1:${port}/api/checkpoint`, { method: "POST", body: JSON.stringify({ dir: resolve(dir) }) });
  console.log(JSON.stringify(await response.json()));
  process.exit(response.ok ? 0 : 1);
}
if (command === "restore") {
  if (!dir) throw new Error("Usage: restore <checkpoint directory>");
  const restored = restoreCheckpoint(resolve(dir), stateDir, cwd);
  console.log(`Restored ${dir} into ${stateDir}: ${JSON.stringify(restored)}`);
} else if (command) throw new Error(`Unknown command ${command}. Commands: checkpoint <dir>, restore <dir>.`);

const modelRuntime = await ModelRuntime.create({ authPath: join(stateDir, "agent", "auth.json"), modelsPath: null, refreshOnCreate: false });
const [provider, ...rest] = modelName.split("/");
const model = modelRuntime.getModel(provider, rest.join("/"));
if (!model) throw new Error(`Unknown model ${modelName}.`);
if (!(await modelRuntime.checkAuth(provider))) throw new Error(`No API key for ${provider} in the environment.`);

const host = await createHost({ stateDir, cwd, model, modelRuntime });
const server = await serve(host, port, () => shutdown());

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("Stopping host...");
  await host.stop();
  await server.close();
  console.log("Host stopped.");
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

const { hostname, pid } = host.state().host;
console.log(`Apple Pi host ${hostname} pid ${pid}\nState: ${stateDir}\nModel: ${modelName}\nUI: ${server.url}\nCtrl-C stops the host and its work.`);
spawn(process.platform === "darwin" ? "open" : "xdg-open", [server.url], { stdio: "ignore", detached: true }).unref();
