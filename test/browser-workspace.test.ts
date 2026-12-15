import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { scriptedProvider, serve, startHost, tempDir, send, call, say, until, settled } from "./harness.ts";

// Requires a macOS GUI session, Xcode tools and the built workspace. No real
// model, external sites, manual approval or Playwright bridge substitutes.
test(
  "CLI opens and edits a native background tab before the person watches and takes over",
  { skip: process.platform !== "darwin" || process.env.APPLE_PI_NATIVE_BROWSER !== "1" },
  async (t) => {
    const binary = join(tempDir("native-browser-"), "workspace");
    execFileSync("clang", [
      "-Wall",
      "-Wextra",
      "-Werror",
      "-fobjc-arc",
      "-framework",
      "Cocoa",
      "-framework",
      "WebKit",
      "-Isrc-tauri/src",
      "src-tauri/src/local-browser.m",
      "src-tauri/src/browser-pane.m",
      "src-tauri/src/browser-access.m",
      "src-tauri/tests/browser-workspace.m",
      "-o",
      binary,
    ]);
    const site = createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
      res.end(
        `<input aria-label="City"><button onclick="document.title=document.querySelector('input').value">Publish</button><title>Draft</title>`,
      );
    });
    site.listen(0, "127.0.0.1");
    await once(site, "listening");
    t.after(() => {
      site.close();
      site.closeAllConnections();
    });
    const addr = site.address();
    assert.ok(addr && typeof addr !== "string");
    const command = `set -e
id=$(apple-pi-browser open http://127.0.0.1:${addr.port})
for i in {1..10}; do
  snap=$(apple-pi-browser --tab "$id" snapshot -i || true)
  if [[ "$snap" == *textbox* ]]; then break; fi
  sleep .1
done
apple-pi-browser --tab "$id" fill "$(echo "$snap" | awk '/textbox/{print $1}')" Oslo
apple-pi-browser --tab "$id" click "$(echo "$snap" | awk '/button/{print $1}')"`;
    const { faux } = scriptedProvider({ Mira: [call("bash", { command }), say("Done")] });
    const host = await startHost(tempDir("local-state-"), tempDir("local-work-"), faux);
    const server = await serve(host, 0, () => {});
    const child = spawn(binary, [], { stdio: ["pipe", "inherit", "inherit"] });
    const exited = once(child, "exit");
    t.after(() => {
      if (child.exitCode === null) child.kill();
    });
    child.stdin.end(server.launch(host.cwd, "solo", true));
    await until(() => host.browsers.local.native(), "desktop connected");
    await send(host, "Mira", "Publish");
    await settled(host);
    assert.deepEqual(await exited, [0, null]);
    assert.deepEqual(await host.browsers.agent("Mira", { action: "list" }), { tabs: [] });
  },
);
