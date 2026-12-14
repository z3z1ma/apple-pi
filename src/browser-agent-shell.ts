import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runtimeCommand } from "./layout.ts";

// A host-private launcher, not a system installation. No identity or URL is written to disk.
export function browserShell() {
  const bin = mkdtempSync(join(tmpdir(), "apple-pi-browser-"));
  writeFileSync(join(bin, "apple-pi-browser"), `#!/bin/sh\nexec ${runtimeCommand("browser-agent-cli")} "$@"\n`, {
    mode: 0o700,
  });
  return {
    path: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    close: () => rmSync(bin, { recursive: true, force: true }),
  };
}
