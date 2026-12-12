import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  codebaseEntries,
  codebaseFile,
  codebaseSearch,
  MAX_CODEBASE_FILE_BYTES,
  saveCodebaseFile,
} from "../src/codebase-files.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

function fixture() {
  const cwd = tempDir("codebase-");
  const state = join(cwd, "host-state");
  mkdirSync(state);
  const put = (path: string, text: string | Buffer) => {
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  return { cwd, state, put };
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd });

test("directory pages and ranked search show tracked and untracked regular files, not Git-ignored or private folders", async () => {
  const { cwd, state, put } = fixture();
  git(cwd, "init", "-q");
  put(".gitignore", "generated/\n*.log\n");
  put("src/api.ts", "a");
  put("src/api-client.ts", "b");
  put("docs/about-api.ts", "c");
  put("src/debug.log", "ignored");
  put("generated/api.ts", "ignored");
  put("node_modules/api.ts", "excluded");
  put(".apple-pi/api.ts", "excluded");
  put("host-state/api.ts", "excluded");
  git(cwd, "add", "src/api.ts");
  symlinkSync(join(cwd, "src/api.ts"), join(cwd, "alias.ts"));
  const root = await codebaseEntries(cwd, state, "", 1);
  assert.deepEqual(root, { entries: [{ name: "docs", path: "docs", dir: true }], total: 3 });
  assert.deepEqual((await codebaseEntries(cwd, state, "", 2, 1)).entries, [
    { name: "src", path: "src", dir: true },
    { name: ".gitignore", path: ".gitignore", dir: false },
  ]);
  assert.deepEqual(
    (await codebaseEntries(cwd, state, "src")).entries.map((entry) => entry.path),
    ["src/api-client.ts", "src/api.ts"],
  );
  assert.deepEqual((await codebaseSearch(cwd, state, "api.ts")).paths, [
    "src/api.ts",
    "docs/about-api.ts",
    "src/api-client.ts",
  ]);
  assert.deepEqual((await codebaseSearch(cwd, state, "sapi-c")).paths, ["src/api-client.ts"]);
});

test("FZF v2 scores word boundaries and supports smart case, exact terms and exclusions", async () => {
  const { cwd, state, put } = fixture();
  for (const path of ["z/api-long.ts", "xapin", "a/api-long.ts", "a/Api_LONG.ts", "a-p-i.txt"]) put(path, "");
  // Equal FZF scores are ordered by path length and then lexically, independent of enumeration order.
  assert.deepEqual((await codebaseSearch(cwd, state, "api")).paths, [
    "a/Api_LONG.ts",
    "a/api-long.ts",
    "z/api-long.ts",
    "a-p-i.txt",
    "xapin",
  ]);
  assert.deepEqual(await codebaseSearch(cwd, state, "Api ts$"), {
    paths: ["a/Api_LONG.ts"],
    matches: { "a/Api_LONG.ts": [2, 3, 4, 11, 12] },
  });
  assert.deepEqual(await codebaseSearch(cwd, state, "'api !long"), { paths: ["xapin"], matches: { xapin: [1, 2, 3] } });
  assert.deepEqual(await codebaseSearch(cwd, state, "!api"), { paths: ["a-p-i.txt"], matches: { "a-p-i.txt": [] } });
});

test("FZF match positions index original Unicode code points, not normalized UTF-16 units", async () => {
  const { cwd, state, put } = fixture();
  const path = "🐙/cafe\u0301.ts";
  put(path, "");
  put("__proto__", "");
  assert.deepEqual(await codebaseSearch(cwd, state, "🐙 ts$"), {
    paths: [path],
    matches: { [path]: [0, 8, 9] },
  });
  assert.deepEqual(await codebaseSearch(cwd, state, "'café"), {
    paths: [path],
    matches: { [path]: [2, 3, 4, 5, 6] },
  });
  assert.deepEqual(await codebaseSearch(cwd, state, ""), {
    paths: ["__proto__", path],
    matches: { ["__proto__"]: [], [path]: [] },
  });
});

