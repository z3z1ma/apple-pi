import { extname, dirname, join } from "node:path";
import { quoteShellArgument } from "./core/shell-quote.ts";

// Source checkout: src/*.ts. Installed build: dist/runtime/*.js. Native bundle
// supplies an explicit map of embedded resources; it never resolves those against cwd.
const native = (globalThis as typeof globalThis & { applePiNativeAssets?: Record<string, string> }).applePiNativeAssets;
export const isNative = !!native;
const runtimeRoot = import.meta.dirname;
const runtimeExtension = extname(import.meta.filename);
export const packageRoot = native
  ? dirname(process.execPath)
  : join(runtimeRoot, runtimeExtension === ".ts" ? ".." : "../..");
const runtimeFile = (path: string) => join(runtimeRoot, path + runtimeExtension);
export const resourceFile = (path: string) =>
  native?.[path] ??
  (native
    ? join(runtimeRoot, "missing-resource", path)
    : path.startsWith("dist/")
      ? join(packageRoot, path)
      : join(runtimeRoot, path));
export const runtimeCommand = (path: "main" | "instruments/check") =>
  native
    ? `${quoteShellArgument(process.execPath)}${path === "main" ? "" : " check-view"}`
    : `node ${quoteShellArgument(runtimeFile(path))}`;
