// The installed host runs plain JavaScript: Node does not strip TS under node_modules.
// Keep the source layout, including separately launched modules and adjacent data files.
import { build } from "esbuild";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const source = join(root, "src");
const output = join(root, "dist/runtime");
const files = [];
const assets = [];
async function collect(dir) {
  for (const entry of await readdir(join(source, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (path === "ui") continue; // Already built by the UI bundler.
    if (entry.isDirectory()) await collect(path);
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) files.push(join(source, path));
    else assets.push(path);
  }
}
await collect("");
await rm(output, { recursive: true, force: true });
await build({
  entryPoints: files,
  outbase: source,
  outdir: output,
  platform: "node",
  target: "node26",
  format: "esm",
  // Resolve import specifiers to their emitted names but do not combine modules.
  bundle: true,
  packages: "external",
  treeShaking: false,
  plugins: [
    {
      name: "runtime-imports",
      setup(build) {
        build.onResolve({ filter: /^\.\.?\// }, ({ path, kind }) => {
          if (kind === "entry-point") return;
          return { path: path.replace(/\.ts$/, ".js"), external: true };
        });
      },
    },
  ],
});
assets.push("ui/index.html");
for (const path of assets) {
  const destination = join(output, path);
  await mkdir(join(destination, ".."), { recursive: true });
  await cp(join(source, path), destination);
}
