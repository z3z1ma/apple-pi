import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

const repo = resolve(import.meta.dirname, "..");
const pi = join(repo, "node_modules/.bin/pi");
const pluginCommands = [
  "apple-pi",
  "ap-peers",
  "ap-send",
  "ap-stop",
  "ap-task-state",
  "ap-task-execution",
  "ap-task-budget",
  "ap-claims",
  "ap-claim-release",
  "ap-tasks",
  "ap-task",
  "ap-task-new",
  "ap-task-title",
  "ap-task-status",
  "ap-review",
  "grill",
];
type Command = { name: string; sourceInfo?: { origin?: string; source?: string } };

async function until(check: () => boolean, what: string, ms = 30_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test(
  "local native package installs, discovers command, and removes without a web host",
  { timeout: 60_000 },
  async () => {
    const root = mkdtempSync(join(tmpdir(), "apple-pi-plugin-"));
    const home = join(root, "home"),
      profile = join(root, "profile"),
      cwd = join(root, "work");
    for (const dir of [home, profile, cwd]) mkdirSync(dir);
    writeFileSync(
      join(profile, "settings.json"),
      JSON.stringify({ compaction: { enabled: false }, cacheWarming: "off" }),
    );
    const env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/API_KEY|TOKEN|^PI_|^APPLE_PI_/.test(k))),
      HOME: home,
      PI_CODING_AGENT_DIR: profile,
    };
    const options = { cwd, env, encoding: "utf8" as const, timeout: 20_000 };
    const command = (...args: string[]) => {
      const result = spawnSync(pi, ["--agent-dir", profile, ...args], options);
      assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
      return result.stdout + result.stderr;
    };
    async function commands(...args: string[]) {
      const child = spawn(pi, ["--agent-dir", profile, "--offline", "--mode", "rpc", "--no-session", ...args], {
        cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (data) => (stderr += data));
      const lines = createInterface({ input: child.stdout });
      const exit = new Promise<number | null>((resolve) => child.once("exit", resolve));
      try {
        child.stdin.write(JSON.stringify({ type: "get_commands", id: "smoke" }) + "\n");
        for await (const line of lines) {
          const event = JSON.parse(line);
          if (event.id !== "smoke") continue;
          assert.equal(event.success, true, line);
          child.stdin.end();
          assert.equal(await exit, 0, stderr);
          assert.doesNotMatch(stderr, /Failed to load extension|Error loading extension/i);
          return event.data.commands as Command[];
        }
        throw new Error(`RPC closed before response: ${stderr}`);
      } finally {
        lines.close();
        if (child.exitCode === null) child.kill();
      }
    }
    try {
      const oneShot = await commands("-e", repo);
      for (const name of pluginCommands) {
        const command = oneShot.find((c) => c.name === name);
        assert.ok(command, `one-shot package discovery provides /${name}`);
        assert.equal(command.sourceInfo?.origin, name === "grill" ? "package" : "top-level");
      }
      command("install", repo);
      assert.ok(command("list").includes(repo));
      const installed = await commands();
      for (const name of pluginCommands) {
        const command = installed.find((c) => c.name === name);
        assert.ok(command, `installed package provides /${name}`);
        assert.equal(command.sourceInfo?.origin, "package");
      }
      command("remove", repo);
      const removed = await commands();
      for (const name of pluginCommands)
        assert.ok(!removed.some((c) => c.name === name), `removed package no longer provides /${name}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("the bundled CLI creates a peer on the same configured provider runtime", { timeout: 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "apple-pi-cli-peer-"));
  const home = join(root, "home"),
    profile = join(root, "profile"),
    cwd = join(root, "work");
  for (const dir of [home, profile, cwd]) mkdirSync(dir);
  writeFileSync(
    join(profile, "settings.json"),
    JSON.stringify({ compaction: { enabled: false }, cacheWarming: "off" }),
  );
  const requests: any[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (data) => (body += data));
    request.on("end", () => {
      const payload = JSON.parse(body);
      requests.push(payload);
      const transcript = JSON.stringify(payload.messages);
      const peer = transcript.includes("Your name is CliPeer.");
      const first = !peer && !transcript.includes("Started CliPeer");
      response.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta: object, finishReason: string | null = null) =>
        `data: ${JSON.stringify({
          id: "chatcmpl-loopback",
          object: "chat.completion.chunk",
          created: 1,
          model: "loopback-test",
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`;
      const delta = first
        ? {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                index: 0,
                id: "call_start",
                type: "function",
                function: {
                  name: "start",
                  arguments: JSON.stringify({ name: "CliPeer", message: "Reply from the peer." }),
                },
              },
            ],
          }
        : { role: "assistant", content: peer ? "Peer response through loopback." : "Foreground finished." };
      response.write(chunk(delta));
      response.write(chunk({}, first ? "tool_calls" : "stop"));
      response.write(
        `data: ${JSON.stringify({
          id: "chatcmpl-loopback",
          object: "chat.completion.chunk",
          created: 1,
          model: "loopback-test",
          choices: [],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        })}\n\n`,
      );
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  writeFileSync(
    join(profile, "models.json"),
    JSON.stringify({
      providers: {
        loopback: {
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          api: "openai-completions",
          apiKey: "dummy",
          models: [
            {
              id: "loopback-test",
              name: "Loopback Test",
              reasoning: false,
              input: ["text"],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: 128_000,
              maxTokens: 4096,
            },
          ],
        },
      },
    }),
  );
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/API_KEY|TOKEN|^PI_|^APPLE_PI_/.test(k))),
    HOME: home,
    PI_CODING_AGENT_DIR: profile,
  };
  const installed = spawnSync(pi, ["--agent-dir", profile, "install", repo], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(installed.status, 0, installed.stderr);
  const child = spawn(
    pi,
    [
      "--agent-dir",
      profile,
      "--offline",
      "--mode",
      "rpc",
      "--model",
      "loopback/loopback-test",
      "--no-skills",
      "--no-prompt-templates",
      "--no-themes",
      "--no-context-files",
    ],
    { cwd, env, stdio: ["pipe", "pipe", "pipe"] },
  );
  let stderr = "";
  const events: any[] = [];
  child.stderr.on("data", (data) => (stderr += data));
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => events.push(JSON.parse(line)));
  const exit = new Promise<number | null>((resolve) => child.once("exit", resolve));
  try {
    child.stdin.write(JSON.stringify({ id: "prompt", type: "prompt", message: "Begin CLI peer" }) + "\n");
    await until(
      () => requests.length >= 3 && events.some((e) => e.id === "prompt"),
      "foreground and peer provider requests",
    );
    assert.equal(events.find((e) => e.id === "prompt").success, true);
    const peer = requests.find((r) => JSON.stringify(r.messages).includes("Your name is CliPeer."));
    assert.ok(peer, "the independently created SDK peer reached the CLI-configured loopback provider");
    assert.equal(peer.model, "loopback-test");
    const expectedTools = [
      "spawn",
      "fork",
      "send",
      "select",
      "exit",
      "yield",
      "runs",
      "peers",
      "task_create",
      "task_rename",
      "task_join",
      "task_leave",
      "task_status",
      "task_results",
      "task_control",
      "task_budget",
      "state",
      "lock",
      "tasks",
      "read_task",
      "link",
      "introspect",
      "verify",
      "ask_human",
      "checkpoint",
      "stats",
    ];
    for (const payload of [requests[0], peer]) {
      const names = payload.tools.map((tool: { function: { name: string } }) => tool.function.name);
      for (const name of expectedTools)
        assert.ok(names.includes(name), `native provider tool inventory includes ${name}`);
      for (const alias of [
        "completions",
        "create_task",
        "set_task_title",
        "work_on",
        "leave_task",
        "set_task_status",
        "task_completions",
        "task_execution",
        "task_state",
        "claim",
        "context_checkpoint",
        "diagnostics",
        "finish",
        "start",
      ])
        assert.ok(!names.includes(alias), `legacy alias ${alias} is not advertised`);
    }

    assert.ok(
      !JSON.stringify(peer.messages).includes("Begin CLI peer"),
      "a fresh peer inherits no foreground conversation",
    );
    assert.match(JSON.stringify(peer.messages.at(-1)), /From: main\\nReply from the peer\./);
    assert.ok(
      requests.some((r) => JSON.stringify(r.messages.at(-1)).includes("Started CliPeer")),
      "the foreground received the native start tool result",
    );

    child.stdin.write(JSON.stringify({ id: "state", type: "get_state" }) + "\n");
    await until(() => events.some((e) => e.id === "state"), "the native session state");
    const state = events.find((e) => e.id === "state");
    assert.equal(state.success, true);
    assert.equal(state.data.autoCompactionEnabled, false);
    const peerDir = join(dirname(state.data.sessionFile), ".apple-pi-peers", state.data.sessionId);
    await until(
      () =>
        readdirSync(peerDir).some(
          (file) =>
            file.endsWith(".jsonl") &&
            readFileSync(join(peerDir, file), "utf8").includes("Peer response through loopback."),
        ),
      "the peer's persistent native record",
    );
    await until(
      () =>
        events.some(
          (e) =>
            e.type === "message_end" &&
            e.message?.role === "assistant" &&
            JSON.stringify(e.message.content).includes("Foreground finished."),
        ),
      "the foreground to settle",
    );

    child.stdin.write(JSON.stringify({ id: "list", type: "prompt", message: "/ap-peers" }) + "\n");
    await until(
      () =>
        events.some((e) => e.id === "list") &&
        events.some(
          (e) =>
            e.type === "extension_ui_request" &&
            e.method === "notify" &&
            e.message.includes("CliPeer") &&
            e.message.includes(".jsonl"),
        ),
      "the human peer-list command",
    );
    assert.equal(events.find((e) => e.id === "list").data.disposition, "handled");

    child.stdin.write(
      JSON.stringify({ id: "human-send", type: "prompt", message: "/ap-send CliPeer Human follow-up" }) + "\n",
    );
    await until(
      () =>
        requests.length >= 4 &&
        events.some((e) => e.id === "human-send") &&
        events.some(
          (e) =>
            e.type === "extension_ui_request" &&
            e.method === "notify" &&
            e.message.startsWith("Accepted for CliPeer ("),
        ),
      "the human send to wake the peer",
    );
    assert.equal(events.find((e) => e.id === "human-send").data.disposition, "handled");
    assert.match(JSON.stringify(requests[3].messages.at(-1)), /From: human\\nHuman follow-up/);
    assert.ok(
      events.some(
        (e) =>
          e.type === "extension_ui_request" && e.method === "notify" && e.message.startsWith("Accepted for CliPeer ("),
      ),
    );

    child.stdin.write(JSON.stringify({ id: "stop", type: "prompt", message: "/ap-stop CliPeer" }) + "\n");
    await until(
      () =>
        events.some((e) => e.id === "stop") &&
        events.some(
          (e) => e.type === "extension_ui_request" && e.method === "notify" && e.message === "Stopped CliPeer.",
        ),
      "the human stop command",
    );
    assert.equal(events.find((e) => e.id === "stop").data.disposition, "handled");
    assert.match(
      stderr,
      /Host-provided extension packages must be declared in peerDependencies/,
      "the known root-package dependency warning remains explicit",
    );
    assert.doesNotMatch(stderr, /Failed to load extension|Error loading extension/i);
    child.stdin.end();
    assert.equal(await exit, 0, stderr);
  } finally {
    lines.close();
    if (child.exitCode === null) child.kill();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});
