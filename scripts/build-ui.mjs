// Keep all browser asset delivery options in one place. The host serves these
// names and injects the standalone frame bundles into isolated HTML documents.
import { build, analyzeMetafile } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const root = join(import.meta.dirname, "..");
const outdir = "dist/ui";
const report = process.argv.includes("--report");
const shared = {
  absWorkingDir: root,
  bundle: true,
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
  metafile: report,
};
const drawingDir = "src/ui/drawing";
const drawingEntries = (await readdir(join(root, drawingDir)))
  .filter((name) => name.endsWith(".ts"))
  .sort()
  .map((name) => `${drawingDir}/${name}`);

// app.js alone omits shared chunks. Count each static dependency once, without
// charging the startup path for dynamic imports, fonts or source maps.
async function prepareStartup(outputs) {
  const scripts = new Set([`${outdir}/app.js`]);
  let bytes = 0;
  for (const name of scripts) {
    bytes += outputs[name].bytes;
    for (const dependency of outputs[name].imports) {
      if (dependency.kind === "import-statement" && !dependency.external) scripts.add(dependency.path);
    }
  }
  const css = `${outdir}/app.css`;
  // Precompress only the startup graph, not the many lazy language/drawing
  // bundles or source maps that would also swell the native executable.
  const directory = join(root, outdir, "gzip");
  await mkdir(directory, { recursive: true });
  for (const name of [...scripts, css]) {
    const body = await readFile(join(root, name));
    if (body.length < 1024) continue;
    const digest = createHash("sha256").update(body).digest("hex");
    const path = join(directory, `${digest}.gz`);
    await writeFile(`${path}.tmp`, gzipSync(body));
    await rename(`${path}.tmp`, path);
  }
  if (report) console.log(`Startup: ${bytes} JS bytes (${scripts.size} files), ${outputs[css].bytes} CSS bytes`);
}

// All these files are generated. In particular, remove old hashed chunks and
// fonts so npm packs and native executables need not carry stale assets.
await rm(join(root, outdir), { recursive: true, force: true });
for (const options of [
  {
    // Application: shared ESM chunks and on-demand drawing imports.
    entryPoints: { app: "src/ui/main.tsx", preview: "src/ui/preview.tsx", "canvas-art": "src/ui/canvas-art.tsx" },
    format: "esm",
    splitting: true,
    metafile: true,
    jsx: "automatic",
    outdir,
    entryNames: "[name]",
    chunkNames: "chunks/[name]-[hash]",
    loader: { ".woff2": "file", ".woff": "file" },
    assetNames: "fonts/[name]-[hash]",
    publicPath: "/",
    sourcemap: true,
  },
  {
    // Frame: inlineable JS/CSS, with no imports from the host page.
    entryPoints: ["src/ui/views/frame.tsx"],
    jsx: "automatic",
    // Only the outer page supplies font bytes; nested hosts cannot load assets.
    loader: { ".woff2": "empty" },
    outfile: `${outdir}/frame.js`,
  },
  {
    // Each requested drawing library is an independent inlineable script.
    entryPoints: drawingEntries,
    format: "iife",
    globalName: "applePiLibrary",
    outdir: `${outdir}/frame-drawing`,
  },
]) {
  const result = await build({ ...shared, ...options });
  if (options.splitting) await prepareStartup(result.metafile.outputs);
  if (report) console.log(await analyzeMetafile(result.metafile));
}

await import("./build-dominion.mjs");
await import("./build-doom.mjs");
