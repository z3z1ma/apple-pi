import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import { createApplePi } from "../extensions/apple-pi.ts";

const who = (c: Context) =>
  /Your name is (\w+)\./.exec(JSON.stringify(getCurrentSystemMessage(c.messages as Message[])?.sections ?? ""))?.[1] ??
  "?";
const lastText = (c: Context) => JSON.stringify(c.messages.at(-1)?.content ?? "");
const until = async (check: () => boolean, what: string, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

async function setup(
  route: (agent: string, c: Context) => ReturnType<typeof fauxAssistantMessage>,
  extra?: ExtensionFactory,
) {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-peers-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const requests: { agent: string; messages: Message[] }[] = [];
  faux.setResponses(
    Array.from({ length: 200 }, () => (c: Context) => {
      const agent = who(c);
      requests.push({ agent, messages: structuredClone(c.messages as Message[]) });
      return route(agent, c);
    }),
  );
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
    extensionFactories: [createApplePi({ modelRuntime, agentDir: dir }), ...(extra ? [extra] : [])],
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
    tools: [
      "bash",
      "start",
      "spawn",
      "fork",
      "send",
      "peers",
      "select",
      "finish",
      "completions",
      "yield",
      "create_task",
      "set_task_status",
      "task_state",
      "claim",
      "introspect",
    ],
  });
  const errors: unknown[] = [];
  const notices: string[] = [];
  await session.bindExtensions({
    mode: "rpc",
    onError: (e) => errors.push(e),
    uiContext: { notify: (m: string) => notices.push(m), setStatus() {} } as never,
  });
  const done = async () => {
    await session.extensionRunner?.emit({ type: "session_shutdown", reason: "quit" } as never);
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  };
  const command = async (name: string, args = "") => {
    const runner = session.extensionRunner!;
    const command = runner.getCommand(name);
    assert.ok(command, `command ${name} is registered`);
    await command.handler(args, runner.createCommandContext());
  };
  return { session, requests, errors, notices, done, dir, command, modelRuntime };
}

function peerFiles(t: Awaited<ReturnType<typeof setup>>) {
  const dir = join(t.dir, ".apple-pi-peers", t.session.sessionManager.getSessionId());
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => join(dir, f));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
function jsonl(file: string): any[] {
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
function deliveries(file: string) {
  return jsonl(file).filter((e) => e.type === "custom_message" && e.customType === "apple-pi.message");
}
function contextFile(sessionDir: string, sessionId: string) {
  return join(sessionDir, ".apple-pi-context", sessionId, "context.json");
}

test("start runs a fresh peer concurrently; its send wakes the settled foreground with an attributed message", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(fauxToolCall("start", { name: "Ada", message: "Count the files." }), {
        stopReason: "toolUse",
      });
    if (agent === "main" && last.includes("Started Ada")) return fauxAssistantMessage("Ada is on it.");
    if (agent === "Ada" && last.includes("Count the files"))
      return fauxAssistantMessage(fauxToolCall("send", { to: ["main"], message: "There are 3 files.", wake: true }), {
        stopReason: "toolUse",
      });
    if (agent === "Ada") return fauxAssistantMessage("Reported.");
    if (agent === "main" && last.includes("There are 3 files")) return fauxAssistantMessage("Thanks, Ada.");
    return fauxAssistantMessage(`unexpected ${agent}: ${last.slice(0, 80)}`);
  });
  try {
    await t.session.prompt("Begin.");
    await until(
      () =>
        t.requests.some(
          (r) => r.agent === "main" && lastText({ messages: r.messages } as Context).includes("There are 3 files"),
        ),
      "the foreground to wake",
    );
    await until(() => t.session.isIdle, "the foreground to settle");
    const ada = t.requests.filter((r) => r.agent === "Ada");
    assert.ok(ada.length >= 1);
    assert.ok(!JSON.stringify(ada[0]!.messages).includes("Begin."), "a fresh peer inherits no conversation");
    assert.match(JSON.stringify(ada[0]!.messages.at(-1)), /From: main\\nCount the files\./);
    const woke = t.requests.find(
      (r) => r.agent === "main" && JSON.stringify(r.messages.at(-1)).includes("There are 3 files"),
    )!;
    assert.match(JSON.stringify(woke.messages.at(-1)), /From: Ada\\nThere are 3 files\./);
    assert.equal(t.session.getLastAssistantText(), "Thanks, Ada.");
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("fork copies history through the last complete batch, never the fork call itself, and diverges independently", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Remember the word"))
      return fauxAssistantMessage(fauxToolCall("bash", { command: "echo saffron" }), { stopReason: "toolUse" });
    if (agent === "main" && last.includes("saffron") && !last.includes("Forked"))
      return fauxAssistantMessage(fauxToolCall("fork", { name: "Bo", message: "Say the word." }), {
        stopReason: "toolUse",
      });
    if (agent === "main") return fauxAssistantMessage("Forked.");
    if (agent === "Bo") return fauxAssistantMessage("The word is saffron.");
    return fauxAssistantMessage("unexpected");
  });
  try {
    await t.session.prompt("Remember the word.");
    await until(() => t.requests.some((r) => r.agent === "Bo"), "the fork to run");
    const bo = t.requests.find((r) => r.agent === "Bo")!.messages;
    const text = JSON.stringify(bo);
    assert.match(text, /Remember the word/, "the fork has the parent's history");
    assert.match(text, /saffron/, "including the completed tool batch");
    const calls = bo.flatMap((m) =>
      m.role === "assistant" ? m.content.filter((b) => b.type === "toolCall").map((b) => b.name) : [],
    );
    assert.deepEqual(calls, ["bash"], "the fork call and its batch are not copied");
    assert.match(JSON.stringify(bo.at(-1)), /From: main\\nSay the word\./);
    const ids = bo.flatMap((m) =>
      m.role === "assistant" ? m.content.filter((b) => b.type === "toolCall").map((b) => b.id) : [],
    );
    const results = bo.filter((m) => m.role === "toolResult").map((m) => m.toolCallId);
    assert.deepEqual(results, ids, "every copied call has its result");
    await until(() => t.notices.length >= 0 && t.requests.filter((r) => r.agent === "Bo").length >= 1, "Bo's reply");
    await new Promise((r) => setTimeout(r, 50));
    const parentFile = readFileSync(t.session.sessionManager.getSessionFile()!, "utf8");
    assert.ok(!parentFile.includes("The word is saffron"), "the fork's run is recorded only in its own session");
  } finally {
    await t.done();
  }
});

