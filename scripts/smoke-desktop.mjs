// Run after build:desktop on a disposable Windows or Linux desktop. Use the
// unmodified shell and a local-only fixture in place of a signed-in workspace.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

assert.ok(["linux", "win32"].includes(process.platform));
const triple = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/^host: ([\w.-]+)$/m)[1];
const suffix = process.platform === "win32" ? ".exe" : "";
const binary = `apple-pi-desktop${suffix}`;
const root = mkdtempSync(join(tmpdir(), "desktop smoke-"));
try {
  copyFileSync(join("src-tauri/target", triple, "release", binary), join(root, binary));
  execFileSync(
    process.env.BUN || "bun",
    ["build", "--compile", "src-tauri/tests/bridge-host.mjs", "--outfile", join(root, `apple-pi${suffix}`)],
    { stdio: "inherit" },
  );
  execFileSync(join(root, binary), [root], { cwd: root, stdio: "inherit", timeout: 90000 });
  assert.equal(readFileSync(join(root, "result.txt"), "utf8"), "ok");
} finally {
  rmSync(root, { force: true, recursive: true, maxRetries: 5 });
}
