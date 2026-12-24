import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isNative, resourceFile, runtimeCommand } from "./layout.ts";

// Host-private commands, not a system installation. No identity or URL is written to disk.
export function agentShell() {
  const bin = mkdtempSync(join(tmpdir(), "apple-pi-bin-"));
  const prepare = process.platform === "win32" ? "export MSYS2_ARG_CONV_EXCL='*'\n" : "";
  for (const [name, entry] of [
    ["apple-pi", "cli"],
    ["apple-pi-browser", "browser-agent-cli"],
  ] as const) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${prepare}exec ${runtimeCommand(entry)} "$@"\n`, { mode: 0o700 });
  }
  // Only expose this platform's checker, not the project's entire .bin directory.
  const paths = [bin];
  if (isNative) {
    const name = process.platform === "win32" ? "everystate.exe" : "everystate";
    writeFileSync(join(bin, name), readFileSync(resourceFile("everystate")), { mode: 0o700 });
    writeFileSync(join(bin, "everystate.LICENSE"), readFileSync(resourceFile("everystate.LICENSE")));
  } else {
    const root = fileURLToPath(new URL("../", import.meta.resolve("everystate")));
    paths.push(join(root, "native", `${process.platform}-${process.arch}`));
  }
  if (process.env.PATH) paths.push(process.env.PATH);
  return {
    types: join(bin, "apple-pi.d.ts"),
    cli: join(bin, "apple-pi"),
    path: paths.join(delimiter),
    close: () => rmSync(bin, { recursive: true, force: true }),
  };
}
