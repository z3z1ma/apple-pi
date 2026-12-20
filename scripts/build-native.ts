// Run with Bun >= 1.4.5. Generate file imports so every resource is embedded in
// the executable and named independently of Bun's virtual filesystem layout.
import { copyFileSync, mkdtempSync, readdirSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { buildRelay, relayAsset } from "../src/hub-binary.ts";
import { createRequire } from "node:module";
const [major, minor, patch] = process.versions.bun.split(".").map(Number);
if (major < 1 || (major === 1 && (minor < 4 || (minor === 4 && patch < 5))))
  throw new Error("Native Apple Pi needs Bun >= 1.4.5 (node:sqlite authorizer support).");
const root = resolve(import.meta.dirname, "..");
const outfile = resolve(
  process.argv[2] ?? join(root, "dist/native", process.platform === "win32" ? "apple-pi.exe" : "apple-pi"),
);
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
  function file(name: string, path: string) {
    resources.set(name, path);
  }
  function tree(name: string, path: string) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const key = `${name}/${entry.name}`;
      if (entry.isDirectory()) tree(key, join(path, entry.name));
      else if (entry.isFile()) file(key, join(path, entry.name));
    }
  }
  file(relayAsset, process.env.APPLE_PI_SIGNED_RELAY || buildRelay());
  file("names.txt", join(root, "src/names.txt"));
  file("ui/index.html", join(root, "src/ui/index.html"));
  for (const name of ["example.json", "live.json"]) file(`instruments/${name}`, join(root, "src/instruments", name));
  tree("prompts", join(root, "src/prompts"));
  tree("dist/ui", join(root, "dist/ui"));
  // Pi's Bun distribution detects a binary and searches for these resources.
  file("pi/package.json", join(piRoot, "package.json"));
  for (const name of ["dark.json", "light.json"])
    file(`pi/theme/${name}`, join(piRoot, "dist/modes/interactive/theme", name));
  const entries = [...resources];
  // Treat copied resources as opaque files, not modules (a .js theme or UI
  // filename can otherwise interfere with the compiler’s module resolution).
  const imports = entries
    .map(([, path], i) => {
      const copy = join(temporary, `asset-${i}.bin`);
      copyFileSync(path, copy);
      return `import asset${i} from ${JSON.stringify(`./asset-${i}.bin`)} with { type: "file" };`;
    })
    .join("\n");
  const mapping = entries.map(([name], i) => `${JSON.stringify(name)}: asset${i}`).join(",\n");
  // Pi AI's default OAuth loaders use computed imports relative to their own
  // module URL. Those cannot resolve inside Bun's compiled virtual filesystem.
  // Register the SDK's statically bundled alternatives before loading the host.
  const entry = join(temporary, "entry.ts");
  const version = require(join(root, "package.json")).version;
  writeFileSync(
    entry,
    `${imports}
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
const assets = {${mapping}};
globalThis.applePiNativeAssets = assets;
const command = process.argv[2];
if (command === "--version") console.log(${JSON.stringify(version)});
else if (command === "--help" || command === "-h") console.log("Usage: apple-pi [--help | --version | --headless | network <command> | hub <config-path> | check-view [--inline] <file> | preview-view <file> <new-directory> [--fixture file.json] [--width 240..3840] [--theme light|dark]]\\nStarts or attaches to your Apple Pi host (~/.apple-pi), opening a view for this directory.\\nUse --headless for a server account (no view, automatic port). Run apple-pi network --help to set up or join a network.\\nEnvironment: APPLE_PI_STATE_DIR, APPLE_PI_MODEL, APPLE_PI_USERS_FILE, APPLE_PI_NETWORK_FILE, PORT, APPLE_PI_PUBLIC_ORIGIN.");
else if (command === "network") await import("../../src/network-cli.ts");
else if (command === "hub") await import("../../src/network-hub.ts");
else if (command === "check-view") await import("../../src/instruments/check.ts");
else if (command === "preview-view") await import("../../src/instruments/preview.ts");
else if (command === "__browser") await import("../../src/browser-agent-cli.ts");
else if (command === "__network") (await import("../../src/network-engine.ts")).runNetworkEngine();
else if (command === "__writer") (await import("../../src/writer.ts")).runWriter(process.argv[3], process.argv[4]);
else if (command === "__reader") (await import("../../src/reader.ts")).runReader(process.argv[3]);
else {
  const { registerBunOAuthFlows } = await import("@earendil-works/pi-ai/bun-oauth");
  registerBunOAuthFlows();
  // Bedrock also uses a computed module URL by default. Use the SDK's
  // public registration hook and embed its AWS implementation in the binary.
  const { setBedrockProviderModule } = await import("@earendil-works/pi-ai/api/bedrock-converse-stream.lazy");
  const { bedrockProviderModule } = await import("@earendil-works/pi-ai/bedrock-provider");
  setBedrockProviderModule(bedrockProviderModule);
  if (command === "__check-bedrock") {
    const { amazonBedrockProvider } = await import("@earendil-works/pi-ai/providers/amazon-bedrock");
    const provider = amazonBedrockProvider();
    const model = provider.getModels()[0];
    const sentinel = "Native Bedrock payload smoke: stop before transport";
    const result = await provider.streamSimple(model, {
      messages: [{ role: "user", content: "Smoke", timestamp: Date.now() }],
    }, {
      apiKey: "synthetic-access", env: { AWS_REGION: "us-east-1", AWS_EC2_METADATA_DISABLED: "true" },
      onPayload() { throw new Error(sentinel); },
    }).result();
    if (!result.errorMessage?.includes(sentinel)) throw new Error("Bundled Bedrock loader failed: " + result.errorMessage);
    console.log("Bundled Bedrock loader OK");
  } else if (command === "__check-oauth") {
    // Exercise the same lazy loaders as the host; no login, refresh, storage, or network.
    const { openaiProvider } = await import("@earendil-works/pi-ai/providers/openai");
    const { openaiCodexProvider } = await import("@earendil-works/pi-ai/providers/openai-codex");
    for (const provider of [openaiProvider(), openaiCodexProvider()]) {
      const auth = await provider.auth.oauth.toAuth({ type: "oauth", access: "synthetic-access", refresh: "synthetic-refresh", expires: 0 });
      if (auth.apiKey !== "synthetic-access") throw new Error("Bundled OAuth conversion failed: " + provider.id);
    }
    console.log("Bundled OAuth loaders OK");
  } else {
    const pi = mkdtempSync(join(tmpdir(), "apple-pi-resources-"));
    process.on("exit", () => rmSync(pi, {recursive: true, force: true}));
    for (const [name, path] of Object.entries(assets)) if (name.startsWith("pi/")) {
      const destination = join(pi, name.slice(3)); mkdirSync(dirname(destination), {recursive: true}); writeFileSync(destination, readFileSync(path));
    }
    process.env.PI_PACKAGE_DIR = pi;
    await import("../../src/main.ts");
  }
}
`,
  );
  mkdirSync(dirname(outfile), { recursive: true });
  run(process.execPath, [
    "build",
    "--compile",
    "--env=disable",
    "--no-compile-autoload-bunfig",
    "--no-compile-autoload-dotenv",
    entry,
    "--outfile",
    outfile,
  ]);
  console.log(`Native executable: ${outfile}`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
