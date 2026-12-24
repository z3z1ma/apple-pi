import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isNative, resourceFile, runtimeCommand } from "./layout.ts";

// Host-private commands, not a system installation. No identity or URL is written to disk.
export function browserShell() {
  const bin = mkdtempSync(join(tmpdir(), "apple-pi-bin-"));
  writeFileSync(
    join(bin, "apple-pi-browser"),
    `#!/bin/sh\n${process.platform === "win32" ? "export MSYS2_ARG_CONV_EXCL='*'\n" : ""}exec ${runtimeCommand("browser-agent-cli")} "$@"\n`,
    {
      mode: 0o700,
    },
  );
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
    path: paths.join(delimiter),
    close: () => rmSync(bin, { recursive: true, force: true }),
  };
}
