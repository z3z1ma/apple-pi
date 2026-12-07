import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

const repo = resolve(import.meta.dirname, "..");
const pi = join(repo, "node_modules/.bin/pi");

test("local native package installs, discovers command, and removes without a web host", { timeout: 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "apple-pi-plugin-"));
  const home = join(root, "home"), profile = join(root, "profile"), cwd = join(root, "work");
  for (const dir of [home, profile, cwd]) mkdirSync(dir);
  writeFileSync(join(profile, "settings.json"), JSON.stringify({ compaction: { enabled: false }, cacheWarming: "off" }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/API_KEY|TOKEN|^PI_|^APPLE_PI_/.test(k))), HOME: home, PI_CODING_AGENT_DIR: profile };
  const options = { cwd, env, encoding: "utf8" as const, timeout: 20_000 };
  const command = (...args: string[]) => {
    const result = spawnSync(pi, ["--agent-dir", profile, ...args], options);
    assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
    return result.stdout + result.stderr;
  };
  async function commands() {
    const child = spawn(pi, ["--agent-dir", profile, "--offline", "--mode", "rpc", "--no-session"], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (data) => stderr += data);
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
        return event.data.commands as { name: string }[];
      }
      assert.fail(`RPC closed before response: ${stderr}`);
    } finally {
      lines.close();
      if (child.exitCode === null) child.kill();
    }
  }
  try {
    command("install", repo);
    assert.ok(command("list").includes(repo));
    assert.ok((await commands()).some(c => c.name === "apple-pi"));
    command("remove", repo);
    assert.ok(!(await commands()).some(c => c.name === "apple-pi"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