test("a send to a busy peer waits for its settlement and is delivered exactly once, after its tool batch", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(fauxToolCall("start", { name: "Cy", message: "Work." }), { stopReason: "toolUse" });
    if (agent === "main" && last.includes("Started Cy"))
      return fauxAssistantMessage(fauxToolCall("send", { to: ["Cy"], message: "One more thing.", wake: true }), {
        stopReason: "toolUse",
      });
    if (agent === "main") return fauxAssistantMessage("ok");
    if (agent === "Cy" && last.includes("Work."))
      return fauxAssistantMessage(fauxToolCall("bash", { command: "sleep 0.3" }), { stopReason: "toolUse" });
    if (agent === "Cy")
      return fauxAssistantMessage(last.includes("One more thing") ? "Second run." : "First run done.");
    return fauxAssistantMessage("unexpected");
  });
  const cy = () => t.requests.filter((r) => r.agent === "Cy");
  try {
    await t.session.prompt("Begin.");
    await until(
      () => cy().some((r) => JSON.stringify(r.messages.at(-1)).includes("One more thing")),
      "the queued message to run",
    );
    const runs = cy();
    const deliveredAt = runs.findIndex((r) => JSON.stringify(r.messages.at(-1)).includes("One more thing"));
    assert.ok(
      runs.slice(0, deliveredAt).some((r) => r.messages.at(-1)?.role === "toolResult"),
      "the message arrived after Cy's tool batch, at settlement",
    );
    assert.equal(runs.filter((r) => JSON.stringify(r.messages).includes("One more thing")).length, 1, "delivered once");
  } finally {
    await t.done();
  }
});

test("unknown recipients and sends to yourself are refused; a peer created without a message stays idle", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(
        [
          fauxToolCall("send", { to: ["Nobody"], message: "hi", wake: true }),
          fauxToolCall("send", { to: ["main"], message: "hi", wake: true }),
          fauxToolCall("start", { name: "Di" }),
        ],
        { stopReason: "toolUse" },
      );
    return fauxAssistantMessage("done");
  });
  try {
    await t.session.prompt("Begin.");
    const second = t.requests.filter((r) => r.agent === "main")[1]!.messages;
    const results = second.filter((m) => m.role === "toolResult");
    assert.equal(results.length, 3);
    assert.ok(results[0]!.isError && JSON.stringify(results[0]!.content).includes("No agent Nobody"));
    assert.ok(results[1]!.isError && JSON.stringify(results[1]!.content).includes("cannot send to yourself"));
    assert.match(JSON.stringify(results[2]!.content), /Created Di; it is idle/);
    assert.equal(t.requests.filter((r) => r.agent === "Di").length, 0, "a peer created without a message does not run");
  } finally {
    await t.done();
  }
});

test("native envelope IDs acknowledge exactly once, and simultaneous busy sends retain FIFO order", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(fauxToolCall("start", { name: "Cy", message: "Work." }), { stopReason: "toolUse" });
    if (agent === "main" && last.includes("Started Cy"))
      return fauxAssistantMessage(
        [
          fauxToolCall("send", { to: ["Cy"], message: "first", wake: true }),
          fauxToolCall("send", { to: ["Cy"], message: "second", wake: true }),
        ],
        { stopReason: "toolUse" },
      );
    if (agent === "main") return fauxAssistantMessage("ok");
    if (agent === "Cy" && last.includes("Work."))
      return fauxAssistantMessage(fauxToolCall("bash", { command: "sleep 0.2" }), { stopReason: "toolUse" });
    if (agent === "Cy") return fauxAssistantMessage(last.includes("first") ? "Both received." : "First run done.");
    return fauxAssistantMessage("unexpected");
  });
  try {
    await t.session.prompt("Begin.");
    await until(
      () =>
        t.requests.some((r) => r.agent === "Cy" && lastText({ messages: r.messages } as Context).includes("second")),
      "both messages",
    );
    await until(() => t.requests.filter((r) => r.agent === "Cy").length >= 3, "Cy to settle both runs");
    await new Promise((r) => setTimeout(r, 20));
    const file = peerFiles(t)[0]!;
    const delivered = deliveries(file).filter((e) => String(e.content).includes("From: main"));
    assert.deepEqual(
      delivered.map((e) => String(e.content).split("\n")[1]),
      ["Work.", "first", "second"],
    );
    assert.equal(
      new Set(delivered.map((e) => e.details.id)).size,
      3,
      "each accepted envelope has one unique native record",
    );
    const waking = t.requests.find(
      (r) => r.agent === "Cy" && lastText({ messages: r.messages } as Context).includes("second"),
    )!;
    const tail = JSON.stringify(waking.messages.slice(-2));
    assert.ok(tail.indexOf("first") < tail.indexOf("second"), "simultaneous accepted mail retains FIFO order");
    await t.command("ap-peers");
    assert.match(
      t.notices.at(-1)!,
      /Cy\tidle\tstarted by main\t0 unacknowledged/,
      "native acknowledgement drains the pending count",
    );
  } finally {
    await t.done();
  }
});

