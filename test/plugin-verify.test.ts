import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type JsonObject,
  type Message,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionAPI,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { useInstalledEngines } from "../src/verify.ts";
import { installVerify } from "../extensions/verify.ts";
import type { Group } from "../extensions/peers.ts";

useInstalledEngines();
const fixtures = join(import.meta.dirname, "fixtures", "verify");
const runs = (command: string, args: string[]) => spawnSync(command, args, { stdio: "ignore" }).status === 0;
const missing = {
  tlc:
    existsSync(process.env.TLA2TOOLS_JAR!) && runs("java", ["-version"]) ? false : "TLC needs java and TLA2TOOLS_JAR",
  apalache: runs("apalache-mc", ["version"]) ? false : "apalache-mc is not on PATH",
  alloy: existsSync(process.env.ALLOY_JAR!) && runs("java", ["-version"]) ? false : "Alloy needs java and ALLOY_JAR",
  lean: runs("lean", ["--version"]) ? false : "lean is not on PATH",
};

const textOf = (message: Message | undefined) =>
  message && typeof message.content !== "string"
    ? message.content.map((block) => ("text" in block ? block.text : "")).join("")
    : "";

async function until<T>(check: () => T | undefined | false, what: string, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function liveGroup(cwd: string) {
  return () => ({ group: { cwd, closed: false } as Group, name: "main" });
}

async function nativeSession(dir: string, faux: ReturnType<typeof fauxProvider>) {
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const modelRuntime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [(pi) => installVerify(pi, liveGroup(fixtures))],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model: faux.getModel(),
    modelRuntime,
    resourceLoader,
    settingsManager,
    sessionManager: SessionManager.create(dir, dir),
    tools: ["bash", "verify"],
  });
  return session;
}

/** Exercise the registered tool through Pi's native provider, validation and tool-result path. */
async function verifyThroughNative(calls: JsonObject[]) {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-native-verify-"));
  const faux = fauxProvider();
  const requests: Message[][] = [];
  faux.setResponses([
    ...calls.map((args) => (context: { messages: Message[] }) => {
      requests.push(structuredClone(context.messages));
      return fauxAssistantMessage(fauxToolCall("verify", args), { stopReason: "toolUse" });
    }),
    (context: { messages: Message[] }) => {
      requests.push(structuredClone(context.messages));
      return fauxAssistantMessage("done");
    },
  ]);
  const session = await nativeSession(dir, faux);
  const errors: unknown[] = [];
  try {
    await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error) });
    await session.prompt("Check the local formal models.");
    assert.equal(requests.length, calls.length + 1);
    assert.deepEqual(errors, []);
    return requests.slice(1).map((request) => {
      const result = request.at(-1) as ToolResultMessage;
      assert.equal(result.role, "toolResult");
      assert.equal(result.toolName, "verify");
      const text = textOf(result);
      return { isError: result.isError, text, json: () => JSON.parse(text) };
    });
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("native verify checks benign TLC models and retains a violation trace", { skip: missing.tlc }, async () => {
  const [pass, violation, foreign] = await verifyThroughNative([
    { path: "Counter.tla", engine: { tlc: {} } },
    { path: "Counter.tla", engine: { tlc: { config: "CounterSmall.cfg" } } },
    { path: "Counter.tla", engine: { tlc: { length: 5 } } },
  ]);
  assert.ok(pass && violation && foreign);
  assert.equal(pass.json().verdict, "no_violation");
  assert.equal(pass.json().exhaustive, true);
  assert.deepEqual(pass.json().states, { generated: 6, distinct: 6, leftOnQueue: 0 });
  assert.equal(violation.json().verdict, "violation");
  assert.equal(violation.json().violation, "safety");
  assert.match(violation.json().trace.at(-1), /x = 3$/);
  assert.equal(foreign.isError, true);
  assert.match(foreign.text, /engine\.tlc\.length: unknown field/);
});

test(
  "native verify checks a bounded Apalache model without confusing its bound with a proof",
  { skip: missing.apalache },
  async () => {
    const [pass, violation] = await verifyThroughNative([
      { path: "Counter.tla", engine: { apalache: { cinit: "CInit", length: 4, inv: ["Bounded"] } } },
      { path: "Counter.tla", engine: { apalache: { cinit: "CInit", length: 5, inv: ["Small"] } } },
    ]);
    assert.ok(pass && violation);
    assert.equal(pass.json().verdict, "no_violation_up_to_length");
    assert.match(pass.json().meaning, /at most 4 steps/);
    assert.equal(violation.json().verdict, "violation");
    assert.deepEqual(
      violation.json().trace.map((state: any) => state.x["#bigint"]),
      ["0", "1", "2", "3"],
    );
  },
);