test("cancellable batched ranking fills the result limit despite stale Git entries", async () => {
  const { cwd, state, put } = fixture();
  git(cwd, "init", "-q");
  for (let i = 0; i < 140; i++) {
    put(`api${String(i).padStart(3, "0")}.ts`, "");
    put(`deeper/api${String(i).padStart(3, "0")}.ts`, "");
  }
  git(cwd, "add", "--", ".");
  for (let i = 0; i < 140; i++) unlinkSync(join(cwd, `api${String(i).padStart(3, "0")}.ts`));
  const full = await codebaseSearch(cwd, state, "api");
  assert.equal(full.paths.length, 100);
  assert.equal(full.paths[0], "deeper/api000.ts");
  assert.equal(full.paths.at(-1), "deeper/api099.ts");
  assert.equal(Object.keys(full.matches).length, 100);

  let stopped = false;
  let checks = 0;
  const aborted = await codebaseSearch(cwd, state, "api", () => {
    // Schedule the cancellation after Git enumeration; a rank batch must yield for it to run.
    if (++checks === 2)
      setImmediate(() => {
        stopped = true;
      });
    return stopped;
  });
  assert.equal(stopped, true);
  assert.deepEqual(aborted, { paths: [], matches: {} });
});

test("Git tree sees empty nonignored directories and literal unusual names, with tracked paths still visible", async () => {
  const { cwd, state, put } = fixture();
  git(cwd, "init", "-q");
  put(".gitignore", "ignored/\ntracked/\n*.log\n");
  mkdirSync(join(cwd, "ignored"));
  mkdirSync(join(cwd, "empty"));
  put("only-ignored/error.log", "ignored");
  put("tracked/a.ts", "tracked");
  put("tracked/b.ts", "ignored");
  put(":odd*name.ts", "literal");
  git(cwd, "add", "-f", "tracked/a.ts");
  const names = (await codebaseEntries(cwd, state, "")).entries.map((entry) => entry.name);
  assert.deepEqual(new Set(names), new Set([".gitignore", "empty", "only-ignored", "tracked", ":odd*name.ts"]));
  assert.deepEqual(
    (await codebaseEntries(cwd, state, "tracked")).entries.map((entry) => entry.name),
    ["a.ts"],
  );
  assert.deepEqual((await codebaseSearch(cwd, state, "odd")).paths, [":odd*name.ts"]);
});

test("non-Git workspace searches regular files without descending into symlinks or metadata", async () => {
  const { cwd, state, put } = fixture();
  const outside = tempDir("codebase-outside-");
  writeFileSync(join(outside, "private.ts"), "outside");
  put("one/two.ts", "nested");
  put("one/.git/private.ts", "excluded");
  put(".apple-pi/private.ts", "excluded");
  put("host-state/private.ts", "excluded");
  symlinkSync(outside, join(cwd, "escape"));
  assert.deepEqual((await codebaseSearch(cwd, state, "")).paths, ["one/two.ts"]);
  for (const path of [
    "../private.ts",
    "/etc/hosts",
    "escape/private.ts",
    "one/../one/two.ts",
    "one/.git/private.ts",
    ".apple-pi/private.ts",
    "host-state/private.ts",
    "HOST-STATE/private.ts",
  ]) {
    assert.throws(() => codebaseFile(cwd, state, path));
    assert.throws(() => saveCodebaseFile(cwd, state, { path, text: "no", revision: `sha256:${"0".repeat(64)}` }));
  }
  assert.equal(readFileSync(join(outside, "private.ts"), "utf8"), "outside");
});

test("byte-precise revisions protect stale edits and preserve line endings, Unicode, BOM and executable mode", () => {
  const { cwd, state, put } = fixture();
  const path = "src/run.sh";
  const file = join(cwd, path);
  const original = "\ufeff#!/bin/sh\r\necho café\r\n";
  put(path, original);
  chmodSync(file, 0o755);
  const opened = codebaseFile(cwd, state, path);
  assert.equal(opened.text, original);
  assert.match(opened.revision, /^sha256:[a-f0-9]{64}$/);
  const text = original.replace("café", "☕");
  const saved = saveCodebaseFile(cwd, state, { path, text, revision: opened.revision });
  assert.equal(saved.ok, true);
  assert.equal(readFileSync(file, "utf8"), text);
  assert.equal(statSync(file).mode & 0o777, 0o755);
  assert.notEqual(saved.revision, opened.revision);
  put(path, "external\n");
  assert.deepEqual(saveCodebaseFile(cwd, state, { path, text: "stale", revision: saved.revision }), {
    ok: false,
    conflict: true,
    text: "external\n",
    revision: codebaseFile(cwd, state, path).revision,
  });
  assert.deepEqual(readdirSync(dirname(file)), ["run.sh"]);
  assert.equal(readFileSync(file, "utf8"), "external\n");
});

