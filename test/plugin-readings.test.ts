import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentSystemMessage, type Message } from "@earendil-works/pi-ai";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import applePi from "../extensions/apple-pi.ts";

const prefix = "Host readings at this inference (not a request):";

test("native readings prefix actual requests only, after editable context", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-readings-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const requests: Message[][] = [];
  faux.setResponses([
    context => {
      requests.push(structuredClone(context.messages));
      return fauxAssistantMessage(fauxToolCall("bash", { command: "echo example" }), { stopReason: "toolUse" });
    },
    context => {
      requests.push(structuredClone(context.messages));
      return fauxAssistantMessage("done");
    },
  ]);
  const modelRuntime = await ModelRuntime.create({ authPath: join(dir, "auth.json"), modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const sessionManager = SessionManager.create(dir, dir);
  const resourceLoader = new DefaultResourceLoader({ cwd: dir, agentDir: dir, settingsManager, noExtensions: true, noSkills: true, noContextFiles: true, noPromptTemplates: true, noThemes: true, extensionFactories: [applePi] });
  await resourceLoader.reload();
  const { session } = await createAgentSession({ cwd: dir, agentDir: dir, model: faux.getModel(), modelRuntime, resourceLoader, settingsManager, sessionManager, tools: ["bash"] });
  const errors: unknown[] = [];
  try {
    await session.bindExtensions({ mode: "rpc", onError: error => errors.push(error) });
    await session.prompt("Run the example.");
    assert.deepEqual(errors, []);
    assert.equal(requests.length, 2);
    const [first, second] = requests;
    assert.equal(first.at(-1)?.role, "user");
    assert.equal(second.at(-1)?.role, "toolResult");
    for (const [index, messages] of requests.entries()) {
      const content = messages.at(-1)?.content;
      assert.ok(Array.isArray(content));
      assert.ok(content[0].type === "text" && content[0].text.startsWith(prefix));
      assert.match(content[0].text, new RegExp(`request hook ${index + 1};`));
      assert.match(content[0].text, /projected tokens estimate \d+\/\d+/);
      assert.ok(JSON.stringify(messages).split(prefix).length === 2, "readings appear just once per request");
    }
    assert.match(JSON.stringify(first), /You are an agent in a local Apple Pi session/);
    const system = getCurrentSystemMessage(first);
    assert.ok(system?.role === "system");
    const path = /Your working context is (.+?context\.json)\./.exec(system.sections?.preamble ?? "")?.[1];
    assert.ok(path, "the preamble names the editable stack");
    assert.ok(!readFileSync(path, "utf8").includes(prefix));
    assert.ok(!readFileSync(sessionManager.getSessionFile()!, "utf8").includes(prefix));
    assert.match(JSON.stringify(second), /example/);
    const secondText = (second.at(-1)?.content as { type: string; text: string }[])[0].text;
    const usage = /observed since load input (\d+), output (\d+), cache read (\d+), cache write (\d+)/.exec(secondText);
    assert.ok(usage && usage.slice(1).some(value => Number(value) > 0), "observed usage is included after the first response");
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
