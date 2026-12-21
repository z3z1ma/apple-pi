// Local-only smoke of the standalone artifact without a provider request.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const root = mkdtempSync(join(tmpdir(), "apple-pi-native-smoke-"));
const windows = process.platform === "win32";
const binary = windows ? "apple-pi.exe" : "apple-pi";
const executable = join(root, binary);
let host;
try {
  copyFileSync(
    resolve(process.argv.slice(2).find((arg) => arg !== "--preview") ?? join("dist/native", binary)),
    executable,
  );
  const home = join(root, "home");
  mkdirSync(home);
  // Do not inherit real credentials or Pi settings from the smoke-test operator.
  const env = {
    HOME: home,
    APPLE_PI_STATE_DIR: join(home, ".apple-pi"),
    ...(windows && { SystemRoot: process.env.SystemRoot, USERPROFILE: home, TEMP: root, TMP: root }),
    PATH: process.env.PATH,
    APPLE_PI_DESKTOP: "1",
    PORT: "0",
    APPLE_PI_MODEL: "openai/gpt-4o",
    OPENAI_API_KEY: "smoke-not-a-key",
  };
  function run(...args) {
    const result = spawnSync(executable, args, { cwd: root, env, encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  assert.match(run("--help"), /Usage: apple-pi .*network/);
  assert.match(run("network", "--help"), /Usage: apple-pi network /);
  if (!windows) {
    // Exercise the packaged file/permission APIs without starting a relay or touching the host profile.
    assert.equal(JSON.parse(run("network", "team", "team", "--owner", "alex", "studio", "lab", "gpu")).total, 3);
    const invitation = join("team", "invites", "alex-studio.json");
    const result = run(
      "network",
      "join",
      invitation,
      "--trust-owner",
      "alex",
      "--url",
      "ws://127.0.0.1:5740",
      "--output",
      "client/network.json",
    );
    assert.equal(JSON.parse(result).status, "installed");
    assert.equal(JSON.parse(run("network", "check", "client/network.json")).id, "alex-studio");
  }
  assert.match(run("--version"), /^\d+\.\d+\.\d+/);
  assert.match(run("__check-oauth"), /Bundled OAuth loaders OK/);
  assert.match(run("__check-bedrock"), /Bundled Bedrock loader OK/);
  writeFileSync(
    join(root, "view.json"),
    JSON.stringify({ root: "x", elements: { x: { type: "Text", props: { text: "hello" } } } }),
  );
  assert.match(run("check-view", "view.json"), /can be shown/);
  // Preview is optional on machines without Chrome. Always exercise native dispatch and
  // the embedded driver; opt into full rendering with a system Chrome installation.
  const usage = spawnSync(executable, ["preview-view"], { cwd: root, env, encoding: "utf8", timeout: 10000 });
  assert.equal(usage.status, 2, usage.stderr);
  assert.match(usage.stderr, /preview-view <view.json/);
  if (process.argv.includes("--preview")) {
    const report = JSON.parse(run("preview-view", "view.json", "captures", "--theme", "dark", "--width", "390"));
    assert.equal(report.captures[0].text, "hello");
    assert.deepEqual(report.captures[0].errors, []);
  }
  async function launch(previous) {
    host = spawn(executable, [], { cwd: root, env, stdio: ["pipe", "pipe", "inherit"] });
    const exited = once(host, "exit");
    const output = createInterface({ input: host.stdout });
    const timeout = setTimeout(() => host.kill("SIGKILL"), 30000);
    try {
      let count = 0;
      const ready = new Promise((resolve, reject) => {
        output.on("line", (line) => {
          if (line.startsWith("APPLE_PI_DESKTOP_URL=")) {
            count++;
            resolve(new URL(line.slice("APPLE_PI_DESKTOP_URL=".length)));
          } else console.log(line);
        });
        host.once("exit", (code) => reject(new Error(`host exited before ready: ${code}`)));
        host.once("error", reject);
      });
      const url = await ready;
      if (windows) {
        const second = spawnSync(executable, [], { cwd: root, env, encoding: "utf8", timeout: 10000 });
        assert.equal(second.status, 1, second.stderr);
        assert.match(second.stderr, /Another host owns this profile/);
      }
      const views = readFileSync(join(home, ".apple-pi/reference/views.md"), "utf8");
      assert.match(views, /apple-pi(?:\.exe)?'? preview-view <file> <new-directory>/);
      assert.equal(url.hostname, "127.0.0.1");
      assert.match(url.hash, /^#code=\S+$/);
      // On Intel macOS runners the native SQLite writer can still be starting after
      // the URL is announced. Keep the 30s launch watchdog and never replay a POST.
      const request = async (path, options = {}) => {
        try {
          return await fetch(new URL(path, url), { ...options, signal: AbortSignal.timeout(15000) });
        } catch (cause) {
          throw new Error(`Native smoke: ${options.method ?? "GET"} ${path} failed on launch ${previous.length + 1}`, {
            cause,
          });
        }
      };
      for (const path of ["/", "/app.js", "/app.css", "/frame.js", "/frame.css"]) {
        const response = await request(path);
        assert.equal(response.status, 200, path);
        assert.ok((await response.arrayBuffer()).byteLength > 100, path);
      }
      const doc = "<p>hello</p><script>document.title = 'frame'</script>";
      const frame = await request("/frame", {
        method: "POST",
        headers: { origin: url.origin },
        body: new URLSearchParams({ doc }),
      });
      assert.equal(frame.status, 200);
      assert.equal(await frame.text(), doc);
      assert.match(frame.headers.get("content-security-policy"), /^sandbox allow-scripts; default-src 'none';/);
      assert.equal(frame.headers.get("connection-allowlist"), "()");
      assert.equal(
        (await request("/frame", { method: "POST", headers: { origin: "null" }, body: new URLSearchParams({ doc }) }))
          .status,
        403,
      );
      const session = await request("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: url.hash.slice(6) }),
      });
      assert.equal(session.status, 200);
      const { token } = await session.json();
      const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
      assert.equal((await request("/api/state", { headers })).status, 200);
      // Core prompts must be available with only the binary and an empty workspace/home.
      const catalog = await request("/api/prompts", { headers });
      assert.equal(catalog.status, 200);
      const prompts = await catalog.json();
      assert.ok(prompts.length >= 29 && prompts.every((prompt) => prompt.source === "core"));
      const grill = prompts.find((prompt) => prompt.name === "grill");
      assert.ok(grill, "bundled grill prompt");
      const prompt = await request(`/api/prompts/${encodeURIComponent(grill.id)}`, { headers });
      assert.equal(prompt.status, 200);
      assert.match((await prompt.json()).text, /Grill me on the plan/);
      const sql = (query) =>
        request("/api/tools/introspect", { method: "POST", headers, body: JSON.stringify({ query }) });
      const result = await sql("SELECT 42 AS answer");
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { columns: ["answer"], rows: [[42]] });
      const regex = await sql(
        "SELECT 'ABC' REGEXP '(?i)bc', regexp_extract('a12', '([0-9]+)', 1), regexp_replace('abc', 'b', 'x')",
      );
      assert.deepEqual((await regex.json()).rows, [[1, "12", "axc"]]);
      // Query through the live host reader, not a second standalone SQLite connection.
      const history = await sql("SELECT id, stop, stopped_at IS NOT NULL FROM hosts ORDER BY rowid");
      assert.equal(history.status, 200);
      const { rows } = await history.json();
      assert.deepEqual(
        rows.slice(0, -1),
        previous.map((id) => [id, "deliberate", 1]),
      );
      const [current, stop, stopped] = rows.at(-1);
      assert.ok(current && !previous.includes(current));
      assert.deepEqual([stop, stopped], [null, 0]);
      host.stdin.end();
      assert.deepEqual(await exited, [0, null]);
      assert.equal(count, 1);
      previous.push(current);
    } finally {
      clearTimeout(timeout);
    }
  }
  const previous = [];
  for (let i = 0; i < 3; i++) await launch(previous);
  console.log(
    "Native smoke passed (standalone files, core prompts, HTTP, SQLite persistence across two restarts, graceful EOF).",
  );
} finally {
  if (host && host.exitCode === null && host.signalCode === null) {
    host.kill("SIGKILL");
    await once(host, "exit");
  }
  rmSync(root, { recursive: true, force: true });
}