test("native verify returns Alloy's per-command scoped outcomes", { skip: missing.alloy }, async () => {
  const [result] = await verifyThroughNative([{ path: "list.als", engine: { alloy: {} } }]);
  assert.ok(result);
  assert.equal(result.json().verdict, "completed");
  assert.deepEqual(
    result.json().commands.map((command: any) => [command.name, command.outcome]),
    [
      ["cycle", "unsatisfiable_within_scope"],
      ["noSelfLoop", "no_counterexample_within_scope"],
    ],
  );
});

test("native verify audits Lean proofs and does not call a sorry complete", { skip: missing.lean }, async () => {
  const [proved, incomplete] = await verifyThroughNative([
    { path: "proofs.lean", engine: { lean: { theorems: ["add_zero'", "em'"] } } },
    { path: "proofs.lean", engine: { lean: { theorems: ["holey"] } } },
  ]);
  assert.ok(proved && incomplete);
  assert.equal(proved.json().verdict, "proved");
  assert.deepEqual(proved.json().axioms, { "add_zero'": [], "em'": ["propext", "Classical.choice", "Quot.sound"] });
  assert.equal(incomplete.json().verdict, "incomplete");
  assert.deepEqual(incomplete.json().axioms, { holey: ["sorryAx"] });
});

test("installVerify refuses a stale group and an already-cancelled call before touching a model", async () => {
  let definition: ToolDefinition | undefined;
  const pi = {
    registerTool: (tool: ToolDefinition) => {
      definition = tool;
    },
  } as unknown as ExtensionAPI;
  installVerify(pi, () => undefined);
  assert.equal(definition?.name, "verify");
  const params = { path: "proofs.lean", engine: { lean: { theorems: ["add_zero'"] } } };
  await assert.rejects(
    definition!.execute("call", params, undefined, undefined, {} as never),
    /No live Apple Pi peer group/,
  );

  const cancelled = new AbortController();
  cancelled.abort();
  installVerify(pi, liveGroup(fixtures));
  await assert.rejects(definition!.execute("call", params, cancelled.signal, undefined, {} as never), (error) => {
    assert.equal((error as Error).name, "AbortError");
    return true;
  });
});

test("Pi cancellation kills the running native engine and produces no follow-up inference", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-native-verify-abort-"));
  const bin = join(dir, "bin");
  const pidPath = join(dir, "engine.pid");
  const script = join(bin, "lean");
  mkdirSync(bin);
  writeFileSync(
    script,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 'Lean (version 4.test)'; exit 0; fi\necho $$ > '${pidPath}'\nexec sleep 306\n`,
    { mode: 0o755 },
  );
  const faux = fauxProvider();
  const requests: Message[][] = [];
  faux.setResponses([
    (context) => {
      requests.push(structuredClone(context.messages));
      return fauxAssistantMessage(
        fauxToolCall("verify", { path: "proofs.lean", engine: { lean: { theorems: ["add_zero'"] } } }),
        { stopReason: "toolUse" },
      );
    },
    (context) => {
      requests.push(structuredClone(context.messages));
      return fauxAssistantMessage("must not run");
    },
  ]);
  const session: AgentSession = await nativeSession(dir, faux);
  const path = process.env.PATH;
  let engine = 0;
  try {
    await session.bindExtensions({ mode: "rpc" });
    // Installation has already discovered the bundled engines; this fake now comes first.
    process.env.PATH = `${bin}:${path}`;
    const prompting = session.prompt("Start a check that I will cancel.");
    engine = await until(() => existsSync(pidPath) && Number(readFileSync(pidPath, "utf8")), "the fake Lean engine");
    await session.abort();
    await prompting;
    await until(() => {
      try {
        process.kill(engine, 0);
        return false;
      } catch {
        return true;
      }
    }, "the engine process to die");
    assert.equal(requests.length, 1, "cancellation does not ask the model for another turn");
  } finally {
    process.env.PATH = path;
    session.dispose();
    if (engine) {
      try {
        process.kill(-engine, "SIGKILL");
      } catch {
        /* already dead */
      }
      try {
        process.kill(engine, "SIGKILL");
      } catch {
        /* already dead */
      }
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
