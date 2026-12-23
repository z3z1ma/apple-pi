import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { createServer as createSecureServer, type Server as SecureServer } from "node:https";
import { isIP, type AddressInfo } from "node:net";
import { isAbsolute } from "node:path";
import { privateTLS } from "./private-tls.ts";

// A direct listener is always TLS and always additional to the private loopback API.
// Require a literal address so a DNS or wildcard bind can't silently change its scope.
export function directTLS(env = process.env) {
  const { APPLE_PI_TLS_BIND: bind, APPLE_PI_TLS_CERT: cert, APPLE_PI_TLS_KEY: key } = env;
  if (bind === undefined && cert === undefined && key === undefined) return;
  if (!bind || !cert || !key || !isAbsolute(cert) || !isAbsolute(key))
    throw new Error("Set APPLE_PI_TLS_BIND with absolute PEM file paths APPLE_PI_TLS_CERT and APPLE_PI_TLS_KEY.");
  return { ...bindAddress(bind, "APPLE_PI_TLS_BIND"), cert, key };
}

function bindAddress(bind: string, option: string) {
  const url = URL.parse(`https://${bind}`);
  const host = url?.hostname.replace(/^\[|\]$/g, "") ?? "";
  const port = Number(url?.port || 443);
  if (
    !url ||
    !isIP(host) ||
    ["0.0.0.0", "::", "::ffff:0:0"].includes(host) ||
    !port ||
    bind !== `${url.hostname}:${port}`
  )
    throw new Error(`${option} must be a specific IP:port, e.g. 10.0.0.1:8443 or [fd00::1]:443.`);
  return { host, port, origin: url.origin };
}

// Only canonical IP literals get here. In particular, IPv4-mapped IPv6
// addresses and alternate numeric spellings cannot expand the allowlist.
function privateIP(host: string) {
  if (host.includes(":")) return /^f[cd][\da-f]{2}:/.test(host);
  const [first, second] = host.split(".").map(Number) as [number, number, number, number];
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 100 && second >= 64 && second <= 127)
  );
}

export function managedAddress(bind: string, env = process.env) {
  if (env.APPLE_PI_PUBLIC_ORIGIN || directTLS(env))
    throw new Error("Use --bind without APPLE_PI_PUBLIC_ORIGIN or APPLE_PI_TLS_* settings.");
  const address = bindAddress(bind, "--bind");
  if (!privateIP(address.host)) throw new Error("--bind requires a private IP (RFC 1918, CGNAT or IPv6 ULA).");
  return address;
}

async function secureListener(stateDir: string, bind: string | undefined) {
  if (bind !== undefined) {
    const address = managedAddress(bind);
    return { ...address, ...(await privateTLS(stateDir, address.host)) };
  }
  const tls = directTLS();
  if (!tls) return;
  return { ...tls, cert: readFileSync(tls.cert), key: readFileSync(tls.key), pin: undefined };
}

async function listen(server: Server | SecureServer, port: number, host: string) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  return (server.address() as AddressInfo).port;
}

function stop(server: Server | SecureServer) {
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

export async function hostListeners(
  port: number,
  handle: (request: IncomingMessage, response: ServerResponse, direct: boolean) => Promise<void>,
  stateDir: string,
  bind?: string,
) {
  const tls = await secureListener(stateDir, bind);
  const local = createServer((request, response) => handle(request, response, false));
  const secure =
    tls && createSecureServer({ cert: tls.cert, key: tls.key }, (request, response) => handle(request, response, true));
  const actualPort = await listen(local, port, "127.0.0.1");
  try {
    if (tls && secure) await listen(secure, tls.port, tls.host);
  } catch (error) {
    await stop(local);
    if (bind)
      throw new Error(`Cannot listen on ${bind}. Check that this IP belongs to the host and the port is available.`, {
        cause: error,
      });
    throw error;
  }
  return {
    port: actualPort,
    fallback: tls?.origin,
    managed: tls?.pin ? { origin: tls.origin, pin: tls.pin } : undefined,
    async close() {
      await Promise.all([stop(local), secure && stop(secure)]);
    },
  };
}
