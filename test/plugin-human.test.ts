import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { installHuman } from "../extensions/human.ts";
import type { Group } from "../extensions/peers.ts";

type Tool = {
  execute: (
    id: string,
    params: any,
    signal: AbortSignal | undefined,
    update: undefined,
    ctx: ExtensionContext,
  ) => Promise<any>;
};
function setup(name = "main") {
  let tool: Tool | undefined;
  const pi = {
    registerTool: (definition: Tool) => {
      tool = definition;
    },
    getSettings: () => ({ compaction: { enabled: false }, cacheWarming: "off" }),
    registerCommand: () => {},
  } as unknown as ExtensionAPI;
  installHuman(pi, () => ({ group: { closed: false } as Group, name }));
  return () => tool!;
}
function context(ui: Record<string, unknown>, mode: "tui" | "rpc" | "print" = "tui", hasUI = true) {
  return {
    mode,
    hasUI,
    ui,
    sessionManager: { getSessionFile: () => "/tmp/native-human.jsonl" },
  } as unknown as ExtensionContext;
}

test("ask_human returns only an actual native text or selected answer", async () => {
  const tool = setup()();
  const text = await tool.execute(
    "1",
    { question: "What next?" },
    undefined,
    undefined,
    context({
      input: async (title: string) => {
        assert.equal(title, "What next?");
        return "Ship it";
      },
      select: async () => assert.fail("text question must use input"),
    }),
  );
  assert.equal(text.details.answered, true);
  assert.equal(text.details.answer, "Ship it");
  assert.equal(text.content[0].text, "Human answer:\nShip it");

  const choice = await tool.execute(
    "2",
    { question: "Pick one", options: ["A", "B"] },
    undefined,
    undefined,
    context(
      {
        input: async () => assert.fail("choice question must use select"),
        select: async (title: string, options: string[]) => {
          assert.equal(title, "Pick one");
          assert.deepEqual(options, ["A", "B"]);
          return "B";
        },
      },
      "rpc",
    ),
  );
  assert.equal(choice.details.answer, "B");
});

test("ask_human cancellation is explicit and never becomes a fabricated answer", async () => {
  const tool = setup()();
  for (const params of [{ question: "Type?" }, { question: "Choose?", options: ["yes", "no"] }]) {
    const cancelled = await tool.execute(
      "1",
      params,
      undefined,
      undefined,
      context({ input: async () => undefined, select: async () => undefined }),
    );
    assert.equal(cancelled.details.answered, false);
    assert.equal("answer" in cancelled.details, false);
    assert.match(cancelled.content[0].text, /no answer was given/i);
  }
});

test("ask_human refuses background agents and modes without true dialog UI", async () => {
  for (const [name, mode, hasUI] of [
    ["Ada", "tui", true],
    ["main", "print", false],
    ["main", "print", true],
  ] as const) {
    const tool = setup(name)();
    let dialogs = 0;
    await assert.rejects(
      tool.execute(
        "1",
        { question: "Hello?" },
        undefined,
        undefined,
        context(
          {
            input: async () => {
              dialogs++;
              return "not human";
            },
            select: async () => {
              dialogs++;
              return "not human";
            },
          },
          mode,
          hasUI,
        ),
      ),
      name === "main" ? /interactive TUI or RPC mode|dialog-capable interactive UI/ : /Only the foreground agent/,
    );
    assert.equal(dialogs, 0);
  }
});

