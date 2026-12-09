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
