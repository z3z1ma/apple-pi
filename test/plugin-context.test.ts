import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentSystemMessage,
  type Context,
  type Message,
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { installContext } from "../extensions/context.ts";
import { createApplePi } from "../extensions/apple-pi.ts";

const text = (messages: Message[]) => JSON.stringify(messages);
const revisionType = "apple-pi.context.v1";
const noticeType = "apple-pi.context.notice.v1";

test("native editable context adopts a closed prefix and preserves tool tail, rejects invalid candidates, and resumes from native history", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-context-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const runtime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  runtime.registerNativeProvider(faux.provider);
  const manager = SessionManager.create(dir, dir);
  const file = manager.getSessionFile()!;
  const path = join(dirname(file), ".apple-pi-context", manager.getSessionId(), "context.json");
  const errors: unknown[] = [];
  async function open(sessionManager: SessionManager) {
    const resourceLoader = new DefaultResourceLoader({
      cwd: dir,
      agentDir: dir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noContextFiles: true,
      noPromptTemplates: true,
      noThemes: true,
      extensionFactories: [installContext],
    });
    await resourceLoader.reload();
    const { session } = await createAgentSession({
      cwd: dir,
      agentDir: dir,
      model: faux.getModel(),
      modelRuntime: runtime,
      resourceLoader,
      settingsManager,
      sessionManager,
      tools: ["bash"],
    });
    await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error) });
    return session;
  }
  let session = await open(manager);
  try {
    const requests: Message[][] = [];
    faux.setResponses([
      (context) => {
        requests.push(structuredClone(context.messages));
        return fauxAssistantMessage(fauxToolCall("bash", { command: "echo ORIGINAL_NOISE" }), {
          stopReason: "toolUse",
        });
      },
      (context) => {
        requests.push(structuredClone(context.messages));
        const draft = JSON.parse(readFileSync(path, "utf8"));
        draft.messages = [draft.messages[0], { role: "user", content: "EDITED_PREFIX", timestamp: 1 }];
        // Real native tool performs the edit after this provider callback.
        const command = `printf %s '${JSON.stringify(draft).replaceAll("'", "'\\''")}' > '${path}'`;
        return fauxAssistantMessage(fauxToolCall("bash", { command }), { stopReason: "toolUse" });
      },
      (context) => {
        requests.push(structuredClone(context.messages));
        return fauxAssistantMessage("done");
      },
    ]);
    await session.prompt("INITIAL_PROMPT");
    assert.equal(requests.length, 3);
    const [, second, third] = requests;
    assert.ok(second);
    assert.ok(third);
    const edited = third[1];
    assert.ok(edited);
    assert.match(text(second), /ORIGINAL_NOISE/);
    assert.equal(edited.role, "user");
    assert.equal(edited.content, "EDITED_PREFIX");
    assert.doesNotMatch(text(third), /ORIGINAL_NOISE|INITIAL_PROMPT/);
    assert.deepEqual(
      third.map((m) => m.role),
      ["system", "user", "assistant", "toolResult"],
    );
    assert.match(readFileSync(file, "utf8"), /ORIGINAL_NOISE/);
    assert.equal(manager.getBranch().filter((e) => e.type === "custom" && e.customType === revisionType).length, 2);
    const accepted = JSON.parse(readFileSync(path, "utf8"));
    assert.match(JSON.stringify(accepted.messages), /EDITED_PREFIX/);
    assert.match(JSON.stringify(accepted.messages), /done/);

    // Reject malformed envelopes, an orphan tool result, and a symlink without
    // ever passing the bad draft or reverting to canonical conversation.
    const invalid = [
      "{broken",
      JSON.stringify({
        ...accepted,
        baseLeafId: "stale",
        messages: [accepted.messages[0], { role: "user", content: "INVALID_DRAFT", timestamp: 1 }],
      }),
      JSON.stringify({
        ...accepted,
        messages: [
          accepted.messages[0],
          {
            role: "toolResult",
            toolCallId: "x",
            toolName: "bash",
            content: [{ type: "text", text: "INVALID_DRAFT" }],
            isError: false,
            timestamp: 1,
          },
        ],
      }),
    ];
    for (const [index, candidate] of invalid.entries()) {
      // Keep envelopes current except for the deliberately stale example.
      const latest = JSON.parse(readFileSync(path, "utf8"));
      writeFileSync(
        path,
        index === 2 ? JSON.stringify({ ...latest, messages: JSON.parse(candidate).messages }) : candidate,
      );
      faux.setResponses([
        (context) => {
          requests.push(structuredClone(context.messages));
          return fauxAssistantMessage("ok");
        },
      ]);
      await session.prompt(`NEXT_${index}`);
      assert.match(text(requests.at(-1)!), /EDITED_PREFIX/);
      assert.match(text(requests.at(-1)!), new RegExp(`NEXT_${index}`));
      assert.doesNotMatch(text(requests.at(-1)!), /ORIGINAL_NOISE|INVALID_DRAFT/);
    }
    const sentinel = join(dir, "sentinel");
    writeFileSync(sentinel, "DO_NOT_TOUCH");
    rmSync(path);
    symlinkSync(sentinel, path);
    faux.setResponses([
      (context) => {
        requests.push(structuredClone(context.messages));
        return fauxAssistantMessage("ok");
      },
    ]);
    await session.prompt("AFTER_LINK");
    assert.equal(readFileSync(sentinel, "utf8"), "DO_NOT_TOUCH");
    assert.match(text(requests.at(-1)!), /EDITED_PREFIX/);
    assert.equal(
      manager
        .getBranch()
        .filter((e) => e.type === "custom" && e.customType === noticeType && (e.data as any)?.kind === "rejected")
        .length,
      4,
    );

    // An unaccepted on-disk draft does not become durable merely by reopening.
    const draft = JSON.parse(readFileSync(path, "utf8"));
    draft.messages.push({ role: "user", content: "UNACCEPTED_DRAFT", timestamp: 1 });
    writeFileSync(path, JSON.stringify(draft));
    session.dispose();
    session = await open(SessionManager.open(file, dir));
    faux.setResponses([
      (context) => {
        requests.push(structuredClone(context.messages));
        return fauxAssistantMessage("resumed");
      },
    ]);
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
    faux.setResponses([
      (context) => {
        assert.match(text(context.messages), /PROVIDER_POISON/);
        return fauxAssistantMessage("", {
          stopReason: "error",
          errorMessage: "invalid_request_error: unsupported message",
        });
      },
    ]);
    await session.prompt("TEST_REFUSAL");
    faux.setResponses([
      (context, options) => {
        assert.equal(options?.signal?.aborted, true);
        assert.doesNotMatch(text(context.messages), /PROVIDER_POISON|ORIGINAL_NOISE|EDITED_PREFIX/);
        return fauxAssistantMessage("should abort");
      },
    ]);
    await session.prompt("BLOCKED_PROMPT");
    const repair = JSON.parse(readFileSync(path, "utf8"));
    repair.messages = [repair.messages[0], { role: "user", content: "REPAIRED_PREFIX", timestamp: 1 }];
    writeFileSync(path, JSON.stringify(repair));
    faux.setResponses([
      (context) => {
        requests.push(structuredClone(context.messages));
        return fauxAssistantMessage("repaired");
      },
    ]);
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

test("an existing compacted native session bootstraps from its canonical projection", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-context-compacted-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const runtime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  runtime.registerNativeProvider(faux.provider);
  const manager = SessionManager.create(dir, dir);
  manager.appendMessage({ role: "user", content: "PRE_COMPACTION_SECRET", timestamp: 1 });
  const kept = manager.appendMessage(fauxAssistantMessage("KEPT_ASSISTANT"));
  manager.appendCompaction("CANONICAL_COMPACTION_SUMMARY", kept, 123);
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [installContext],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model: faux.getModel(),
    modelRuntime: runtime,
    resourceLoader,
    settingsManager,
    sessionManager: manager,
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
    await session.prompt("POST_COMPACTION_PROMPT");
    assert.match(text(request), /CANONICAL_COMPACTION_SUMMARY/);
    assert.match(text(request), /KEPT_ASSISTANT/);
    assert.match(text(request), /POST_COMPACTION_PROMPT/);
    assert.doesNotMatch(text(request), /PRE_COMPACTION_SECRET/);
    assert.match(
      readFileSync(manager.getSessionFile()!, "utf8"),
      /PRE_COMPACTION_SECRET/,
      "native history is not rewritten",
    );
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("owned context visibly refuses native compaction and tree/fork navigation and stops cache warming", () => {
  const handlers = new Map<string, (event: never, ctx: ExtensionContext) => unknown>();
  const notices: string[] = [];
  const pi = {
    registerTool: () => {},
    getSettings: () => ({ compaction: { enabled: false }, cacheWarming: "off" }),
    on: (event: string, handler: (event: never, ctx: ExtensionContext) => unknown) => {
      handlers.set(event, handler);
      return () => {};
    },
  } as unknown as ExtensionAPI;
  const ctx = {
    mode: "tui",
    hasUI: true,
    sessionManager: { getSessionFile: () => "/tmp/native.jsonl" },
    ui: { notify: (message: string) => notices.push(message) },
  } as unknown as ExtensionContext;
  installContext(pi);
  for (const event of ["session_before_compact", "session_before_tree", "session_before_fork"] as const) {
    assert.deepEqual(handlers.get(event)!({} as never, ctx), { cancel: true });
  }
  assert.deepEqual(handlers.get("cache_warming_decision")!({} as never, ctx), { action: "stop" });
  assert.equal(notices.length, 3);
  assert.ok(notices.every((message) => message.startsWith("Apple Pi context:")));
});

test("an unexpected native edit to an owned prefix fails closed instead of mixing projections", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-context-recovery-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const runtime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  runtime.registerNativeProvider(faux.provider);
  const manager = SessionManager.create(dir, dir);
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [installContext],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model: faux.getModel(),
    modelRuntime: runtime,
    resourceLoader,
    settingsManager,
    sessionManager: manager,
    tools: ["bash"],
  });
  const notices: string[] = [];
  let abortedRequest: Message[] | undefined;
  try {
    await session.bindExtensions({
      mode: "rpc",
      uiContext: { notify: (message: string) => notices.push(message) } as never,
    });
    faux.setResponses([() => fauxAssistantMessage("accepted")]);
    await session.prompt("ORIGINAL_ACCEPTED");
    const target = manager.getBranch().find((entry) => entry.type === "message" && entry.message.role === "user")!;
    manager.appendContextEdit(target.id, { content: "UNEXPECTED_NATIVE_REWRITE" });
    faux.setResponses([
      (context, options) => {
        assert.equal(options?.signal?.aborted, true);
        abortedRequest = structuredClone(context.messages);
        return fauxAssistantMessage("must not run");
      },
    ]);
    await session.prompt("MUST_NOT_DISPATCH_ACCEPTED_HISTORY");
    assert.equal(abortedRequest, undefined, "the invalid mixed projection never reaches the provider");
    assert.ok(notices.some((message) => /Unexpected native recovery edit to owned prefix/.test(message)));
    assert.match(
      readFileSync(manager.getSessionFile()!, "utf8"),
      /UNEXPECTED_NATIVE_REWRITE/,
      "the native recovery record remains inspectable",
    );
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a tool fork rebinds the accepted context and the child edits independently", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-context-fork-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const runtime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  runtime.registerNativeProvider(faux.provider);
  const manager = SessionManager.create(dir, dir);
  const parentPath = join(
    dirname(manager.getSessionFile()!),
    ".apple-pi-context",
    manager.getSessionId(),
    "context.json",
  );
  const requests: { agent: string; messages: Message[] }[] = [];
  let childPath: string | undefined;
  const edit = (path: string, replacement: string) => {
    const draft = JSON.parse(readFileSync(path, "utf8"));
    draft.messages = [draft.messages[0], { role: "user", content: replacement, timestamp: 1 }];
    return `printf %s '${JSON.stringify(draft).replaceAll("'", "'\\''")}' > '${path}'`;
  };
  function parentResponse(prior: number) {
    if (prior === 1)
      return fauxAssistantMessage(fauxToolCall("bash", { command: edit(parentPath, "EDITED_PARENT_PREFIX") }), {
        stopReason: "toolUse",
      });
    if (prior === 2)
      return fauxAssistantMessage(fauxToolCall("fork", { name: "Child", message: "CHILD_FIRST" }), {
        stopReason: "toolUse",
      });
    return fauxAssistantMessage("PARENT_DONE");
  }
  function childResponse(prior: number, system: ReturnType<typeof getCurrentSystemMessage>) {
    if (prior === 1) {
      childPath = /Your working context is (.+?context\.json)\./.exec(system?.sections?.preamble ?? "")?.[1];
      assert.ok(childPath, "the child receives its own context path");
      return fauxAssistantMessage(fauxToolCall("bash", { command: edit(childPath, "CHILD_EDITED") }), {
        stopReason: "toolUse",
      });
    }
    return fauxAssistantMessage("CHILD_DONE");
  }
  faux.setResponses(
    Array.from({ length: 20 }, () => (context: Context) => {
      const messages = context.messages as Message[];
      const system = getCurrentSystemMessage(messages);
      const agent = /Your name is (\w+)\./.exec(JSON.stringify(system?.sections ?? ""))?.[1] ?? "main";
      requests.push({ agent, messages: structuredClone(messages) });
      const prior = requests.filter((request) => request.agent === agent).length;
      if (agent === "main") return parentResponse(prior);
      return childResponse(prior, system);
    }),
  );
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [createApplePi({ modelRuntime: runtime, agentDir: dir })],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model: faux.getModel(),
    modelRuntime: runtime,
    resourceLoader,
    settingsManager,
    sessionManager: manager,
    tools: ["bash", "start", "fork", "send", "peers"],
  });
  const errors: unknown[] = [];
  try {
    await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error) });
    await session.prompt("ORIGINAL_PARENT");
    const deadline = Date.now() + 5000;
    while ((requests.filter((request) => request.agent === "Child").length < 2 || !childPath) && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(requests.filter((request) => request.agent === "Child").length, 2);
    assert.ok(childPath);
    const childFirst = requests.find((request) => request.agent === "Child")!.messages;
    assert.match(text(childFirst), /EDITED_PARENT_PREFIX/);
    assert.match(text(childFirst), /CHILD_FIRST/);
    assert.doesNotMatch(text(childFirst), /ORIGINAL_PARENT/);
    assert.deepEqual(
      childFirst.flatMap((message) =>
        message.role === "assistant"
          ? message.content.filter((block) => block.type === "toolCall").map((block) => block.name)
          : [],
      ),
      ["bash"],
      "only the completed parent edit call is copied",
    );
    assert.match(
      JSON.stringify(childFirst.at(-1)),
      /observed since load input 0, output 0/,
      "copied usage is inherited, not new spend",
    );
    const secondChildRequest = requests.filter((request) => request.agent === "Child")[1];
    assert.ok(secondChildRequest);
    const childSecond = secondChildRequest.messages;
    assert.match(text(childSecond), /CHILD_EDITED/);
    assert.doesNotMatch(text(childSecond), /ORIGINAL_PARENT|CHILD_FIRST/);
    const childId = JSON.parse(readFileSync(childPath, "utf8")).sessionId;
    assert.notEqual(childId, manager.getSessionId());
    assert.notEqual(childPath, parentPath);
    assert.match(readFileSync(parentPath, "utf8"), /EDITED_PARENT_PREFIX/);
    assert.doesNotMatch(readFileSync(parentPath, "utf8"), /CHILD_EDITED/);
    const peerDir = join(dir, ".apple-pi-peers", manager.getSessionId());
    const childFile = readdirSync(peerDir)
      .filter((file) => file.endsWith(".jsonl"))
      .map((file) => join(peerDir, file))
      .find((file) => readFileSync(file, "utf8").includes(childId))!;
    const records = readFileSync(childFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const revisions = records.filter((entry) => entry.type === "custom" && entry.customType === revisionType);
    assert.ok(revisions.length >= 2, "the copied parent revision and independent child revision are retained");
    assert.ok(revisions.every((entry) => entry.data.sessionId === childId));
    assert.doesNotMatch(readFileSync(manager.getSessionFile()!, "utf8"), /CHILD_DONE/);
    assert.deepEqual(errors, []);
  } finally {
    await session.extensionRunner?.emit({ type: "session_shutdown", reason: "quit" } as never);
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("checkpoint records agent memory, resets only a closed prefix, and rolls back provider refusal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-checkpoint-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const runtime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  runtime.registerNativeProvider(faux.provider);
  const manager = SessionManager.create(dir, dir);
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [installContext],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model: faux.getModel(),
    modelRuntime: runtime,
    resourceLoader,
    settingsManager,
    sessionManager: manager,
    tools: ["bash", "context_checkpoint"],
  });
  const errors: unknown[] = [];
  const requests: Message[][] = [];
  const checkpoint = "apple-pi.context.checkpoint.v1";
  try {
    await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error) });
    faux.setResponses([
      () =>
        fauxAssistantMessage(fauxToolCall("context_checkpoint", { memory: "RECORD_ONLY", reset: false }), {
          stopReason: "toolUse",
        }),
      (ctx) => {
        requests.push(structuredClone(ctx.messages));
        return fauxAssistantMessage(
          fauxToolCall("context_checkpoint", { memory: "CHECKPOINT_SUMMARY", commitments: ["FINISH_REVIEW"] }),
          { stopReason: "toolUse" },
        );
      },
      (ctx) => {
        requests.push(structuredClone(ctx.messages));
        return fauxAssistantMessage("CHECKPOINT_DONE");
      },
    ]);
    await session.prompt("ORIGINAL_LONG_CONTEXT");
    assert.match(text(requests[0]!), /ORIGINAL_LONG_CONTEXT/);
    assert.match(text(requests[1]!), /Agent-authored context checkpoint.*CHECKPOINT_SUMMARY.*FINISH_REVIEW/);
    assert.doesNotMatch(text(requests[1]!), /ORIGINAL_LONG_CONTEXT|RECORD_ONLY/);
    assert.deepEqual(
      requests[1]!.map((m) => m.role),
      ["system", "user", "assistant", "toolResult"],
    );
    // Refused reset must restore the previously accepted projection, not native
    // canonical history, and must retain the closed checkpoint tool exchange.
    faux.setResponses([
      () =>
        fauxAssistantMessage(fauxToolCall("context_checkpoint", { memory: "REFUSED_SUMMARY" }), {
          stopReason: "toolUse",
        }),
      (ctx) => {
        requests.push(structuredClone(ctx.messages));
        return fauxAssistantMessage("", {
          stopReason: "error",
          errorMessage: "invalid_request_error: unsupported message",
        });
      },
    ]);
    await session.prompt("KEEP_THIS_BEFORE_REFUSAL");
    assert.match(text(requests.at(-1)!), /Agent-authored context checkpoint.*REFUSED_SUMMARY/);
    faux.setResponses([
      (ctx) => {
        requests.push(structuredClone(ctx.messages));
        return fauxAssistantMessage("after rollback");
      },
    ]);
    await session.prompt("AFTER_REFUSAL");
    const restored = text(requests.at(-1)!);
    assert.match(restored, /CHECKPOINT_SUMMARY.*KEEP_THIS_BEFORE_REFUSAL.*AFTER_REFUSAL/);
    assert.doesNotMatch(
      restored,
      /Agent-authored context checkpoint \([^)]*\):\\nREFUSED_SUMMARY|ORIGINAL_LONG_CONTEXT/,
    );
    assert.ok(
      manager
        .getBranch()
        .some(
          (entry) =>
            entry.type === "custom" &&
            entry.customType === checkpoint &&
            (entry.data as { status?: string }).status === "rolled-back",
        ),
    );
    // A simultaneous ordinary context edit wins over a proposed reset, but
    // the checkpoint note is still durable and explicitly marked rejected.
    const path = join(dirname(manager.getSessionFile()!), ".apple-pi-context", manager.getSessionId(), "context.json");
    faux.setResponses([
      () => {
        const draft = JSON.parse(readFileSync(path, "utf8"));
        draft.messages = [draft.messages[0], { role: "user", content: "MANUAL_EDIT_WINS", timestamp: 1 }];
        const command = `printf %s '${JSON.stringify(draft).replaceAll("'", "'\\''")}' > '${path}'`;
        return fauxAssistantMessage(
          [fauxToolCall("context_checkpoint", { memory: "CONCURRENT_NOTE" }), fauxToolCall("bash", { command })],
          { stopReason: "toolUse" },
        );
      },
      (ctx) => {
        requests.push(structuredClone(ctx.messages));
        return fauxAssistantMessage("manual edit retained");
      },
    ]);
    await session.prompt("TEST_CONFLICT");
    assert.match(text(requests.at(-1)!), /MANUAL_EDIT_WINS/);
    assert.doesNotMatch(text(requests.at(-1)!), /Agent-authored context checkpoint \([^)]*\):\\nCONCURRENT_NOTE/);
    const note = manager
      .getBranch()
      .find(
        (entry) =>
          entry.type === "custom" &&
          entry.customType === checkpoint &&
          (entry.data as { memory?: string }).memory === "CONCURRENT_NOTE",
      );
    assert.ok(note?.type === "custom");
    const noteId = (note.data as { id: string }).id;
    assert.ok(
      manager
        .getBranch()
        .some(
          (entry) =>
            entry.type === "custom" &&
            entry.customType === checkpoint &&
            (entry.data as { id?: string; status?: string }).id === noteId &&
            (entry.data as { status?: string }).status === "rejected",
        ),
    );
    assert.match(readFileSync(manager.getSessionFile()!, "utf8"), /ORIGINAL_LONG_CONTEXT/);
    assert.deepEqual(errors, []);
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