test("nested peers and peer-to-peer sends preserve provenance and attribution", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main") {
      if (last.includes("Begin"))
        return fauxAssistantMessage(fauxToolCall("start", { name: "Ada", message: "Start your helper." }), {
          stopReason: "toolUse",
        });
      if (last.includes("Ada and Bo finished")) return fauxAssistantMessage("All done.");
    }
    if (agent === "Ada") {
      if (last.includes("Start your helper"))
        return fauxAssistantMessage(fauxToolCall("start", { name: "Bo", message: "Report to Ada." }), {
          stopReason: "toolUse",
        });
      if (last.includes("Bo finished"))
        return fauxAssistantMessage(
          fauxToolCall("send", { to: ["main"], message: "Ada and Bo finished.", wake: true }),
          {
            stopReason: "toolUse",
          },
        );
    }
    if (agent === "Bo" && last.includes("Report to Ada"))
      return fauxAssistantMessage(fauxToolCall("send", { to: ["Ada"], message: "Bo finished.", wake: true }), {
        stopReason: "toolUse",
      });
    return fauxAssistantMessage("ok");
  });
  try {
    await t.session.prompt("Begin.");
    await until(() => t.session.getLastAssistantText() === "All done.", "nested peer reply");
    const bo = t.requests.find((r) => r.agent === "Bo")!;
    assert.ok(
      !JSON.stringify(bo.messages).includes("Start your helper"),
      "nested fresh peer has no parent conversation",
    );
    const ada = t.requests.find(
      (r) => r.agent === "Ada" && lastText({ messages: r.messages } as Context).includes("Bo finished"),
    )!;
    assert.match(JSON.stringify(ada.messages.at(-1)), /From: Bo\\nBo finished/);
    await t.command("ap-peers");
    assert.match(t.notices.at(-1)!, /Bo\tidle\tstarted by Ada/);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("parallel duplicate names are admitted once and unsupported options are refused", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(
        [
          fauxToolCall("start", { name: "Same" }),
          fauxToolCall("start", { name: "Same" }),
          fauxToolCall("send", { to: ["Same"], message: "hi", unsupported: true }),
        ],
        { stopReason: "toolUse" },
      );
    return fauxAssistantMessage("done");
  });
  try {
    await t.session.prompt("Begin.");
    const results = t.requests.filter((r) => r.agent === "main")[1]!.messages.filter((m) => m.role === "toolResult");
    assert.equal(results.length, 3);
    assert.equal(results.filter((r) => !r.isError && JSON.stringify(r.content).includes("Created Same")).length, 1);
    assert.ok(results.some((r) => r.isError && JSON.stringify(r.content).includes("name Same is taken")));
    assert.ok(results[2]!.isError, "an unsupported option is not silently ignored");
    assert.match(JSON.stringify(results[2]!.content), /additional|unsupported/i);
    await t.command("ap-peers");
    assert.equal(
      t.notices
        .at(-1)!
        .split("\n")
        .filter((line) => line.startsWith("Same\t")).length,
      1,
    );
  } finally {
    await t.done();
  }
});

test("human commands list, accept attributed mail, stop a busy peer, and refuse later admission", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(fauxToolCall("start", { name: "Ed", message: "Work." }), { stopReason: "toolUse" });
    if (agent === "Ed" && last.includes("Work."))
      return fauxAssistantMessage(fauxToolCall("bash", { command: "sleep 2" }), { stopReason: "toolUse" });
    if (agent === "main") return fauxAssistantMessage("started");
    return fauxAssistantMessage("unexpected after stop");
  });
  try {
    await t.session.prompt("Begin.");
    await until(() => t.requests.some((r) => r.agent === "Ed"), "Ed to start");
    await new Promise((r) => setTimeout(r, 20));
    await t.command("ap-peers");
    assert.match(t.notices.at(-1)!, /Ed\trunning\tstarted by main\t0 unacknowledged\t.*\.jsonl/);
    await t.command("ap-send", "Ed Human follow-up.");
    assert.match(t.notices.at(-1)!, /Accepted for Ed \([0-9a-f-]+\); delivery is not a reply/);
    await t.command("ap-stop", "Ed");
    assert.ok(
      t.notices.some((n) => /Ed had 1 accepted but unacknowledged/.test(n)),
      "pending human mail is explicit at stop",
    );
    assert.ok(t.notices.includes("Stopped Ed."));
    const count = t.requests.length;
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(t.requests.length, count, "stop leaves no delayed wakeup");
    await t.command("ap-send", "Ed after stop");
    assert.match(t.notices.at(-1)!, /stopped and accepts no messages/);
    await t.command("ap-peers");
    assert.match(t.notices.at(-1)!, /Ed\tstopped/);
    assert.equal(
      deliveries(peerFiles(t)[0]!).some((e) => String(e.content).includes("Human follow-up")),
      false,
    );
  } finally {
    await t.done();
  }
});