test("atomic saves notify the containing directory and do not modify other hard links", async () => {
  const { cwd, state, put } = fixture();
  put("file.txt", "old");
  const outside = join(tempDir("codebase-hardlink-"), "outside.txt");
  linkSync(join(cwd, "file.txt"), outside);
  const revision = codebaseFile(cwd, state, "file.txt").revision;
  const watcher = watch(cwd);
  try {
    const changed = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("No parent directory change event")), 2000);
      watcher.on("change", (_event, file) => {
        if (file === "file.txt") {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    assert.equal(saveCodebaseFile(cwd, state, { path: "file.txt", text: "new", revision }).ok, true);
    await changed;
    assert.equal(readFileSync(outside, "utf8"), "old");
    assert.equal(readFileSync(join(cwd, "file.txt"), "utf8"), "new");
  } finally {
    watcher.close();
  }
});

test("binary, oversized, malformed and nonregular content cannot be edited", () => {
  const { cwd, state, put } = fixture();
  put("null.bin", Buffer.from([1, 0, 2]));
  put("invalid.bin", Buffer.from([0xff, 0xfe]));
  put("large.txt", Buffer.alloc(MAX_CODEBASE_FILE_BYTES + 1, 65));
  put("file.txt", "text");
  const revision = codebaseFile(cwd, state, "file.txt").revision;
  for (const path of ["null.bin", "invalid.bin", "large.txt", "", "missing.txt"]) {
    assert.throws(() => codebaseFile(cwd, state, path));
    assert.throws(() => saveCodebaseFile(cwd, state, { path, text: "overwrite", revision }));
  }
  for (const text of ["\0", "\ud800", "a".repeat(MAX_CODEBASE_FILE_BYTES + 1), null, 12]) {
    assert.throws(() => saveCodebaseFile(cwd, state, { path: "file.txt", text, revision }));
  }
  assert.throws(() => saveCodebaseFile(cwd, state, { path: "file.txt", text: "new" }));
  assert.equal(readFileSync(join(cwd, "file.txt"), "utf8"), "text");
});

test("Codebase HTTP route is human-only and concurrent browser saves share one revision guard", async () => {
  const { cwd, state, put } = fixture();
  put("readme.md", "original");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "printenv APPLE_PI_TOKEN > token" }), say("ok")],
  });
  const host = await startHost(state, cwd, faux);
  const server = await serve(host, 0, () => {});
  const human = await humanToken(server);
  await send(host, "Mira", "Run the queued action.");
  await settled(host);
  const agent = readFileSync(join(cwd, "token"), "utf8").trim();
  const request = (path: string, token: string, body?: unknown) =>
    fetch(`${server.url}api/codebase/${path}`, {
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    });
  for (const route of ["entries", "search?q=readme", "file?path=readme.md"]) {
    assert.equal((await request(route, "unknown")).status, 401);
    assert.equal((await request(route, agent)).status, 403);
    assert.equal((await request(route, human)).status, 200);
  }
  assert.deepEqual(await (await request("search?q=readme", human)).json(), {
    paths: ["readme.md"],
    matches: { "readme.md": [0, 1, 2, 3, 4, 5] },
  });
  assert.equal((await request("entries?count=oops", human)).status, 400);
  const opened = await (await request("file?path=readme.md", human)).json();
  const body = { path: "readme.md", revision: opened.revision, identity: opened.identity, text: "browser one" };
  assert.equal((await request("file", agent, body)).status, 403);
  assert.equal((await request("file", human, body)).status, 400, "untargeted saves fail closed");
  const target = `file?root=${encodeURIComponent(cwd)}`;
  const changes = await Promise.all([
    request(target, human, body),
    request(target, human, { ...body, text: "browser two" }),
  ]);
  assert.deepEqual(
    changes.map((response) => response.status).sort((a, b) => a - b),
    [200, 409],
  );
  const current = await (await request("file?path=readme.md", human)).json();
  assert.deepEqual(await changes.find((response) => response.status === 409)!.json(), {
    ok: false,
    conflict: true,
    text: current.text,
    revision: current.revision,
  });
});
