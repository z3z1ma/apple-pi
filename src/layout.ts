import { extname, dirname, join } from "node:path";
import { quoteShellArgument } from "./core/shell-quote.ts";

// Source checkout: src/*.ts. Installed build: dist/runtime/*.js. Native bundle
// supplies an explicit map of embedded resources; it never resolves those against cwd.
const native = (globalThis as typeof globalThis & { applePiNativeAssets?: Record<string, string> }).applePiNativeAssets;
export const isNative = !!native;
export const packedUI = (name: string) => native?.[`gzip:dist/ui/${name}`];
// Native asset paths are opaque; directory enumeration uses their logical names.
export function nativeResourceFiles(directory: string): string[] | undefined {
  const prefix = `${directory}/`;
  return (
    native &&
    Object.keys(native)
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length))
      .filter((name) => name && !name.includes("/"))
  );
}
const runtimeRoot = import.meta.dirname;
const runtimeExtension = extname(import.meta.filename);
export const packageRoot = native
  ? dirname(process.execPath)
  : join(runtimeRoot, runtimeExtension === ".ts" ? ".." : "../..");
const runtimeFile = (path: string) => join(runtimeRoot, path + runtimeExtension);
// apps/<id>/... ships at package root; the standalone reference examples live beside the runtime.
export const resourceFile = (path: string) =>
  native?.[path] ??
  (native
    ? join(runtimeRoot, "missing-resource", path)
    : path.startsWith("dist/") || /^apps\/[^/]+\//.test(path)
      ? join(packageRoot, path)
      : join(runtimeRoot, path));
const nativeCommand = {
  cli: "",
  "browser-agent-cli": " __browser",
  "apps/check": " check-view",
  "apps/preview": " preview-view",
};
// Git Bash accepts drive-letter paths with forward slashes, including inside quotes.
const shellPath = (path: string) =>
  quoteShellArgument(process.platform === "win32" ? path.replaceAll("\\", "/") : path);
export const runtimeCommand = (path: keyof typeof nativeCommand) =>
  native
    ? `${shellPath(process.execPath)}${nativeCommand[path]}`
    : `${path.endsWith("cli") ? shellPath(process.execPath) : "node"} ${shellPath(runtimeFile(path))}`;