test("provider failure is visible to the human and attributed to the origin", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(fauxToolCall("start", { name: "Flo", message: "Fail." }), { stopReason: "toolUse" });
    if (agent === "Flo")
      return fauxAssistantMessage("", {
        stopReason: "error",
        errorMessage: "invalid_request_error: deliberate peer failure",
      });
    if (agent === "main" && last.includes("deliberate peer failure")) return fauxAssistantMessage("Failure observed.");
    return fauxAssistantMessage("ok");
  });
  try {
    await t.session.prompt("Begin.");
    await until(() => t.session.getLastAssistantText() === "Failure observed.", "origin failure notification");
    assert.ok(
      t.notices.some((n) =>
        n.includes("Host: Flo last inference failed: invalid_request_error: deliberate peer failure"),
      ),
    );
    const request = t.requests.find(
      (r) => r.agent === "main" && lastText({ messages: r.messages } as Context).includes("deliberate peer failure"),
    )!;
    assert.match(JSON.stringify(request.messages.at(-1)), /From: host\\nHost: Flo/);
    const journal = join(dirname(peerFiles(t)[0]!), "records", "runs.jsonl");
    assert.equal(jsonl(journal).find((record) => record.completion?.agent === "Flo")?.completion.outcome, "failure");
  } finally {
    await t.done();
  }
});

test("shutdown closes admission while spawn is awaiting auth and does not leak a peer", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(fauxToolCall("start", { name: "Late", message: "must not run" }), {
        stopReason: "toolUse",
      });
    return fauxAssistantMessage("done");
  });
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let entered = false;
  const runtime = t.modelRuntime as any;
  runtime.getRegisteredNativeProvider = () => undefined;
  let authCalls = 0;
  runtime.checkAuth = async () => {
    if (++authCalls === 1) return true;
    entered = true;
    await gate;
    return true;
  };
  try {
    const prompting = t.session.prompt("Begin.");
    await until(() => entered, "spawn auth gate");
    let closed = false;
    const closing = t.session
      .extensionRunner!.emit({ type: "session_shutdown", reason: "reload" } as never)
      .then(() => {
        closed = true;
      });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(closed, false, "shutdown waits for the already admitted spawn");
    release();
    await closing;
    await prompting;
    assert.equal(
      t.requests.some((r) => r.agent === "Late"),
      false,
    );
    assert.equal(peerFiles(t).length, 0, "a closed admission never creates a native peer session");
  } finally {
    release();
    await t.done();
  }
});

test("shutdown aborts busy peers, reports unacknowledged mail, and prevents delayed runs", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(fauxToolCall("start", { name: "Gus", message: "Work." }), { stopReason: "toolUse" });
    if (agent === "Gus")
      return fauxAssistantMessage(fauxToolCall("bash", { command: "sleep 5" }), { stopReason: "toolUse" });
    return fauxAssistantMessage("ok");
  });
  try {
    await t.session.prompt("Begin.");
    await until(() => t.requests.some((r) => r.agent === "Gus"), "Gus to start");
    await t.command("ap-send", "Gus do not run this");
    await t.session.extensionRunner!.emit({ type: "session_shutdown", reason: "quit" } as never);
    assert.ok(t.notices.some((n) => /Gus had 1 accepted but unacknowledged/.test(n)));
    const count = t.requests.length;
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(t.requests.length, count);
    assert.equal(
      deliveries(peerFiles(t)[0]!).some((e) => String(e.content).includes("do not run")),
      false,
    );
  } finally {
    await t.done();
  }
});

