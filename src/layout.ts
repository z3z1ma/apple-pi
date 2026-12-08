import { extname, dirname, join } from "node:path";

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
const shell = (value: string) => (/^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`);
export const runtimeCommand = (path: "main" | "instruments/check") =>
  native ? `${shell(process.execPath)}${path === "main" ? "" : " check-view"}` : `node ${shell(runtimeFile(path))}`;
