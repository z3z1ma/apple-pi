import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";

// These are shared contracts, not exceptions for individual consumers. New shared
// pure modules belong in src/core; the existing names retain their public paths.
const pureModules = new Set([
  "src/budgets.ts",
  "src/time.ts",
  "src/references.ts",
  "src/parameters.ts",
  "src/changes.ts",
  "src/browser-contract.ts",
  "src/apps/catalog.ts",
  "src/apps/validate.ts",
  "src/apps/parse.ts",
]);
const browserPackages = new Set([
  "react",
  "react-dom",
  "qrcode.react",
  "react-markdown",
  "remark-gfm",
  "remark-math",
  "@json-render/react",
  "@xterm/xterm",
  "@codemirror/autocomplete",
  "@codemirror/commands",
  "@codemirror/language",
  "@codemirror/language-data",
  "@codemirror/merge",
  "@codemirror/search",
  "@codemirror/state",
  "@codemirror/view",
  "@lezer/highlight",
  "@pierre/trees",
  "@pierre/diffs",
  "@xterm/addon-fit",
  "@fontsource-variable/geist",
  "@fontsource-variable/geist-mono",
  "katex",
  "mermaid",
  "vega",
  "vega-lite",
  "vega-interpreter",
]);
const purePackages = new Set(["re2js", "typebox", "zod", "@json-render/core"]);
const sdkPackages = new Set(["@earendil-works/pi-ai", "@earendil-works/pi-coding-agent"]);
const packageName = (specifier) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

function layer(file) {
  if (file.startsWith("src/ui/")) return "browser";
  if (pureModules.has(file) || /^src\/(?:core|apps\/components)\//.test(file)) return "pure";
  if (file === "src/stack-validation.ts") return "sdk-contract";
  if (file.startsWith("src/")) return "host";
  if (file.startsWith("extensions/")) return "native";
  if (file.startsWith("apps/")) return "app";
  if (file.startsWith("examples/")) return "example";
  return "outside";
}

const dependencies = {
  browser: ["pure"],
  pure: [],
  "sdk-contract": ["pure"],
  native: ["pure", "sdk-contract"],
  host: ["pure", "sdk-contract"],
  app: [],
  example: [],
};

function sameLayer(file, target, owner) {
  return owner !== "outside" && (!["example", "app"].includes(owner) || file.split("/")[1] === target.split("/")[1]);
}

function localAllowed(file, target, typeOnly) {
  const from = layer(file);
  const to = layer(target);
  if (from === to) return sameLayer(file, target, from);
  // The UI's HTTP facade still derives endpoint return types from host methods.
  if (typeOnly && to === "host" && file === "src/ui/api.ts") return true;
  return dependencies[from].includes(to);
}

const packagePolicy = {
  browser: new Set([...purePackages, ...browserPackages]),
  pure: purePackages,
  "sdk-contract": new Set([...sdkPackages, ...purePackages]),
  native: new Set([...sdkPackages, ...purePackages]),
  app: new Set(),
  example: new Set(["playwright-core"]),
  host: new Set([
    ...sdkPackages,
    ...purePackages,
    "@earendil-works/pi-mcp",
    "@modelcontextprotocol/sdk",
    "node-pty",
    "qr",
    "ws",
    "jiti",
    "@xterm/headless",
    "@xterm/addon-serialize",
    "fzf",
  ]),
};
const nodeLayers = new Set(["native", "example", "app", "host"]);
// Markdown extensions use parser types without adding parser imports to the page.
const browserTypes = new Set(["micromark-extension-math", "micromark-util-types", "remark-parse", "unified"]);
const sdkTypeLayers = new Set(["browser", "pure"]);

const filePackages = new Map([
  // Inlined by build-office.mjs; the installed app has no package dependencies.
  [
    "apps/office/graphics.js",
    ["three", "three/addons/utils/BufferGeometryUtils.js", "three/addons/geometries/RoundedBoxGeometry.js"],
  ],
  ["src/ui/app-previews.ts", ["@graysonlang/slim-webp-enc"]],
  ["src/private-tls.ts", ["reflect-metadata", "@peculiar/x509"]],
  ["src/sql-regex.ts", ["re2js"]],
  ["src/apps/worker-runtime.ts", ["quickjs-wasi"]],
  ["src/apps/metadata.ts", ["parse5"]],
  ["src/apps/offline.ts", ["playwright-core"]],
]);

function externalAllowed(file, specifier, typeOnly) {
  const owner = layer(file);
  if (filePackages.get(file)?.includes(specifier)) return true;
  if (isBuiltin(specifier)) return nodeLayers.has(owner);
  const pkg = packageName(specifier);
  if (typeOnly && owner === "browser" && browserTypes.has(pkg)) return true;
  return packagePolicy[owner].has(pkg) || (typeOnly && sdkTypeLayers.has(owner) && sdkPackages.has(pkg));
}

function moduleEdge(node) {
  switch (node.type) {
    case "ImportDeclaration":
      // `import { type T }` can emit an empty runtime import with verbatimModuleSyntax.
      return { source: node.source, typeOnly: node.importKind === "type" };
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration":
      return node.source ? { source: node.source, typeOnly: node.exportKind === "type" } : null;
    case "ImportExpression":
      return { source: node.source, typeOnly: false };
    case "TSImportType":
      return { source: node.source, typeOnly: true };
    default:
      return alternateEdge(node);
  }
}

function alternateEdge(node) {
  if (node.type === "TSImportEqualsDeclaration" && node.moduleReference.type === "TSExternalModuleReference") {
    return { source: node.moduleReference.expression, typeOnly: node.importKind === "type" };
  }
  if (node.type === "CallExpression" && node.callee.name === "require") {
    return { source: node.arguments[0], typeOnly: false };
  }
  return null;
}

function* walk(node) {
  if (!node?.type) return;
  yield node;
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child === "object") yield* walk(child);
    }
  }
}