test("fork carries the accepted edited context, rebinds its session ID, and the child edits independently", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main") {
      if (last.includes("Remember raw noise"))
        return fauxAssistantMessage(fauxToolCall("bash", { command: "echo saffron" }), { stopReason: "toolUse" });
      if (last.includes("saffron") && !last.includes("Forked")) return fauxAssistantMessage("Ready.");
      if (last.includes("Fork now"))
        return fauxAssistantMessage(fauxToolCall("fork", { name: "Bo", message: "Say the edited word." }), {
          stopReason: "toolUse",
        });
      if (last.includes("Tell Bo"))
        return fauxAssistantMessage(fauxToolCall("send", { to: ["Bo"], message: "What now?", wake: true }), {
          stopReason: "toolUse",
        });
    }
    if (agent === "Bo") {
      if (last.includes("Say the edited word")) return fauxAssistantMessage("The word is saffron.");
      if (last.includes("What now")) return fauxAssistantMessage("Cobalt.");
    }
    return fauxAssistantMessage("ok");
  });
  try {
    await t.session.prompt("Remember raw noise.");
    const parentId = t.session.sessionManager.getSessionId();
    const parentPath = contextFile(t.dir, parentId);
    const parentDraft = JSON.parse(readFileSync(parentPath, "utf8"));
    parentDraft.messages = [
      parentDraft.messages[0],
      { role: "user", content: "Edited word: saffron.", timestamp: Date.now() },
    ];
    writeFileSync(parentPath, JSON.stringify(parentDraft, null, 2) + "\n");

    await t.session.prompt("Fork now.");
    await until(() => t.requests.some((r) => r.agent === "Bo"), "edited fork to run");
    const parentRequest = t.requests.find(
      (r) => r.agent === "main" && lastText({ messages: r.messages } as Context).includes("Fork now"),
    )!;
    assert.match(JSON.stringify(parentRequest.messages), /Edited word: saffron/);
    assert.doesNotMatch(JSON.stringify(parentRequest.messages), /Remember raw noise/);
    const bo = t.requests.find((r) => r.agent === "Bo")!;
    assert.match(JSON.stringify(bo.messages), /Edited word: saffron/);
    assert.doesNotMatch(
      JSON.stringify(bo.messages),
      /Remember raw noise/,
      "omitted raw history stays out of the child projection",
    );
    const copiedCalls = bo.messages.flatMap((m) =>
      m.role === "assistant" && Array.isArray(m.content)
        ? m.content.filter((b) => b.type === "toolCall").map((b) => b.name)
        : [],
    );
    assert.deepEqual(copiedCalls, [], "the fork call is not copied (its tool declaration remains available)");

    const childFile = peerFiles(t)[0]!;
    const childEntries = jsonl(childFile);
    const childId = childEntries[0].id;
    assert.notEqual(childId, parentId);
    const inheritedRevisions = childEntries.filter(
      (e) => e.type === "custom" && e.customType === "apple-pi.context.v1",
    );
    assert.ok(inheritedRevisions.length > 0);
    assert.ok(
      inheritedRevisions.every((e) => e.data.sessionId === childId),
      "every copied revision is rebound to the child",
    );
    const childDir = dirname(childFile);
    const childPath = contextFile(childDir, childId);
    assert.equal(childPath.includes(childId), true);
    const childDraft = JSON.parse(readFileSync(childPath, "utf8"));
    assert.equal(childDraft.sessionId, childId);
    await until(() => readFileSync(childPath, "utf8").includes("The word is saffron"), "child settled context");

    await until(() => t.session.isIdle, "parent to settle after fork");
    const parentBeforeChildEdit = readFileSync(parentPath, "utf8");
    const settledChildDraft = JSON.parse(readFileSync(childPath, "utf8"));
    settledChildDraft.messages = [
      settledChildDraft.messages[0],
      { role: "user", content: "Child-only: cobalt.", timestamp: Date.now() },
    ];
    writeFileSync(childPath, JSON.stringify(settledChildDraft, null, 2) + "\n");
    await t.command("ap-send", "Bo What now?");
    await until(
      () =>
        t.requests.some((r) => r.agent === "Bo" && lastText({ messages: r.messages } as Context).includes("What now")),
      "child edit to run",
    );
    const edited = t.requests.find(
      (r) => r.agent === "Bo" && lastText({ messages: r.messages } as Context).includes("What now"),
    )!;
    assert.match(JSON.stringify(edited.messages), /Child-only: cobalt/);
    assert.doesNotMatch(JSON.stringify(edited.messages), /Edited word: saffron/);
    assert.equal(
      readFileSync(parentPath, "utf8"),
      parentBeforeChildEdit,
      "child edit does not rewrite the parent's draft",
    );
    assert.doesNotMatch(readFileSync(t.session.sessionManager.getSessionFile()!, "utf8"), /Child-only: cobalt/);
    const childRevisions = jsonl(childFile).filter(
      (e) => e.type === "custom" && e.customType === "apple-pi.context.v1",
    );
    assert.ok(childRevisions.length > inheritedRevisions.length, "child commits its own accepted revision");
    assert.ok(childRevisions.every((e) => e.data.sessionId === childId));
    const parentRevisions = jsonl(t.session.sessionManager.getSessionFile()!).filter(
      (e) => e.type === "custom" && e.customType === "apple-pi.context.v1",
    );
    assert.ok(
      parentRevisions.every((e) => e.data.sessionId === parentId),
      "fork never rebinds the parent's native revisions",
    );
  } finally {
    await t.done();
  }
});

test("foreground send rejection is explicit and retained as failed without a settlement event", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(fauxToolCall("start", { name: "Ada", message: "Report." }), {
        stopReason: "toolUse",
      });
    if (agent === "Ada" && last.includes("Report."))
      return fauxAssistantMessage(
        fauxToolCall("send", { to: ["main"], message: "This cannot be recorded.", wake: true }),
        {
          stopReason: "toolUse",
        },
      );
    return fauxAssistantMessage("ok");
  });
  try {
    const original = t.session.sendCustomMessage.bind(t.session);
    (t.session as any).sendCustomMessage = async (message: any, options: any) => {
      if (message.customType === "apple-pi.message" && options?.triggerTurn)
        throw Error("forced foreground send failure");
      return original(message, options);
    };
    await t.session.prompt("Begin.");
    await until(
      () => t.errors.some((e) => JSON.stringify(e).includes("forced foreground send failure")),
      "SDK onError",
    );
    await until(
      () => t.notices.some((n) => n.includes("was not recorded; it will not be retried")),
      "visible delivery failure",
    );
    await t.command("ap-peers");
    assert.match(t.notices.at(-1)!, /main\tidle\tforeground\t1 unacknowledged/);
    assert.equal(
      t.requests.some(
        (r) => r.agent === "main" && lastText({ messages: r.messages } as Context).includes("This cannot be recorded"),
      ),
      false,
    );
  } finally {
    await t.done();
  }
});

