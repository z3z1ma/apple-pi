import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tempDir } from "./harness.ts";

// Exercise the actual published package and runtime registration without invoking a model or using account credentials.
test("Claude Bridge registers the subscription model catalog only when Claude Code reports authentication", () => {
  const home = tempDir("apple-pi-bridge-");
  const executable = join(home, "claude");
  const agentDir = join(home, ".pi", "agent");
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(
    join(agentDir, "claude-bridge.json"),
    JSON.stringify({ provider: { pathToClaudeCodeExecutable: executable } }),
  );
  const adapter = new URL("../src/claude-bridge.ts", import.meta.url).href;
  const run = (loggedIn: boolean) => {
    writeFileSync(executable, `#!/bin/sh\nprintf '%s' '${JSON.stringify({ loggedIn })}'\n`, { mode: 0o700 });
    return spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import assert from 'node:assert/strict';
      import { ModelRuntime } from '@earendil-works/pi-coding-agent';
      import { registerClaudeBridge } from ${JSON.stringify(adapter)};
      const runtime = await ModelRuntime.create({authPath: ${JSON.stringify(join(agentDir, "auth.json"))}, modelsPath: null, refreshOnCreate: false});
      const extension = await registerClaudeBridge(runtime, false);
      assert.equal(Boolean(extension), ${loggedIn});
      assert.equal(runtime.getModels('claude-bridge').length > 0, ${loggedIn});
      if (extension) assert.ok(await runtime.checkAuth('claude-bridge'));
    `,
      ],
      {
        cwd: join(import.meta.dirname, ".."),
        env: { ...process.env, HOME: home, PI_CODING_AGENT_DIR: agentDir },
        encoding: "utf8",
        timeout: 30000,
      },
    );
  };
  for (const loggedIn of [false, true]) {
    const result = run(loggedIn);
    assert.equal(result.status, 0, result.stderr);
  }
});
