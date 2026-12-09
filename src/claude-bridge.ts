import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createJiti } from "jiti";
import {
  type ExtensionAPI,
  type ExtensionFactory,
  type ModelRuntime,
  type ProviderConfig,
} from "@earendil-works/pi-coding-agent";

const exec = promisify(execFile);
const CLAUDE_BRIDGE = "claude-bridge";

// Claude Code owns its credentials. Never copy its tokens into Pi's auth store.
async function loggedIn(executable: string) {
  try {
    const { stdout } = await exec(executable, ["auth", "status", "--json"], { timeout: 5000 });
    return JSON.parse(stdout).loggedIn === true;
  } catch {
    return false;
  }
}

async function loadBridge(requested: boolean) {
  // The upstream package ships TypeScript only. Compiled Bun applications do not have that package layout.
  if (process.versions.bun && import.meta.url.includes("/$bunfs/")) {
    if (requested) throw new Error("Claude Bridge currently requires the Node distribution of Apple Pi.");
    return undefined;
  }
  const jiti = createJiti(import.meta.url);
  const require = createRequire(import.meta.url);
  const entry = require.resolve("pi-claude-bridge/src/index.ts");
  const { bundledClaudeExecutable } = await jiti.import<{ bundledClaudeExecutable(this: void): string | undefined }>(
    "pi-claude-bridge/src/cc-child.ts",
  );
  const configPath = join(homedir(), ".pi", "agent", "claude-bridge.json");
  const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, "utf8")) : {};
  const executable = config.provider?.pathToClaudeCodeExecutable ?? bundledClaudeExecutable() ?? "claude";
  if (await loggedIn(executable)) return jiti.import<ExtensionFactory>(entry, { default: true });
  if (requested)
    throw new Error("Claude Bridge requires Claude Code authentication. Run claude auth login, then restart Apple Pi.");
  return undefined;
}

async function activateBridge(bridge: ExtensionFactory, registration: ExtensionAPI) {
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(homedir(), ".pi", "agent");
  try {
    await bridge(registration);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  }
}

export async function registerClaudeBridge(runtime: ModelRuntime, requested: boolean) {
  const bridge = await loadBridge(requested);
  if (!bridge) return undefined;
  // Activate exactly once on the shared runtime, not once per trajectory. Only forward lifecycle handlers;
  // Apple Pi retains its existing tool definitions and policies (including its Bash timeout semantics).
  const handlers = new Map<string, Array<(...args: any[]) => unknown>>();
  const registration = {
    on(event: string, handler: (...args: any[]) => unknown) {
      if (event === "tool_call") return () => {};
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {
        const index = list.indexOf(handler);
        if (index >= 0) list.splice(index, 1);
      };
    },
    registerProvider(name: string, config: ProviderConfig) {
      runtime.registerProvider(name, config);
    },
    getAllTools: () => [],
  };
  await activateBridge(bridge, registration as unknown as ExtensionAPI);
  if (!runtime.getProvider(CLAUDE_BRIDGE)) throw new Error("Claude Bridge did not register its provider.");
  const factory: ExtensionFactory = (pi) => {
    for (const [event, list] of handlers) {
      for (const handler of list)
        (pi.on as (event: string, handler: (...args: any[]) => unknown) => unknown)(event, handler);
    }
  };
  return factory;
}
