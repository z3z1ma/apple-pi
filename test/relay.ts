import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildRelay } from "../src/hub-binary.ts";
import type { HubConfig } from "../src/network-link.ts";

let executable: string;
// Always exercise the production Rust server, including in SSH and host tests.
export async function serveHub(config: HubConfig, port: number, prebuilt?: string, metrics?: (row: unknown) => void) {
  const binary = prebuilt ?? (executable ??= buildRelay());
  const directory = mkdtempSync(join(tmpdir(), "hub-roster-"));
  try {
    const path = join(directory, "hub.json");
    writeFileSync(path, JSON.stringify(config), { mode: 0o600 });
    const child = spawn(binary, [path], {
      env: { ...process.env, PORT: String(port), ...(metrics && { APPLE_PI_HUB_METRICS: "1" }) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      log = (log + chunk).slice(-4096);
    });
    if (metrics) {
      createInterface({ input: child.stderr }).on("line", (line) => {
        if (line.startsWith('{"hubMetrics":')) metrics(JSON.parse(line));
      });
    }
    const exited = once(child, "exit");
    const close = async () => {
      if (!child.killed) child.kill();
      await exited;
      rmSync(directory, { recursive: true, force: true });
    };
    try {
      const [line] = await Promise.race([once(child.stdout, "data"), exited]);
      const url = /ws:\/\/127\.0\.0\.1:\d+/.exec(String(line))?.[0];
      if (!url) throw new Error("Rust relay exited before listening.");
      return { url, close, path, log: () => log };
    } catch (error) {
      await close();
      throw error;
    }
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
