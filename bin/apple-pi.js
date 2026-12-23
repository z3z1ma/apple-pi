#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (args[0] === "--help" || args[0] === "-h") {
  console.log(
    "Usage: apple-pi [--help | --version | [--headless] [--bind <private-ip:port>] | pair [owner-id] | network <command> | hub <config-path> | check-view [--inline] <file> | preview-view <file> <new-directory> [--fixture file.json] [--width 240..3840] [--theme light|dark]]\nStarts or attaches to your Apple Pi host (~/.apple-pi), opening a view for this directory.\nUse --headless for a server account (no view, automatic port). Use --bind 10.0.0.1:8443 on the host for private HTTPS (automatic certificate, also works with --headless). Run apple-pi pair in a private terminal to pair a phone with a running host. Run apple-pi network --help to set up or join a network.\nOptional network: ~/.config/apple-pi/network.json for the default profile. APPLE_PI_NETWORK_FILE=off disables it.\nEnvironment: APPLE_PI_STATE_DIR, APPLE_PI_MODEL, APPLE_PI_USERS_FILE, APPLE_PI_NETWORK_FILE, PORT, APPLE_PI_TLS_BIND, APPLE_PI_TLS_CERT, APPLE_PI_TLS_KEY, APPLE_PI_PUBLIC_ORIGIN, APPLE_PI_RUNTIME=node|bun.",
  );
} else if (args[0] === "--version") {
  console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
} else {
  let entry = "main";
  if (args[0] === "pair") entry = "pair-cli";
  else if (args[0] === "network") entry = "network-cli";
  else if (args[0] === "hub") entry = "network-hub";
  else if (args[0] === "check-view" || args[0] === "preview-view") {
    entry = args[0] === "check-view" ? "instruments/check" : "instruments/preview";
    args.shift();
    process.argv.splice(2, 1);
  }
  const runtime = new URL(`../dist/runtime/${entry}.js`, import.meta.url);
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
}
