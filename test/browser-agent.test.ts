import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { Chrome } from "../src/browser-chrome.ts";
import { browserAgent } from "../src/browser-agent.ts";
import { bashExecutable } from "../src/shell.ts";
import { browserShell } from "../src/browser-agent-shell.ts";
import { readJson } from "../src/server-http.ts";

const fixture = `<h1>Example</h1><input aria-label="Name" value="Old"><input aria-label="Private" type=password value="hidden">
<select aria-label="Color"><option>red</option><option>blue</option></select>
<button onclick="this.remove(); document.title='Done'">Submit</button>
<script>Object.defineProperty(HTMLInputElement.prototype,'value',{get(){return 'page override'}})</script>`;

test("agent snapshots and actions use live Chrome nodes and isolated reads", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-agent-"));
  const chrome = new Chrome(dir, {
    popup: () => {},
    closed: () => {},
    changed: () => {},
    crashed: () => assert.fail("Chrome exited"),
  });
  try {
    const page = await chrome.open();
    const { frameTree } = await page.send("Page.getFrameTree");
    await page.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: fixture });
    const run = (action: string, args = {}) => browserAgent(page, { action, ...args });
    const { text } = (await run("snapshot", { interactive: true })) as { text: string };
    assert.doesNotMatch(text, /Example|hidden/);
    const refFor = (name: string) => {
      const match = new RegExp(`(@[\\w-]+) \\w+ "${name}"`).exec(text);
      assert.ok(match, text);
      return match[1]!;
    };
    const ref = refFor("Name"),
      button = refFor("Submit");
    assert.deepEqual(await run("get", { ref, field: "value" }), { value: "Old" });
    await assert.rejects(run("get", { ref: refFor("Private"), field: "value" }), /password/);
    assert.doesNotMatch(JSON.stringify(await run("snapshot")), /hidden|Old/);
    await run("fill", { ref, text: "Apple" });
    await run("type", { text: " 🥧" });
    assert.deepEqual(await run("get", { ref, field: "value" }), { value: "Apple 🥧" });
    await run("fill", { ref, text: "" });
    assert.deepEqual(await run("get", { ref, field: "value" }), { value: "" });
    await run("select", { ref: refFor("Color"), value: "blue" });
    assert.deepEqual(await run("get", { ref: refFor("Color"), field: "value" }), { value: "blue" });
    await run("hover", { ref: button });
    await run("click", { ref: button });
    assert.doesNotMatch(JSON.stringify(await run("text")), /Submit/);
    await assert.rejects(run("click", { ref: button }), /stale/i);
    await assert.rejects(browserAgent(await chrome.open(), { action: "click", ref }), /stale/i);
  } finally {
    await chrome.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("private CLI sends bearer requests and only writes new screenshot files", async () => {
  const shell = browserShell();
  const cwd = mkdtempSync(join(tmpdir(), "pi-cli-"));
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer test-token");
    assert.equal(req.url, "/api/browser-agent");
    const body = await readJson(req);
    if (body.action === "close") res.writeHead(403, { "content-type": "application/json" });
    res.end(
      JSON.stringify(
        body.action === "screenshot" ? { data: "aGk=" } : body.action === "close" ? { error: "not yours" } : body,
      ),
    );
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    assert.equal(shell.path.split(delimiter).slice(1).join(delimiter), process.env.PATH);
    const env = {
      ...process.env,
      PATH: shell.path,
      APPLE_PI_TOKEN: "test-token",
      APPLE_PI_URL: `http://127.0.0.1:${address.port}`,
    };
    const run = (...args: string[]) =>
      promisify(execFile)(bashExecutable(), ["-c", 'apple-pi-browser "$@"', "bash", ...args], { env, cwd });
    const { stdout } = await run("--tab", "abc", "--json", "fill", "@ref", "/path with spaces ' --json $x");
    assert.deepEqual(JSON.parse(stdout), {
      action: "fill",
      id: "abc",
      ref: "@ref",
      text: "/path with spaces ' --json $x",
    });
    await assert.rejects(run("close"), /not yours/);
    await run("screenshot", "test.png");
    assert.equal(readFileSync(join(cwd, "test.png"), "utf8"), "hi");
    await assert.rejects(run("screenshot", "test.png"), /EEXIST/);
  } finally {
    server.close();
    server.closeAllConnections();
    shell.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
