import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

export function readStateDir(value = process.env.APPLE_PI_STATE_DIR, home = homedir()) {
  if (!isAbsolute(home)) throw new Error("Apple Pi requires an absolute home directory.");
  if (value !== undefined && !value.trim()) throw new Error("APPLE_PI_STATE_DIR must be a nonempty path.");
  return resolve(value ?? join(home, ".apple-pi"));
}

// Port zero is intentional: callers (including the desktop shell) may request an ephemeral port.
export function readPort(value = process.env.PORT): number {
  if (value === undefined) return 4740;
  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port > 65535)
    throw new Error("PORT must be an integer from 0 to 65535.");
  return port;
}

// Only an explicitly configured canonical HTTPS origin is allowed. Never trust forwarded headers.
export function readPublicOrigin(value = process.env.APPLE_PI_PUBLIC_ORIGIN): string | undefined {
  if (!value) return undefined;
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.origin !== value)
    throw new Error("APPLE_PI_PUBLIC_ORIGIN must be an HTTPS origin without a path.");
  return value;
}
