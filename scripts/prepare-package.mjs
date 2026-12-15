// npm may hoist node-pty outside this package's node_modules.
import { createRequire } from "node:module";
import { chmodSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
// npm's Git packing pass can invoke postinstall before dependencies exist.
// The installed package runs the same script after its dependencies are present.
let root;
try {
  root = dirname(require.resolve("node-pty/package.json"));
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
  process.exit(0);
}
const prebuilds = join(root, "prebuilds");
if (existsSync(prebuilds))
  for (const platform of readdirSync(prebuilds)) {
    const helper = join(prebuilds, platform, "spawn-helper");
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }

// Git installs may pack a clean tree before a UI build exists. Build only after
// the package's dependencies have been installed, and skip prebuilt tarballs.
import { spawnSync } from "node:child_process";
const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
if (!existsSync(join(packageRoot, "dist/runtime/main.js")) || !existsSync(join(packageRoot, "dist/ui/app.js"))) {
  // Invoke Node directly: npm is a .cmd shim on Windows, not a spawnable binary.
  for (const target of ["scripts/build-ui.mjs", "scripts/build-runtime.mjs"]) {
    const result = spawnSync(process.execPath, [target], { cwd: packageRoot, stdio: "inherit" });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
