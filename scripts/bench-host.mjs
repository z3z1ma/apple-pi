// Import the host only in a clean process. Neither inherited credentials nor profile settings belong in a benchmark.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const home = mkdtempSync(join(tmpdir(), "apple-pi-bench-"));
try {
  const run = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("../test/long-perf.ts", import.meta.url)), ...process.argv.slice(2)],
    {
      stdio: "inherit",
      cwd: home,
      env: { HOME: home, PATH: process.env.PATH, TMPDIR: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot },
    },
  );
  if (run.error) throw run.error;
  if (run.signal) console.error(`Benchmark terminated: ${run.signal}`);
  process.exitCode = run.status ?? 1;
} finally {
  rmSync(home, { recursive: true, force: true });
}
