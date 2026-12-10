import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { recoverCrashedHosts } from "./checkpoint.ts";
import { viewReference } from "./instruments/reference.ts";
import { openStore } from "./store.ts";

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// What an agent reads to call the host's HTTP API from a script and to extend the host with operations and services.
const hostReference = (stateDir: string) => `# Host

Scripts you write can call the host's operations as you, your tools except bash, monitor and terminal among them, through its HTTP API: POST an operation's JSON parameters to $APPLE_PI_URL/api/ops/<operation> with the header "Authorization: Bearer $APPLE_PI_TOKEN". The result text comes back with status 200; a refusal comes back as text with an error status, so curl --fail-with-body prints it and exits non-zero:

curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" -d '{"query": "SELECT name FROM trajectories"}' "$APPLE_PI_URL/api/ops/introspect"

Add the header "Accept: application/json" for structured operation results (including the recorded ref when one is returned). For introspect this gives the complete columns and rows directly, without model-facing truncation, even for a trajectory token. SQLite integers beyond the JSON safe-integer range are returned as {"integer":"<decimal>"}, blobs as {"blob":"<base64>"}, and infinities as {"real":"Infinity"} or {"real":"-Infinity"}.

GET $APPLE_PI_URL/api/ops, with the same header, lists every operation with its meaning and parameters: the tools except bash, monitor and terminal, and retire and stop, which are not tools. GET $APPLE_PI_URL/api/ops?q=<word> lists the operations whose name or description has the word, those agents made included.

## operations/ and services/

Each is a folder in three homes: your stack's directory, owned by you; a task directory, owned by the task's creator; ${join(stateDir, "shared")}, owned by the workspace, which outlives every agent. The extensions table lists what agents made.

An executable file in operations/ is an operation named by its file name without suffix: lower-case letters, digits and hyphens, not a host operation's name, one file per name. Anyone calls it with POST /api/ops/<name>. It runs as its owner in the directory that holds operations/: the JSON is its stdin, APPLE_PI_CALLER names the caller or human, stdout is the result, a non-zero exit is the error with the end of stderr, and a last line "Recorded <reference>." names the record it made. Its description is the first comment line after #!.

A monitor defaults to wake:exit: stdout and stderr remain in its command log files; only completion wakes you. For progress notifications use wake:event and print complete newline-terminated JSON objects with a nonempty string event field (at most 50KB each); ordinary log lines, oversized or incomplete events, and stderr do not wake you. Use wake:lines for legacy stdout line-steering. All modes wake on completion.

An executable file in services/ runs as its owner while the host runs and its owner is not stopped; once it ends, it starts again when its file changes or the host starts. Each line it prints wakes its owner, if an agent, as a monitor with wake:lines does; a shared service wakes nobody. A service waits for the human to start it after a crash or a restore, after the human cancels it, and, if shared, after the human stops all work or when the host never ran its revision.
`;

export async function initializeStore(stateDir: string) {
  const store = openStore(join(stateDir, "workspace.db"));
  let claimed;
  try {
    claimed = store.claimHost(
      { id: randomUUID(), hostname: hostname(), pid: process.pid, state_dir: stateDir },
      (pid) => pid !== process.pid && processAlive(pid),
    );
  } catch (error) {
    store.close();
    throw error;
  }
  const { identity } = claimed;
  await recoverCrashedHosts(store, claimed.crashed);
  store.idleTrajectories();
  return { store, identity };
}

export async function initializeModels(stateDir: string, modelRuntime: ModelRuntime) {
  // The models this host can use: those in Pi's catalog whose provider has a credential, with prices in USD per million tokens.
  const modelsFile = join(stateDir, "models.tsv");
  const usable = (
    await Promise.all(modelRuntime.getProviders().map((provider) => modelRuntime.getAvailable(provider.id)))
  ).flat();
  const models = usable.map((m) => ({
    model: `${m.provider}/${m.id}`,
    context_window: m.contextWindow,
    input_price: m.cost?.input ?? null,
    output_price: m.cost?.output ?? null,
  }));
  const modelRows = models.map((m) =>
    [m.model, m.context_window, m.input_price ?? "", m.output_price ?? ""].join("\t"),
  );
  writeFileSync(modelsFile, ["model\tcontext_window\tinput_price\toutput_price", ...modelRows, ""].join("\n"));
  return { modelsFile, usable, models };
}

export function writeReferences(stateDir: string) {
  const viewsFile = join(stateDir, "reference", "views.md");
  mkdirSync(join(stateDir, "reference", "views"), { recursive: true });
  for (const [name, text] of Object.entries(viewReference(stateDir))) {
    writeFileSync(join(stateDir, name), text);
    // Where earlier hosts wrote the reference, beside the views agents make.
    rmSync(join(stateDir, name.slice("reference/".length)), { force: true });
  }
  const hostFile = join(stateDir, "reference", "host.md");
  writeFileSync(hostFile, hostReference(stateDir));
  if (existsSync(join(stateDir, "views")) && !readdirSync(join(stateDir, "views")).length)
    rmSync(join(stateDir, "views"), { recursive: true });
  return { viewsFile, hostFile };
}
