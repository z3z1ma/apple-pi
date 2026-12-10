import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentSystemMessage,
  type Message,
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import applePi from "../extensions/apple-pi.ts";

const prefix = "Host readings at this inference (not a request):";

function assertRequestReadings(requests: Message[][]) {
  for (const [index, messages] of requests.entries()) {
    const content = messages.at(-1)?.content;
    assert.ok(Array.isArray(content));
    const first = content[0];
    assert.ok(first?.type === "text" && first.text.startsWith(prefix));
    assert.match(
      first.text,
      new RegExp(`inference ${index + 1} \\(request-hook attempt\\), completed inferences ${index};`),
    );
    assert.match(first.text, /projected tokens estimate \d+\/\d+/);
    assert.ok(JSON.stringify(messages).split(prefix).length === 2, "readings appear just once per request");
  }
}

function assertObservedUsage(second: Message[]) {
  assert.match(JSON.stringify(second), /example/);
  const last = second.at(-1);
  assert.ok(last);
  const content = last.content;
  assert.ok(Array.isArray(content));
  const reading = content[0];
  assert.ok(reading?.type === "text");
  const secondText = reading.text;
  const usage = /observed since load input (\d+), output (\d+), cache read (\d+), cache write (\d+)/.exec(secondText);
  assert.ok(
    usage && usage.slice(1).some((value) => Number(value) > 0),
    "observed usage is included after the first response",
  );
}

function assertEditableContext(first: Message[], sessionManager: SessionManager) {
  assert.match(JSON.stringify(first), /You are an agent in a local Apple Pi session/);
  const system = getCurrentSystemMessage(first);
  assert.ok(system?.role === "system");
  assert.match(
    system.sections?.preamble ?? "",
    /Tasks give substantial, persistent, or collaborative work a durable home/,
  );
  assert.match(system.sections?.preamble ?? "", /Look for opportunities to work concurrently/);
  const path = /Your working context is (.+?context\.json)\./.exec(system.sections?.preamble ?? "")?.[1];
  assert.ok(path, "the preamble names the editable stack");
  assert.ok(!readFileSync(path, "utf8").includes(prefix));
  assert.ok(!readFileSync(sessionManager.getSessionFile()!, "utf8").includes(prefix));
}

