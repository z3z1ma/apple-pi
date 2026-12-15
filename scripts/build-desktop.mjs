// Always bundle the sidecar built on this machine, not one left by another target.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const bundle = { darwin: "app", linux: "deb", win32: "nsis" }[process.platform];
if (!bundle) throw new Error(`Unsupported desktop platform: ${process.platform}`);
const triple = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/^host: ([\w.-]+)$/m)?.[1];
if (!triple) throw new Error("No native Rust toolchain found");
const npm = process.env.npm_execpath;
if (!npm) throw new Error("Use npm run build:desktop");
const options = { cwd: root, stdio: "inherit" };
execFileSync(process.env.BUN || "bun", ["scripts/build-native.ts"], options);
const suffix = process.platform === "win32" ? ".exe" : "";
const directory = join(root, "src-tauri/binaries");
mkdirSync(directory, { recursive: true });
const staged = join(directory, `apple-pi-${triple}${suffix}`);
copyFileSync(join(root, `dist/native/apple-pi${suffix}`), staged);
if (!suffix) chmodSync(staged, 0o755);
// npm.cmd is not an executable on Windows. Invoke npm's JS entry point directly.
execFileSync(
  process.execPath,
  [
    npm,
    "exec",
    "--yes",
    "--package=@tauri-apps/cli@2.13.0",
    "--",
    "tauri",
    "build",
    "--bundles",
    bundle,
    "--target",
    triple,
    "--",
    "--locked",
  ],
  options,
);