const sourceFile = /\.[cm]?[jt]sx?$/;
function* files(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (sourceFile.test(entry.name)) yield path;
  }
}

function resolveLocal(root, file, specifier) {
  const path = resolve(root, dirname(file), specifier);
  // Runtime output may use .js specifiers for TypeScript source.
  const candidates = [path, path.replace(/\.js$/, ".ts"), path.replace(/\.js$/, ".tsx")];
  for (const ext of [".ts", ".tsx", ".js", ".mjs"]) candidates.push(path + ext, join(path, `index${ext}`));
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return relative(root, realpathSync(candidate));
    } catch (error) {
      if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
    }
  }
  return null;
}

function reason(root, file, edge) {
  // The CLI loads one user-supplied program, not an Apple Pi dependency.
  if (file === "src/program-run.ts" && edge.source?.name === "entry") return null;
  if (typeof edge.source?.value !== "string") return "module specifier must be a string literal";
  const specifier = edge.source.value;
  if (specifier.startsWith(".")) {
    const target = resolveLocal(root, file, specifier);
    if (!target) return `unresolved local module ${specifier}`;
    if (localAllowed(file, target, edge.typeOnly)) return null;
    return `${layer(file)} must not import ${layer(target)} module ${target}`;
  }
  if (externalAllowed(file, specifier, edge.typeOnly)) return null;
  return `${layer(file)} must not import package ${specifier}`;
}

function checkFile(root, path) {
  const file = relative(root, path);
  const source = readFileSync(path, "utf8");
  const parsed = parseSync(file, source);
  if (parsed.errors.length) throw new Error(`Cannot parse ${file}: ${JSON.stringify(parsed.errors)}`);
  let failures = 0;
  for (const node of walk(parsed.program)) {
    const edge = moduleEdge(node);
    const violation = edge && reason(root, file, edge);
    if (!violation) continue;
    console.error(`${file}:${source.slice(0, node.start).split("\n").length}: ${violation}`);
    failures++;
  }
  return failures;
}

const root = realpathSync(process.argv[2] ?? fileURLToPath(new URL("..", import.meta.url)));
let failures = 0;
let checked = 0;
for (const directory of ["src", "extensions", "examples", "apps"]) {
  for (const path of files(join(root, directory))) {
    checked++;
    failures += checkFile(root, path);
  }
}
if (failures) process.exitCode = 1;
else console.log(`Architecture check passed (${checked} source files).`);
