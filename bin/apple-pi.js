#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (args[0] === "--help" || args[0] === "-h") {
  console.log(
    "Usage: apple-pi [--help | --version | hub <config-path> | restore <checkpoint-directory> | check-view [--inline] <file>]\nStarts or attaches to your Apple Pi host (~/.apple-pi), opening a view for this directory.\nOptional network: ~/.config/apple-pi/network.json for the default profile. APPLE_PI_NETWORK_FILE=off disables it.\nEnvironment: APPLE_PI_STATE_DIR, APPLE_PI_MODEL, APPLE_PI_USERS_FILE, APPLE_PI_NETWORK_FILE, PORT, APPLE_PI_PUBLIC_ORIGIN, APPLE_PI_RUNTIME=node|bun.",
  );
} else if (args[0] === "--version") {
  console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
} else {
  const check = args[0] === "check-view";
  if (check) {
    args.shift();
    process.argv.splice(2, 1);
  }
  const runtime = new URL(
    args[0] === "hub"
      ? "../dist/runtime/network-hub.js"
      : check
        ? "../dist/runtime/instruments/check.js"
        : "../dist/runtime/main.js",
    import.meta.url,
  );
  if (!existsSync(fileURLToPath(runtime))) {
    console.error("Apple Pi runtime is missing; reinstall with package lifecycle scripts enabled.");
    process.exitCode = 1;
  } else if (process.env.APPLE_PI_RUNTIME === "bun" && !process.versions.bun) {
    // Explicit experimental Bun runtime; preserve cwd, argv, stdin/stdout and signals.
    const probe = spawnSync("bun", ["--version"], { encoding: "utf8" });
    const [major, minor, patch] = (probe.stdout ?? "").trim().split(".").map(Number);
    if (probe.status !== 0 || !(major > 1 || (major === 1 && (minor > 4 || (minor === 4 && patch >= 5))))) {
      console.error("Experimental Bun runtime requires Bun 1.4.5 or newer.");
      process.exitCode = 1;
    } else {
      const result = spawnSync("bun", [fileURLToPath(runtime), ...args], { stdio: "inherit" });
      process.exitCode = result.status ?? 1;
    }
  } else if (!process.versions.bun && Number(process.versions.node.split(".")[0]) < 26) {
    console.error("Apple Pi requires Node 26 or newer.");
    process.exitCode = 1;
  } else await import(runtime.href);
}
