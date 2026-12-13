import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { isNative, packageRoot, resourceFile } from "./layout.ts";

const suffix = process.platform === "win32" ? ".exe" : "";
export const relayAsset = `dist/runtime/hub-${process.platform}-${process.arch}${suffix}`;

// Git installs and nonmatching package platforms compile only on explicit relay
// use. Never run Cargo in the operator's cwd or require write access to npm.
export function buildRelay() {
  const cwd = join(packageRoot, "hub");
  const target = import.meta.filename.endsWith(".ts") ? join(cwd, "target") : join(homedir(), ".cache", "apple-pi-hub");
  const result = spawnSync("cargo", ["build", "--quiet", "--locked", "--release", "--target-dir", target], {
    cwd,
    stdio: "inherit",
  });
  if (result.status !== 0) throw new Error("Cannot build Apple Pi relay. Install a current Rust toolchain with Cargo.");
  return join(target, "release", `apple-pi-hub${suffix}`);
}

export function relayBinary() {
  const asset = resourceFile(relayAsset);
  if (!isNative && (import.meta.filename.endsWith(".ts") || !existsSync(asset))) return buildRelay();
  // Bun embeds assets in a virtual FS. npm can also remove executable bits.
  const directory = mkdtempSync(join(tmpdir(), "apple-pi-relay-"));
  process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
  const executable = join(directory, `hub${suffix}`);
  writeFileSync(executable, readFileSync(asset), { mode: 0o700 });
  return executable;
}