test("shutdown reports accepted peer-to-foreground mail that was queued behind foreground work", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Begin"))
      return fauxAssistantMessage(
        [fauxToolCall("start", { name: "Ada", message: "Report." }), fauxToolCall("bash", { command: "sleep 2" })],
        { stopReason: "toolUse" },
      );
    if (agent === "Ada" && last.includes("Report."))
      return fauxAssistantMessage(fauxToolCall("send", { to: ["main"], message: "Queued for main.", wake: true }), {
        stopReason: "toolUse",
      });
    return fauxAssistantMessage("ok");
  });
  try {
    const prompting = t.session.prompt("Begin.");
    await until(() => {
      const file = peerFiles(t)[0];
      return !!file && deliveries(file).some((e) => String(e.content).includes("Report."));
    }, "Ada to run");
    await until(
      () =>
        t.requests.some(
          (r) => r.agent === "Ada" && r.messages.some((m) => m.role === "toolResult" && m.toolName === "send"),
        ),
      "Ada to accept foreground mail",
    );
    await t.session.abort();
    await prompting;
    await t.session.extensionRunner!.emit({ type: "session_shutdown", reason: "quit" } as never);
    assert.ok(
      t.notices.some((n) => /main had 1 accepted but unacknowledged/.test(n)),
      "foreground pending mail is not silently discarded",
    );
    assert.equal(
      t.requests.some(
        (r) => r.agent === "main" && lastText({ messages: r.messages } as Context).includes("Queued for main"),
      ),
      false,
    );
  } finally {
    await t.done();
  }
});

test("a deferred foreground preflight is not misreported as a failed delivery, even past the ambiguity deadline", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let entered = false;
  const t = await setup(
    (agent, c) => {
      const last = lastText(c);
      if (agent === "main" && last.includes("Begin"))
        return fauxAssistantMessage(fauxToolCall("start", { name: "Ada", message: "Report." }), {
          stopReason: "toolUse",
        });
      if (agent === "Ada" && last.includes("Report."))
        return fauxAssistantMessage(fauxToolCall("send", { to: ["main"], message: "Hold preflight.", wake: true }), {
          stopReason: "toolUse",
        });
      if (agent === "main" && last.includes("Hold preflight")) return fauxAssistantMessage("Received after preflight.");
      return fauxAssistantMessage("ok");
    },
    (pi) => {
      pi.on("before_agent_start", async (event) => {
        if (event.messageType === "custom" && JSON.stringify(event.message.content).includes("Hold preflight")) {
          entered = true;
          await gate;
        }
      });
    },
  );
  try {
    await t.session.prompt("Begin.");
    await until(() => entered, "gated foreground preflight");
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(
      t.notices.some((n) => n.includes("was not recorded")),
      false,
      "the old settlement callback cannot fail a deferred run",
    );
    await until(() => t.notices.some((n) => n.includes("pending or ambiguous")), "one-shot ambiguity notice", 6000);
    assert.equal(
      t.notices.some((n) => n.includes("was not recorded")),
      false,
      "a slow active preflight is not a failure",
    );
    release();
    await until(() => t.session.getLastAssistantText() === "Received after preflight.", "gated delivery to finish");
    const records = jsonl(t.session.sessionManager.getSessionFile()!).filter(
      (e) => e.type === "custom_message" && String(e.content).includes("Hold preflight"),
    );
    assert.equal(records.length, 1, "the accepted envelope is recorded exactly once after release");
    await t.command("ap-peers");
    assert.match(t.notices.at(-1)!, /main\tidle\tforeground\t0 unacknowledged/);
  } finally {
    release();
    await t.done();
  }
});

test("spawn alias, quiet default, explicit wake and terminal finish preserve a single native run", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Create idle peer"))
      return fauxAssistantMessage(fauxToolCall("spawn", { name: "NewPeer" }), { stopReason: "toolUse" });
    if (agent === "main" && last.includes("Created NewPeer"))
      return fauxAssistantMessage(fauxToolCall("send", { to: ["NewPeer"], message: "Quiet information" }), {
        stopReason: "toolUse",
      });
    if (agent === "main" && last.includes("Wake now"))
      return fauxAssistantMessage(fauxToolCall("send", { to: ["NewPeer"], message: "Wake instruction", wake: true }), {
        stopReason: "toolUse",
      });
    if (agent === "NewPeer" && last.includes("Wake instruction"))
      return fauxAssistantMessage(fauxToolCall("finish", { message: "Completed", to: ["main"], status: "done" }), {
        stopReason: "toolUse",
      });
    if (agent === "NewPeer") return fauxAssistantMessage("Unexpected inference after finish.");
    return fauxAssistantMessage("Acknowledged.");
  });
  try {
    await t.session.prompt("Create idle peer");
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(t.requests.filter((r) => r.agent === "NewPeer").length, 0);
    await t.session.prompt("Wake now");
    await until(() => peerFiles(t).length === 1, "peer session file");
    const file = peerFiles(t)[0]!;
    await until(
      () =>
        jsonl(file).some(
          (e) => e.type === "message" && e.message.role === "toolResult" && e.message.toolName === "finish",
        ),
      "native finish record",
    );
    await new Promise((r) => setTimeout(r, 50));
    const peerRequests = t.requests.filter((r) => r.agent === "NewPeer");
    assert.equal(peerRequests.length, 1, "finish terminated the tool batch without a narration inference");
    assert.match(JSON.stringify(peerRequests[0]!.messages), /Quiet information/);
    assert.match(JSON.stringify(deliveries(file)), /Quiet information/);
    assert.match(JSON.stringify(deliveries(t.session.sessionManager.getSessionFile()!)), /Completed/);
    assert.equal(
      t.requests.filter((r) => r.agent === "main" && JSON.stringify(r.messages.at(-1)).includes("Completed")).length,
      0,
      "quiet handoff did not wake foreground",
    );
  } finally {
    await t.done();
  }
});

