// Launch only the standalone Rust relay, never the development host or provider runtime.
import { spawn } from "node:child_process";
import { relayBinary } from "./hub-binary.ts";

const [command, file, ...rest] = process.argv.slice(2);
if (command !== "hub" || !file || rest.length) throw new Error("Usage: apple-pi hub <config-path>");
const child = spawn(relayBinary(), [file], { stdio: "inherit" });
process.once("SIGINT", () => child.kill("SIGINT"));
process.once("SIGTERM", () => child.kill("SIGTERM"));
child.once("exit", (code) => {
  process.exitCode = code ?? 1;
});
