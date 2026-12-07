import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { rows, tempDir, until } from "./harness.ts";

const MAIN = join(import.meta.dirname, "..", "src", "main.ts");

// The environment of a shell with no provider key, an isolated state directory, and an `open` that records what it
// was asked to open instead of opening a browser.
function environment(stateDir: string) {
  const bin = tempDir("apple-pi-bin-");
  writeFileSync(join(bin, "open"), `#!/bin/sh\necho "$@" >> ${join(bin, "opened")}\n`);
  chmodSync(join(bin, "open"), 0o755);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/_API_KEY$|^APPLE_PI_/.test(name)));
  return { env: { ...env, PATH: `${bin}:${process.env.PATH}`, HOME: stateDir, APPLE_PI_STATE_DIR: stateDir, PORT: "0" }, opened: join(bin, "opened") };
}

test("src/main.ts without a key names the variable and exits; with one it serves the page and the state, opens sign-in links, refuses a second host and stops cleanly on SIGINT", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const cwd = tempDir("apple-pi-work-");
  const { env, opened } = environment(stateDir);

  const keyless = spawnSync(process.execPath, [MAIN], { cwd, env, encoding: "utf8", timeout: 30000 });
  assert.equal(keyless.status, 1);
  assert.match(keyless.stderr, /Model fireworks\/accounts\/fireworks\/models\/kimi-k3p1-pro is not usable: FIREWORKS_API_KEY is not set\./);

  const keyed = { ...env, FIREWORKS_API_KEY: "not-a-real-key" };
  const child = spawn(process.execPath, [MAIN], { cwd, env: keyed, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
  try {
    const url = (await until(() => /UI: (\S+)/.exec(out)?.[1], "the host's URL", 30000))!;
    const first = (await until(() => /Sign in: (\S+)/.exec(out)?.[1], "a sign-in link"))!;
    assert.match(await (await fetch(url)).text(), /<html/i, "the page");
    const code = new URLSearchParams(new URL(first).hash.slice(1)).get("code");
    const { token } = (await (await fetch(`${url}api/session`, { method: "POST", body: JSON.stringify({ code }) })).json()) as { token: string };
    const state = (await (await fetch(`${url}api/state`, { headers: { authorization: `Bearer ${token}` } })).json()) as { host: { pid: number }; trajectories: unknown[] };
    assert.equal(state.host.pid, child.pid);
    assert.equal(state.trajectories.length, 1, "a fresh state directory starts with one agent");

    child.stdin.write("\n");
    await until(() => out.match(/Sign in: /g)!.length === 2, "a second sign-in link on Enter");
    await until(() => readFileSync(opened, { encoding: "utf8", flag: "a+" }).trim().split("\n").length === 2, "both links opened");

    const second = spawnSync(process.execPath, [MAIN], { cwd, env: keyed, encoding: "utf8", timeout: 30000 });
    assert.equal(second.status, 1);
    assert.match(second.stderr, new RegExp(`State directory ${stateDir} is owned by running host pid ${child.pid}\\.`));

    child.kill("SIGINT");
    assert.equal(await exited, 0);
    assert.match(out, /Stopping host\.\.\.\nHost stopped\./);
    assert.deepEqual(rows(stateDir, `SELECT stop FROM hosts WHERE pid = ${child.pid}`), [["deliberate"]]);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
});