test("select waits for an arriving quiet message, consumes it once, and yield settles", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main") {
      if (last.includes("Start waiter"))
        return fauxAssistantMessage(fauxToolCall("spawn", { name: "Worker", message: "Deliver after a delay" }), {
          stopReason: "toolUse",
        });
      if (last.includes("Started Worker"))
        return fauxAssistantMessage(
          fauxToolCall("select", { any: [{ message: { from: "Worker" } }], timeout_ms: 3000 }),
          { stopReason: "toolUse" },
        );
      if (last.includes("quiet answer"))
        return fauxAssistantMessage(fauxToolCall("yield", { message: "Got it" }), { stopReason: "toolUse" });
      return fauxAssistantMessage("Unexpected foreground inference.");
    }
    if (last.includes("Deliver after a delay"))
      return fauxAssistantMessage(fauxToolCall("bash", { command: "sleep 0.1" }), { stopReason: "toolUse" });
    const tail = c.messages.at(-1);
    if (tail?.role === "toolResult" && tail.toolName === "bash")
      return fauxAssistantMessage(fauxToolCall("finish", { to: ["main"], message: "quiet answer" }), {
        stopReason: "toolUse",
      });
    return fauxAssistantMessage("Unexpected inference.");
  });
  try {
    await t.session.prompt("Start waiter");
    assert.equal(t.requests.filter((r) => r.agent === "main").length, 3);
    const selected = t.requests.find(
      (r) => r.agent === "main" && JSON.stringify(r.messages.at(-1)).includes("quiet answer"),
    );
    assert.ok(selected, "quiet arrival satisfies explicit select");
    assert.match(JSON.stringify(selected.messages.at(-1)), /events/);
    assert.ok(
      !deliveries(t.session.sessionManager.getSessionFile()!).some((e) => JSON.stringify(e).includes("quiet answer")),
      "selected message was not delivered twice",
    );
  } finally {
    await t.done();
  }
});

test("native select timeout and cancellation do not launch a polling inference", async () => {
  const t = await setup((agent, c) => {
    const last = lastText(c);
    if (agent === "main" && last.includes("Wait briefly"))
      return fauxAssistantMessage(fauxToolCall("select", { timeout_ms: 30 }), { stopReason: "toolUse" });
    if (agent === "main" && last.includes("Wait forever"))
      return fauxAssistantMessage(fauxToolCall("select", { any: [{ message: {} }] }), { stopReason: "toolUse" });
    return fauxAssistantMessage("settled");
  });
  try {
    await t.session.prompt("Wait briefly");
    assert.equal(t.requests.length, 2);
    assert.match(JSON.stringify(t.requests.at(-1)!.messages.at(-1)), /timeout/);
    const pending = t.session.prompt("Wait forever");
    await until(() => t.requests.length === 3, "select invocation");
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(t.requests.length, 3);
    await t.session.abort();
    await pending;
    assert.ok(t.session.isIdle);
    assert.equal(t.requests.length, 3, "cancellation does not run the provider");
    const journal = join(
      dirname(t.session.sessionManager.getSessionFile()!),
      ".apple-pi-peers",
      t.session.sessionManager.getSessionId(),
      "records",
      "runs.jsonl",
    );
    assert.deepEqual(
      jsonl(journal)
        .filter((record) => record.completion)
        .map((record) => record.completion.outcome),
      ["suspended", "cancelled"],
    );
  } finally {
    await t.done();
  }
});

test("select all observes task state, claim release and peer idle without polling", async () => {
  const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
    fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
  function main(last: string, tool: string | undefined) {
    if (last.includes("Coordinate")) return call("create_task", { title: "Shared gate" });
    if (tool === "create_task") return call("spawn", { name: "Locker", message: "Update the gate" });
    if (tool === "spawn")
      return call("select", {
        all: [
          { task_state: { task: 1, key: "phase", value: { done: true } } },
          { task_status: { task: 1, status: "closed" } },
          { claim_release: "gate-resource" },
          { agent_idle: "Locker" },
        ],
        timeout_ms: 3000,
      });
    if (tool === "select") return call("finish", { message: "Observed all" });
    return fauxAssistantMessage("unexpected foreground");
  }
  function worker(last: string, tool: string | undefined) {
    if (last.includes("Update the gate")) return call("claim", { resource: "gate-resource", task: 1 });
    if (tool === "claim" && last.includes("acquired"))
      return call("task_state", { task: 1, key: "phase", value: { done: true } });
    if (tool === "task_state") return call("set_task_status", { task: 1, status: "closed", outcome: "Done" });
    if (tool === "set_task_status") return call("claim", { resource: "gate-resource", release: true });
    if (tool === "claim") return call("finish", {});
    return fauxAssistantMessage("unexpected");
  }
  const t = await setup((agent, c) => {
    const last = lastText(c);
    const tail = c.messages.at(-1);
    const tool = tail?.role === "toolResult" ? tail.toolName : undefined;
    return agent === "main" ? main(last, tool) : worker(last, tool);
  });
  try {
    await t.session.prompt("Coordinate");
    const waitResult = t.requests
      .filter((r) => r.agent === "main")
      .at(-1)!
      .messages.at(-1);
    assert.match(JSON.stringify(waitResult), /events/);
    assert.match(JSON.stringify(waitResult), /agent_idle/);
    assert.match(JSON.stringify(waitResult), /claim_release/);
    assert.match(JSON.stringify(waitResult), /task_status/);
    assert.equal(t.requests.filter((r) => r.agent === "main").length, 4);
  } finally {
    await t.done();
  }
});

