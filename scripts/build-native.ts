// Run with Bun >= 1.4.5. Generate file imports so every resource is embedded in
// the executable and named independently of Bun's virtual filesystem layout.
import { copyFileSync, mkdtempSync, readdirSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
const [major, minor, patch] = process.versions.bun.split(".").map(Number);
if (major < 1 || major === 1 && (minor < 4 || minor === 4 && patch < 5)) throw new Error("Native Apple Pi needs Bun >= 1.4.5 (node:sqlite authorizer support).");
const root = resolve(import.meta.dirname, "..");
const outfile = resolve(process.argv[2] ?? join(root, "dist/native/apple-pi"));
const require = createRequire(join(root, "package.json"));
const piRoot = join(root, "node_modules/@earendil-works/pi-coding-agent");
function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${command} failed: ${result.status ?? result.error}`);
}
run(process.execPath, ["run", "build"]);
const temporary = mkdtempSync(join(root, "dist/.native-build-"));
try {
  const resources = new Map<string, string>();
  function file(name: string, path: string) { resources.set(name, path); }
  function tree(name: string, path: string) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const key = `${name}/${entry.name}`;
      if (entry.isDirectory()) tree(key, join(path, entry.name));
      else if (entry.isFile()) file(key, join(path, entry.name));
    }
  }
  file("names.txt", join(root, "src/names.txt"));
  file("ui/index.html", join(root, "src/ui/index.html"));
  for (const name of ["example.json", "live.json"]) file(`instruments/${name}`, join(root, "src/instruments", name));
  tree("dist/ui", join(root, "dist/ui"));
  // Pi's Bun distribution detects a binary and searches for these resources.
  file("pi/package.json", join(piRoot, "package.json"));
  for (const name of ["dark.json", "light.json"]) file(`pi/theme/${name}`, join(piRoot, "dist/modes/interactive/theme", name));
  const entries = [...resources];
  // Treat copied resources as opaque files, not modules (a .js theme or UI
  // filename can otherwise interfere with the compiler’s module resolution).
  const imports = entries.map(([, path], i) => {
    const copy = join(temporary, `asset-${i}.bin`);
    copyFileSync(path, copy);
    return `import asset${i} from ${JSON.stringify(copy)} with { type: "file" };`;
  }).join("\n");
  const mapping = entries.map(([name], i) => `${JSON.stringify(name)}: asset${i}`).join(",\n");
  const entry = join(temporary, "entry.ts");
  const version = require(join(root, "package.json")).version;
  writeFileSync(entry, `${imports}\nimport { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";\nimport { join, dirname } from "node:path";\nimport { tmpdir } from "node:os";\nconst assets = {${mapping}};\nglobalThis.applePiNativeAssets = assets;\nconst command = process.argv[2];\nif (command === "--version") console.log(${JSON.stringify(version)});\nelse if (command === "--help" || command === "-h") console.log("Usage: apple-pi [restore <checkpoint-directory> | check-view [--inline] <file>]\\nStarts the Apple Pi web host in the current working directory.\\nEnvironment: APPLE_PI_STATE_DIR, APPLE_PI_MODEL, PORT.");\nelse if (command === "check-view") await import(${JSON.stringify(join(root, "src/instruments/check.ts"))});\nelse if (command === "__reader") (await import(${JSON.stringify(join(root, "src/reader.ts"))})).runReader(process.argv[3]);\nelse {\n  const pi = mkdtempSync(join(tmpdir(), "apple-pi-resources-"));\n  process.on("exit", () => rmSync(pi, {recursive: true, force: true}));\n  for (const [name, path] of Object.entries(assets)) if (name.startsWith("pi/")) {\n    const destination = join(pi, name.slice(3)); mkdirSync(dirname(destination), {recursive: true}); writeFileSync(destination, readFileSync(path));\n  }\n  process.env.PI_PACKAGE_DIR = pi;\n  await import(${JSON.stringify(join(root, "src/main.ts"))});\n}\n`);
  mkdirSync(dirname(outfile), { recursive: true });
  run(process.execPath, ["build", "--compile", "--env=disable", "--no-compile-autoload-bunfig", "--no-compile-autoload-dotenv", entry, "--outfile", outfile]);
  console.log(`Native executable: ${outfile}`);
} finally { rmSync(temporary, { recursive: true, force: true }); }
