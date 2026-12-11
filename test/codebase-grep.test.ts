import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { codebaseGrep } from "../src/codebase-grep.ts";
import { MAX_CODEBASE_FILE_BYTES } from "../src/codebase-files.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const realRg = { skip: spawnSync("rg", ["--version"]).status === 0 ? false : "ripgrep is unavailable" };

function setEnv(t: TestContext, name: string, value: string) {
  const previous = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

function fixture() {
  const cwd = tempDir("codebase-grep-");
  const state = join(cwd, "private [app]{state}");
  mkdirSync(state);
  const put = (path: string, text: string | Buffer) => {
    const at = join(cwd, path);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  };
  return { cwd, state, put };
}

test(
  "ripgrep uses literal smart-case by default, optional regex, and UTF-16 offsets in fresh files",
  realRg,
  async () => {
    const { cwd, state, put } = fixture();
    const path = "nested [path]/odd*{file}?.ts";
    put(path, "head\r\n\ufeff😀é literal.x LITERAL.X\r\n--version\n");
    put("other", "literalAx");
    assert.deepEqual(await codebaseGrep(cwd, state, "literal.x"), {
      matches: [
        {
          path,
          line: 2,
          column: 6,
          text: "\ufeff😀é literal.x LITERAL.X",
          ranges: [
            [5, 14],
            [15, 24],
          ],
        },
      ],
      truncated: false,
    });
    assert.deepEqual((await codebaseGrep(cwd, state, "LITERAL.X")).matches[0]?.ranges, [[15, 24]]);
    assert.deepEqual(
      (await codebaseGrep(cwd, state, "literal.x", true)).matches.map((hit) => hit.path),
      [path, "other"],
    );
    assert.deepEqual((await codebaseGrep(cwd, state, "^", true)).matches[0]?.ranges, [[0, 0]]);
    assert.deepEqual((await codebaseGrep(cwd, state, "(?-u:\\x9F|\\x98)", true)).matches[0]?.ranges, [[1, 3]]);
    assert.equal((await codebaseGrep(cwd, state, "--version")).matches[0]?.line, 3);
    put(path, "updated\n");
    assert.deepEqual(await codebaseGrep(cwd, state, "literal.x"), { matches: [], truncated: false });
    assert.equal((await codebaseGrep(cwd, state, "updated")).matches[0]?.line, 1);
  },
);

test(
  "ripgrep cannot be configured by the workspace and excludes ignored, private, symlink, oversized and binary files",
  realRg,
  async (t) => {
    const { cwd, state, put } = fixture();
    execFileSync("git", ["init", "-q"], { cwd });
    put(".gitignore", "generated/\n*.log\n");
    put("nested/.ignore", "from-ignore\n");
    put("nested/.rgignore", "from-rgignore\n");
    put("bad-rg-config", "--follow\n--no-ignore\n--text\n");
    setEnv(t, "RIPGREP_CONFIG_PATH", join(cwd, "bad-rg-config"));
    const needle = "find me";
    for (const path of [
      "a.txt",
      "b\nnewline.txt",
      ".visible",
      "generated/item",
      "debug.log",
      "nested/from-ignore",
      "nested/from-rgignore",
      "nested/.git/x",
      ".APPLE-PI/x",
      "nested/Node_Modules/x",
      ".apple-pi-save-file",
      "private [app]{state}/nested/secret",
    ])
      put(path, needle);
    put("oversized", `${needle}\n${"x".repeat(MAX_CODEBASE_FILE_BYTES)}`);
    put("binary", `\0${needle}\n`);
    const outside = tempDir("codebase-grep-symlink-");
    writeFileSync(join(outside, "outside"), needle);
    symlinkSync(outside, join(cwd, "link-dir"));
    symlinkSync(join(cwd, "a.txt"), join(cwd, "link-file"));
    assert.deepEqual(
      (await codebaseGrep(cwd, state, needle)).matches.map((hit) => hit.path),
      [".visible", "a.txt", "b\nnewline.txt"],
    );
  },
);

test("pattern errors are readable and rg results stop at bounded line and output limits", realRg, async () => {
  const { cwd, state, put } = fixture();
  await assert.rejects(codebaseGrep(cwd, state, "[", true), /regex parse error/);
  await assert.rejects(codebaseGrep(cwd, state, "\0literal"), /single line/);
  await assert.rejects(codebaseGrep(cwd, state, "😺".repeat(513)), /too long/);
  put("first", "needle\n".repeat(200));
  const exact = await codebaseGrep(cwd, state, "needle");
  assert.equal(exact.matches.length, 200);
  assert.equal(exact.truncated, false);
  put("second", "needle\n");
  const capped = await codebaseGrep(cwd, state, "needle");
  assert.deepEqual(capped, { matches: exact.matches, truncated: true });
  put("z-many-submatches", "z".repeat(600_000));
  assert.deepEqual(await codebaseGrep(cwd, state, "z"), { matches: [], truncated: true });
});

function fakeRg(agentDir: string, source: string) {
  const bin = join(agentDir, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "rg"), `#!${process.execPath}\n${source}\n`, { mode: 0o700 });
}