test("nested select observes explicit settled outcomes and relative timer leaves, with stable cursors", async () => {
  const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
    fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
  let firstRun: string;
  function worker(c: Context) {
    if (lastText(c).includes("First assignment")) return call("finish", { result: { count: 4 }, outcome: "success" });
    return call("finish", { result: { why: "unavailable" }, outcome: "failure", status: "blocked" });
  }
  function onSelect(tail: Message | undefined) {
    if (!firstRun) {
      const evidence = (tail as any).details.matched;
      assert.deepEqual(evidence[1], { index: 1, event: { timeout_ms: 15 } });
      const completion = evidence[0].event.any[0].event.agent_completion;
      assert.deepEqual(completion.result, { count: 4 });
      assert.equal(completion.outcome, "success");
      firstRun = completion.runId;
      return call("send", { to: ["Worker"], message: "Second assignment", wake: true });
    }
    const evidence = (tail as any).details.matched;
    assert.equal(evidence[0].index, 1, "old success does not satisfy after cursor");
    assert.deepEqual(evidence[0].event.all[0].event.agent_completion.result, { why: "unavailable" });
    return call("completions", { agent: "Worker" });
  }
  const t = await setup((agent, c) => {
    if (agent === "Worker") return worker(c);
    const tail = c.messages.at(-1);
    const tool = tail?.role === "toolResult" ? tail.toolName : undefined;
    if (lastText(c).includes("Begin nested")) return call("spawn", { name: "Worker", message: "First assignment" });
    if (tool === "spawn")
      return call("select", {
        all: [
          { any: [{ agent_completion: { agent: "Worker", outcome: "success" } }, { timeout_ms: 1000 }] },
          { timeout_ms: 15 },
        ],
        timeout_ms: 2000,
      });
    if (tool === "send")
      return call("select", {
        any: [
          { agent_completion: { agent: "Worker", outcome: "success", after: firstRun } },
          { all: [{ agent_completion: { agent: "Worker", outcome: "failure", after: firstRun } }, { timeout_ms: 10 }] },
        ],
        timeout_ms: 2000,
      });
    if (tool === "select") return onSelect(tail);
    if (tool === "completions") return call("yield", { message: "Observed records" });
    return fauxAssistantMessage("unexpected");
  });
  try {
    await t.session.prompt("Begin nested");
    const history = t.requests
      .filter((r) => r.agent === "main")
      .at(-1)!
      .messages.at(-1) as any;
    assert.equal(history.toolName, "completions");
    assert.equal(history.details.completions.length, 2);
    assert.deepEqual(
      history.details.completions.map((c: any) => c.outcome),
      ["failure", "success"],
    );
    assert.equal(history.details.completions[1].runId, firstRun!);
    assert.ok(BigInt(history.details.cursor) > BigInt(firstRun!));
    const journal = join(dirname(peerFiles(t)[0]!), "records", "runs.jsonl");
    const records = jsonl(journal).filter((record) => record.completion);
    assert.deepEqual(
      records.map((record) => record.completion.outcome),
      ["success", "failure", "suspended"],
    );
    assert.equal(new Set(records.map((record) => record.completion.runId)).size, records.length);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("native nested select rejects malformed descendants rather than arming", async () => {
  const t = await setup((_agent, c) => {
    if (lastText(c).includes("Bad expression"))
      return fauxAssistantMessage(
        fauxToolCall("select", {
          any: [{ all: [{ any: [] }] }],
          timeout_ms: 1000,
        }),
        { stopReason: "toolUse" },
      );
    return fauxAssistantMessage("Done");
  });
  try {
    await t.session.prompt("Bad expression");
    const result = t.requests.at(-1)!.messages.at(-1);
    assert.equal(result?.role, "toolResult");
    assert.ok(result.isError);
    assert.match(JSON.stringify(result.content), /Invalid select event/i);
  } finally {
    await t.done();
  }
});

test("mixed terminal tool batch cannot publish false completion intent", async () => {
  const t = await setup((_agent, c) => {
    if (lastText(c).includes("Mixed batch"))
      return fauxAssistantMessage(
        [fauxToolCall("finish", { outcome: "success", result: "must not publish" }), fauxToolCall("peers", {})],
        { stopReason: "toolUse" },
      );
    return fauxAssistantMessage("Still ran another response");
  });
  try {
    await t.session.prompt("Mixed batch");
    assert.equal(t.session.getLastAssistantText(), "Still ran another response");
    const result = t.requests
      .at(-1)!
      .messages.find((entry) => entry.role === "toolResult" && entry.toolName === "finish");
    assert.equal(result?.role, "toolResult");
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /Call finish or yield alone/);
    const file = join(
      dirname(t.session.sessionManager.getSessionFile()!),
      ".apple-pi-peers",
      t.session.sessionManager.getSessionId(),
      "records",
      "runs.jsonl",
    );
    assert.deepEqual(
      jsonl(file)
        .filter((entry) => entry.completion)
        .map((entry) => entry.completion.outcome),
      ["suspended"],
    );
  } finally {
    await t.done();
  }
});