test("a real SDK ask_human call awaits Pi's native UI and returns the human's answer to the model", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-human-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const requests: Message[][] = [];
  faux.setResponses([
    (context) => {
      requests.push(structuredClone(context.messages as Message[]));
      return fauxAssistantMessage(fauxToolCall("ask_human", { question: "Which color?", options: ["red", "blue"] }), {
        stopReason: "toolUse",
      });
    },
    (context) => {
      requests.push(structuredClone(context.messages as Message[]));
      return fauxAssistantMessage("Answer received.");
    },
  ]);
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
    extensionFactories: [
      (pi: ExtensionAPI) => installHuman(pi, () => ({ group: { closed: false } as Group, name: "main" })),
    ],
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
    tools: ["ask_human"],
  });
  try {
    await session.bindExtensions({
      mode: "rpc",
      uiContext: {
        select: async (title: string, options: string[]) => {
          assert.equal(title, "Which color?");
          assert.deepEqual(options, ["red", "blue"]);
          return "blue";
        },
        notify() {},
        setStatus() {},
      } as never,
    });
    await session.prompt("Ask me.");
    assert.equal(session.getLastAssistantText(), "Answer received.");
    const secondRequest = requests[1];
    assert.ok(secondRequest);
    const last = secondRequest.at(-1);
    assert.equal(last?.role, "toolResult");
    assert.match(JSON.stringify(last), /Human answer:\\nblue/);
  } finally {
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ap-review inspects task descriptions and native records in a bounded widget, with cancellation and clear", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-review-"));
  try {
    const sessionFile = join(dir, "main.jsonl");
    const entry = {
      type: "custom_message",
      id: "entry-1",
      parentId: null,
      timestamp: "2026-01-01T00:00:00.000Z",
      customType: "apple-pi.message",
      content: "From: main\nA delivered note",
      display: true,
      details: { id: "message-1", from: "main" },
    };
    writeFileSync(
      sessionFile,
      `${JSON.stringify({ type: "session", version: 3, id: "session-1", timestamp: entry.timestamp, cwd: dir })}\n${JSON.stringify(entry)}\n`,
    );
    const member = {
      name: "main",
      origin: null,
      sessionFile,
      mailbox: [],
      stopped: false,
      stopping: false,
      idle: () => true,
    };
    const group = {
      closed: false,
      dir,
      cwd: dir,
      sessionId: "session-1",
      members: new Map([["main", member]]),
    } as unknown as Group;
    mkdirSync(join(dir, "records"), { recursive: true });
    writeFileSync(
      join(dir, "records", "links.jsonl"),
      JSON.stringify({
        id: 1,
        from_ref: "human",
        relation: "approves",
        to_ref: "task:1",
        note: "Looks good",
        author: "main",
        source_entry_id: "entry-1",
        created_at: entry.timestamp,
        from_kind: "human",
        from_key: "human",
        from_agent: null,
        from_revision: null,
        from_fragment: null,
        to_kind: "task",
        to_key: "1",
        to_agent: null,
        to_revision: null,
        to_fragment: null,
      }) + "\n",
    );
    mkdirSync(join(dir, "tasks", "1"), { recursive: true });
    writeFileSync(
      join(dir, "tasks", "1", "task.json"),
      JSON.stringify({
        version: 1,
        id: 1,
        title: "Review the release",
        dir: join(dir, "tasks", "1"),
        parent_id: null,
        status: "ready",
        created_by: "main",
        created_session_id: "session-1",
        created_at: entry.timestamp,
        source_entry_id: null,
        source_task_id: null,
        outcome: null,
        updated_at: entry.timestamp,
        participants: [{ name: "main", session_id: "session-1", joined_at: entry.timestamp, left_at: null }],
        status_history: [
          {
            status: "ready",
            outcome: null,
            changed_by: "main",
            changed_session_id: "session-1",
            changed_at: entry.timestamp,
          },
        ],
      }),
    );
    writeFileSync(join(dir, "tasks", "1", "task.md"), "Check the native record.\nKeep the human in control.\n");
    writeFileSync(
      join(dir, "tasks", "focus.json"),
      JSON.stringify({ version: 1, focus: [{ name: "main", session_id: "session-1", task: 1 }] }),
    );

    const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void> }>();
    const pi = {
      registerTool() {},
      registerCommand: (name: string, command: any) => commands.set(name, command),
      getSettings: () => ({ compaction: { enabled: false }, cacheWarming: "off" }),
    } as unknown as ExtensionAPI;
    installHuman(pi, () => ({ group, name: "main" }));
    const widgets: (string[] | undefined)[] = [];
    const notices: string[] = [];
    let choices: string[] = [];
    const ctx = context({
      select: async (_title: string, options: string[]) => {
        choices = options;
        return options[0];
      },
      setWidget: (_key: string, content: string[] | undefined) => widgets.push(content),
      notify: (message: string) => notices.push(message),
    });
    const review = commands.get("ap-review")!;
    await review.handler("tasks 1", ctx);
    assert.match(widgets.at(-1)!.join("\n"), /Review the release · ready/);
    assert.match(widgets.at(-1)!.join("\n"), /Keep the human in control/);
    assert.match(widgets.at(-1)!.join("\n"), /Focused: main/);

    await review.handler("links", ctx);
    assert.ok(choices[0]);
    assert.match(choices[0], /link:1 · main · human approves task:1/);
    assert.match(widgets.at(-1)!.join("\n"), /note: Looks good/);

    await review.handler("messages", ctx);
    assert.match(widgets.at(-1)!.join("\n"), /A delivered note/);
    await review.handler("entries", ctx);
    assert.match(widgets.at(-1)!.join("\n"), /"customType": "apple-pi.message"/);

    const before = widgets.length;
    (ctx.ui as any).select = async () => undefined;
    await review.handler("", ctx);
    assert.equal(widgets.length, before, "dismissing review changes no widget");
    await review.handler("clear", ctx);
    assert.equal(widgets.at(-1), undefined);
    assert.deepEqual(notices, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ap-review refuses noninteractive and closed sessions without querying or opening a dialog", async () => {
  const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void> }>();
  const pi = {
    registerTool() {},
    registerCommand: (name: string, command: any) => commands.set(name, command),
    getSettings: () => ({ compaction: { enabled: false }, cacheWarming: "off" }),
  } as unknown as ExtensionAPI;
  const group = { closed: true } as Group;
  installHuman(pi, () => ({ group, name: "main" }));
  const notices: string[] = [];
  let dialogs = 0;
  const review = commands.get("ap-review")!;
  await review.handler(
    "",
    context(
      {
        select: async () => {
          dialogs++;
          return "Entries";
        },
        notify: (m: string) => notices.push(m),
      },
      "print",
      false,
    ),
  );
  await review.handler(
    "",
    context({
      select: async () => {
        dialogs++;
        return "Entries";
      },
      notify: (m: string) => notices.push(m),
    }),
  );
  assert.equal(dialogs, 0);
  assert.ok(notices[0]);
  assert.ok(notices[1]);
  assert.match(notices[0], /interactive TUI or RPC/);
  assert.match(notices[1], /No live Apple Pi group/);
});
