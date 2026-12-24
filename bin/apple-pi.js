#!/usr/bin/env node
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const runtime = new URL("../dist/runtime/cli.js", import.meta.url);
if (!existsSync(fileURLToPath(runtime))) {
  console.error("Apple Pi runtime is missing; reinstall with package lifecycle scripts enabled.");
  process.exitCode = 1;
} else if (process.env.APPLE_PI_RUNTIME === "bun" && !process.versions.bun) {
  // Explicit Bun runtime; preserve cwd, argv, stdin/stdout and signals.
  const probe = spawnSync("bun", ["--version"], { encoding: "utf8" });
  const [major, minor, patch] = (probe.stdout ?? "").trim().split(".").map(Number);
  if (probe.status !== 0 || !(major > 1 || (major === 1 && (minor > 4 || (minor === 4 && patch >= 5))))) {
    console.error("Apple Pi requires Bun 1.4.5 or newer when APPLE_PI_RUNTIME=bun.");
    process.exitCode = 1;
  } else {
    const result = spawnSync("bun", [fileURLToPath(runtime), ...args], { stdio: "inherit" });
    process.exitCode = result.status ?? 1;
  }
} else if (!process.versions.bun && Number(process.versions.node.split(".")[0]) < 26) {
  console.error("Apple Pi requires Node 26 or newer.");
  process.exitCode = 1;
} else await import(runtime.href);
