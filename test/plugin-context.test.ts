import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { installContext } from "../extensions/context.ts";

const text = (messages: Message[]) => JSON.stringify(messages);
const revisionType = "apple-pi.context.v1";
const noticeType = "apple-pi.context.notice.v1";

test("native editable context adopts a closed prefix and preserves tool tail, rejects invalid candidates, and resumes from native history", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-context-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const runtime = await ModelRuntime.create({ authPath: join(dir, "auth.json"), modelsPath: null, refreshOnCreate: false });
  runtime.registerNativeProvider(faux.provider);
  const manager = SessionManager.create(dir, dir);
  const file = manager.getSessionFile()!;
  const path = join(dirname(file), ".apple-pi-context", manager.getSessionId(), "context.json");
  const errors: unknown[] = [];
  async function open(sessionManager: SessionManager) {
    const resourceLoader = new DefaultResourceLoader({ cwd: dir, agentDir: dir, settingsManager, noExtensions: true, noSkills: true, noContextFiles: true, noPromptTemplates: true, noThemes: true, extensionFactories: [installContext] });
    await resourceLoader.reload();
    const { session } = await createAgentSession({ cwd: dir, agentDir: dir, model: faux.getModel(), modelRuntime: runtime, resourceLoader, settingsManager, sessionManager, tools: ["bash"] });
    await session.bindExtensions({ mode: "rpc", onError: error => errors.push(error) });
    return session;
  }
  let session = await open(manager);
  try {
    const requests: Message[][] = [];
    faux.setResponses([
      context => {
        requests.push(structuredClone(context.messages));
        return fauxAssistantMessage(fauxToolCall("bash", { command: "echo ORIGINAL_NOISE" }), { stopReason: "toolUse" });
      },
      context => {
        requests.push(structuredClone(context.messages));
        const draft = JSON.parse(readFileSync(path, "utf8"));
        draft.messages = [draft.messages[0], { role: "user", content: "EDITED_PREFIX", timestamp: 1 }];
        // Real native tool performs the edit after this provider callback.
        const command = `printf %s '${JSON.stringify(draft).replaceAll("'", "'\\''")}' > '${path}'`;
        return fauxAssistantMessage(fauxToolCall("bash", { command }), { stopReason: "toolUse" });
      },
      context => {
        requests.push(structuredClone(context.messages));
        return fauxAssistantMessage("done");
      },
    ]);
    await session.prompt("INITIAL_PROMPT");
    assert.equal(requests.length, 3);
    assert.match(text(requests[1]), /ORIGINAL_NOISE/);
    assert.equal(requests[2][1].role, "user");
    assert.equal(requests[2][1].content, "EDITED_PREFIX");
    assert.doesNotMatch(text(requests[2]), /ORIGINAL_NOISE|INITIAL_PROMPT/);
    assert.deepEqual(requests[2].map(m => m.role), ["system", "user", "assistant", "toolResult"]);
    assert.match(readFileSync(file, "utf8"), /ORIGINAL_NOISE/);
    assert.equal(manager.getBranch().filter(e => e.type === "custom" && e.customType === revisionType).length, 2);
    const accepted = JSON.parse(readFileSync(path, "utf8"));
    assert.match(JSON.stringify(accepted.messages), /EDITED_PREFIX/);
    assert.match(JSON.stringify(accepted.messages), /done/);

    // Reject malformed envelopes, an orphan tool result, and a symlink without
    // ever passing the bad draft or reverting to canonical conversation.
    const invalid = [
      "{broken",
      JSON.stringify({ ...accepted, baseLeafId: "stale", messages: [accepted.messages[0], { role: "user", content: "INVALID_DRAFT", timestamp: 1 }] }),
      JSON.stringify({ ...accepted, messages: [accepted.messages[0], { role: "toolResult", toolCallId: "x", toolName: "bash", content: [{ type: "text", text: "INVALID_DRAFT" }], isError: false, timestamp: 1 }] }),
    ];
    for (const [index, candidate] of invalid.entries()) {
      // Keep envelopes current except for the deliberately stale example.
      const latest = JSON.parse(readFileSync(path, "utf8"));
      writeFileSync(path, index === 2 ? JSON.stringify({ ...latest, messages: JSON.parse(candidate).messages }) : candidate);
      faux.setResponses([context => { requests.push(structuredClone(context.messages)); return fauxAssistantMessage("ok"); }]);
      await session.prompt(`NEXT_${index}`);
      assert.match(text(requests.at(-1)!), /EDITED_PREFIX/);
      assert.match(text(requests.at(-1)!), new RegExp(`NEXT_${index}`));
      assert.doesNotMatch(text(requests.at(-1)!), /ORIGINAL_NOISE|INVALID_DRAFT/);
    }
    const sentinel = join(dir, "sentinel");
    writeFileSync(sentinel, "DO_NOT_TOUCH");
    rmSync(path);
    symlinkSync(sentinel, path);
    faux.setResponses([context => { requests.push(structuredClone(context.messages)); return fauxAssistantMessage("ok"); }]);
    await session.prompt("AFTER_LINK");
    assert.equal(readFileSync(sentinel, "utf8"), "DO_NOT_TOUCH");
    assert.match(text(requests.at(-1)!), /EDITED_PREFIX/);
    assert.equal(manager.getBranch().filter(e => e.type === "custom" && e.customType === noticeType && (e.data as any)?.kind === "rejected").length, 4);

    // An unaccepted on-disk draft does not become durable merely by reopening.
    const draft = JSON.parse(readFileSync(path, "utf8"));
    draft.messages.push({ role: "user", content: "UNACCEPTED_DRAFT", timestamp: 1 });
    writeFileSync(path, JSON.stringify(draft));
    session.dispose();
    session = await open(SessionManager.open(file, dir));
    faux.setResponses([context => { requests.push(structuredClone(context.messages)); return fauxAssistantMessage("resumed"); }]);
    await session.prompt("RESUME_PROMPT");
    assert.match(text(requests.at(-1)!), /EDITED_PREFIX/);
    assert.match(text(requests.at(-1)!), /RESUME_PROMPT/);
    assert.doesNotMatch(text(requests.at(-1)!), /ORIGINAL_NOISE|UNACCEPTED_DRAFT/);
    // An edited projection that receives a deterministic provider error is
    // not sent again. The upstream adapter may enter faux with an aborted
    // signal, so assert that no private prior context reaches that callback.
    const poisoned = JSON.parse(readFileSync(path, "utf8"));
    poisoned.messages.push({ role: "user", content: "PROVIDER_POISON", timestamp: 1 });
    writeFileSync(path, JSON.stringify(poisoned));
    faux.setResponses([context => {
      assert.match(text(context.messages), /PROVIDER_POISON/);
      return fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid_request_error: unsupported message" });
    }]);
    await session.prompt("TEST_REFUSAL");
    faux.setResponses([(context, options) => {
      assert.equal(options?.signal?.aborted, true);
      assert.doesNotMatch(text(context.messages), /PROVIDER_POISON|ORIGINAL_NOISE|EDITED_PREFIX/);
      return fauxAssistantMessage("should abort");
    }]);
    await session.prompt("BLOCKED_PROMPT");
    const repair = JSON.parse(readFileSync(path, "utf8"));
    repair.messages = [repair.messages[0], { role: "user", content: "REPAIRED_PREFIX", timestamp: 1 }];
    writeFileSync(path, JSON.stringify(repair));
    faux.setResponses([context => { requests.push(structuredClone(context.messages)); return fauxAssistantMessage("repaired"); }]);
    await session.prompt("REPAIR_PROMPT");
    assert.match(text(requests.at(-1)!), /REPAIRED_PREFIX/);
    assert.match(text(requests.at(-1)!), /REPAIR_PROMPT/);
    assert.doesNotMatch(text(requests.at(-1)!), /PROVIDER_POISON/);
    assert.deepEqual(errors, []);
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
