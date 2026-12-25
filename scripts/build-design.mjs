// Build an offline instrument from this checkout, without touching dist/ or starting a host.
import { build } from "esbuild";
const { outputFiles } = await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: ["../src/ui/design-reference.tsx"],
  bundle: true,
  minify: true,
  write: false,
  jsx: "automatic",
  loader: { ".woff2": "dataurl" },
  outfile: "reference.js",
});
const asset = (ext) => outputFiles.find((file) => file.path.endsWith(ext)).text;
console.log(
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Apple Pi · Design reference</title><style>${asset(".css")}</style><body><main></main><script>${asset(".js")}</script></body></html>`,
);
