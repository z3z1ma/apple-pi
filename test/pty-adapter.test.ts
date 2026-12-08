import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnPty } from "../src/pty-adapter.ts";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean) {
  for (let tries = 0; tries < 200; tries++) {
    if (check()) return;
    await delay(10);
  }
  throw new Error("PTY did not produce expected output");
}

test("PTY receives input, preserves Unicode output, resizes and reports exit", async () => {
  const pty = spawnPty(
    "bash",
    ["--noprofile", "--norc", "-c", "printf 'ready\\n'; read x; stty size; printf 'answer: %s\\n' \"$x\"; exit 7"],
    { cwd: process.cwd(), env: process.env, cols: 80, rows: 24 },
  );
  let output = "";
  pty.onData((text) => (output += text));
  const exit = new Promise<{ exitCode: number; signal?: number }>((resolve) => pty.onExit(resolve));
  try {
    await until(() => output.includes("ready"));
    pty.resize(101, 39);
    assert.equal(pty.cols, 101);
    assert.equal(pty.rows, 39);
    pty.write("こんにちは\r");
    assert.equal((await exit).exitCode, 7);
    assert.match(output, /39 101/);
    assert.match(output, /answer: こんにちは/);
  } finally {
    try {
      process.kill(pty.pid, "SIGKILL");
    } catch {
      /* already exited */
    }
  }
});

test("PTY reports a signal death", async () => {
  const pty = spawnPty("bash", ["--noprofile", "--norc", "-c", "read x"], { env: process.env, cols: 80, rows: 24 });
  const exit = new Promise<{ exitCode: number; signal?: number }>((resolve) => pty.onExit(resolve));
  try {
    process.kill(pty.pid, "SIGTERM");
    assert.equal((await exit).signal, 15);
  } finally {
    try {
      process.kill(pty.pid, "SIGKILL");
    } catch {
      /* already exited */
    }
  }
});