test("native readings prefix actual requests only, after editable context", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-readings-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const requests: Message[][] = [];
  faux.setResponses([
    (context) => {
      requests.push(structuredClone(context.messages));
      return fauxAssistantMessage(fauxToolCall("bash", { command: "echo example" }), { stopReason: "toolUse" });
    },
    (context) => {
      requests.push(structuredClone(context.messages));
      return fauxAssistantMessage("done");
    },
  ]);
  const modelRuntime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const sessionManager = SessionManager.create(dir, dir);
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [applePi],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model: faux.getModel(),
    modelRuntime,
    resourceLoader,
    settingsManager,
    sessionManager,
    tools: ["bash"],
  });
  const errors: unknown[] = [];
  try {
    await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error) });
    await session.prompt("Run the example.");
    assert.deepEqual(errors, []);
    assert.equal(requests.length, 2);
    const [first, second] = requests;
    assert.ok(first && second);
    assert.equal(first.at(-1)?.role, "user");
    assert.equal(second.at(-1)?.role, "toolResult");
    assertRequestReadings(requests);
    assertEditableContext(first, sessionManager);
    assertObservedUsage(second);
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readings exclude inherited fork history and include tool and standalone usage", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-readings-usage-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  faux.setResponses([() => fauxAssistantMessage("done")]);
  const modelRuntime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const sessionManager = SessionManager.create(dir, dir);
  const usage = (input: number, output: number, total: number) => ({
    input,
    output,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: input + output,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
  });
  const recordExchange = (id: string, tokens: ReturnType<typeof usage>) => {
    const call = fauxToolCall("bash", { command: "true" }, { id });
    sessionManager.appendMessage({ ...fauxAssistantMessage(call, { stopReason: "toolUse" }), usage: tokens });
    sessionManager.appendMessage({
      role: "toolResult",
      toolCallId: id,
      toolName: "bash",
      content: [{ type: "text", text: "ok" }],
      isError: false,
      timestamp: Date.now(),
      usage: tokens,
    });
  };
  // These entries exist at session_start, exactly like copied fork ancestry.
  recordExchange("inherited", usage(100, 10, 2));
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [applePi],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model: faux.getModel(),
    modelRuntime,
    resourceLoader,
    settingsManager,
    sessionManager,
    tools: ["bash"],
  });
  let request: Message[] = [];
  faux.setResponses([
    (context) => {
      request = structuredClone(context.messages);
      return fauxAssistantMessage("done");
    },
  ]);
  try {
    await session.bindExtensions({ mode: "rpc" });
    // Usage recorded after load belongs to this session, including tool spend.
    recordExchange("fresh", usage(7, 3, 0.7));
    sessionManager.appendUsage("test", "faux", "faux-1", usage(5, 2, 0.3));
    await session.prompt("Report readings.");
    const content = request.at(-1)?.content;
    assert.ok(Array.isArray(content));
    const first = content[0];
    assert.ok(first?.type === "text");
    const reading = first.text;
    assert.match(reading, /inference 1 \(request-hook attempt\), completed inferences 1;/);
    assert.match(reading, /observed since load input 19, output 8, cache read 0, cache write 0, cost \$1\.7000/);
    assert.doesNotMatch(reading, /input 219|cost \$5\.7000/);
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("diagnostics distinguish recorded quiet messages, peer wakes and no-tool candidates without waking peers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-diagnostics-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const modelRuntime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const sessionManager = SessionManager.create(dir, dir);
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [applePi],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model: faux.getModel(),
    modelRuntime,
    resourceLoader,
    settingsManager,
    sessionManager,
    tools: ["diagnostics", "create_task"],
  });
  const errors: unknown[] = [];
  const deliveries = (id: string, quiet: boolean) => ({
    customType: "apple-pi.message",
    content: `From: Peer\n${id}`,
    display: true,
    details: { from: "Peer", id, quiet },
  });
  try {
    await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error) });
    let requests = 0;
    faux.setResponses([
      () => {
        requests++;
        return fauxAssistantMessage("acknowledged");
      },
    ]);
    await session.sendCustomMessage(deliveries("quiet", true), { triggerTurn: false });
    assert.equal(requests, 0);
    await session.sendCustomMessage(deliveries("wake", false), { triggerTurn: true });
    assert.equal(requests, 1);
    faux.setResponses([
      () =>
        fauxAssistantMessage(fauxToolCall("create_task", { title: "Diagnostic milestone" }), { stopReason: "toolUse" }),
      () => fauxAssistantMessage("made task"),
    ]);
    await session.sendCustomMessage(deliveries("wake-with-tool", false), { triggerTurn: true });
    let reading: Record<string, unknown> | undefined;
    faux.setResponses([
      () => fauxAssistantMessage(fauxToolCall("diagnostics", {}), { stopReason: "toolUse" }),
      (ctx) => {
        const message = ctx.messages.at(-1);
        assert.equal(message?.role, "toolResult");
        const block = message.content.findLast((block) => block.type === "text");
        assert.ok(block?.type === "text");
        reading = JSON.parse(block.text);
        return fauxAssistantMessage("reviewed");
      },
    ]);
    await session.prompt("Inspect performance diagnostics");
    assert.equal(reading?.peerWakeRuns, 2);
    assert.equal(reading?.peerWakeNoToolRuns, 1);
    assert.equal(reading?.settledRuns, 2);
    assert.equal(reading?.sessionId, sessionManager.getSessionId());
    assert.equal(typeof reading?.acceptedContextRevision, "string");
    assert.match(JSON.stringify(reading?.taskMilestones), /Diagnostic milestone/);
    assert.deepEqual(errors, []);
    const records = sessionManager
      .getBranch()
      .filter((entry) => entry.type === "custom" && entry.customType === "apple-pi.diagnostic.run.v1");
    assert.equal(records.length, 3);
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