test("missing installed ripgrep reports an actionable error and never runs a cwd-relative PATH binary", async (t) => {
  const { cwd, state } = fixture();
  setEnv(t, "PATH", ".");
  setEnv(t, "PI_CODING_AGENT_DIR", state);
  writeFileSync(join(cwd, "rg"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
  await assert.rejects(codebaseGrep(cwd, state, "anything"), {
    status: 503,
    message: /Install rg/,
  });
  assert.deepEqual(await codebaseGrep(cwd, state, ""), { matches: [], truncated: false });
});

test("file enumeration is capped before creating exact search globs", async (t) => {
  const { cwd, state } = fixture();
  setEnv(t, "PI_CODING_AGENT_DIR", state);
  fakeRg(
    state,
    `
    const fs = require("node:fs");
    if (process.argv.includes("--files")) {
      const paths = Array.from({ length: 25_000 }, (_, i) => "./file-" + i + "\\0");
      process.stdout.write(paths.join(""));
    } else {
      fs.appendFileSync("glob-log", process.argv.filter((arg) => arg.startsWith("--glob=/file-")).join("\\n") + "\\n");
      process.exitCode = 1;
    }
  `,
  );
  assert.deepEqual(await codebaseGrep(cwd, state, "anything"), { matches: [], truncated: true });
  assert.deepEqual(
    readFileSync(join(cwd, "glob-log"), "utf8").trim().split("\n"),
    Array.from({ length: 20_000 }, (_, i) => `--glob=/file-${i}`),
  );
});

async function waitUntil(predicate: () => boolean) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await setTimeout(10);
  }
  assert.ok(predicate(), "condition did not become true");
}

function gone(pid: number) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

test("grep HTTP is human-only and kills ripgrep on response disconnect", async (t) => {
  const { cwd, state } = fixture();
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "printenv APPLE_PI_TOKEN > token" }), say("ok")],
  });
  const host = await startHost(state, cwd, faux);
  const server = await serve(host, 0, () => {});
  const human = await humanToken(server);
  await send(host, "Mira", "Run the queued action.");
  await settled(host);
  const agent = readFileSync(join(cwd, "token"), "utf8").trim();
  const url = `${server.url}api/codebase/grep`;
  const headers = (token: string) => ({ authorization: `Bearer ${token}` });
  assert.equal((await fetch(`${url}?q=needle`, { headers: headers("bad") })).status, 401);
  assert.equal((await fetch(`${url}?q=needle`, { headers: headers(agent) })).status, 403);
  assert.deepEqual(await (await fetch(url, { headers: headers(human) })).json(), { matches: [], truncated: false });

  setEnv(t, "PI_CODING_AGENT_DIR", state);
  fakeRg(
    state,
    `
    require("node:fs").writeFileSync("rg-pid", String(process.pid));
    setInterval(() => {}, 1000);
  `,
  );
  const disconnected = new AbortController();
  const response = assert.rejects(fetch(`${url}?q=needle`, { headers: headers(human), signal: disconnected.signal }), {
    name: "AbortError",
  });
  const marker = join(cwd, "rg-pid");
  try {
    await waitUntil(() => existsSync(marker));
  } finally {
    disconnected.abort();
  }
  await response;
  const pid = Number(readFileSync(marker, "utf8"));
  assert.ok(pid > 0);
  await waitUntil(() => gone(pid));
});

test("a stalled ripgrep child is killed at the shared search deadline", { timeout: 10_000 }, async (t) => {
  const { cwd, state } = fixture();
  setEnv(t, "PI_CODING_AGENT_DIR", state);
  fakeRg(
    state,
    `
    require("node:fs").writeFileSync("pid", String(process.pid));
    setInterval(() => {}, 1000);
  `,
  );
  assert.deepEqual(await codebaseGrep(cwd, state, "anything"), { matches: [], truncated: true });
  const pid = Number(readFileSync(join(cwd, "pid"), "utf8"));
  assert.ok(pid > 0 && gone(pid));
});
