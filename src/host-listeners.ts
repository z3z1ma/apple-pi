import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { createServer as createSecureServer, type Server as SecureServer } from "node:https";
import { isIP, type AddressInfo } from "node:net";
import { isAbsolute } from "node:path";

// A direct listener is always TLS and always additional to the private loopback API.
// Require a literal address so a DNS or wildcard bind can't silently change its scope.
export function directTLS(env = process.env) {
  const { APPLE_PI_TLS_BIND: bind, APPLE_PI_TLS_CERT: cert, APPLE_PI_TLS_KEY: key } = env;
  if (bind === undefined && cert === undefined && key === undefined) return;
  if (!bind || !cert || !key || !isAbsolute(cert) || !isAbsolute(key))
    throw new Error("Set APPLE_PI_TLS_BIND with absolute PEM file paths APPLE_PI_TLS_CERT and APPLE_PI_TLS_KEY.");
  return { ...bindAddress(bind), cert, key };
}

function bindAddress(bind: string) {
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
    throw new Error("APPLE_PI_TLS_BIND must be a specific IP:port, e.g. 10.0.0.1:8443 or [fd00::1]:443.");
  return { host, port, origin: url.origin };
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
) {
  const tls = directTLS();
  const local = createServer((request, response) => handle(request, response, false));
  const secure =
    tls &&
    createSecureServer({ cert: readFileSync(tls.cert), key: readFileSync(tls.key) }, (request, response) =>
      handle(request, response, true),
    );
  const actualPort = await listen(local, port, "127.0.0.1");
  try {
    if (tls && secure) await listen(secure, tls.port, tls.host);
  } catch (error) {
    await stop(local);
    throw error;
  }
  return {
    port: actualPort,
    fallback: tls?.origin,
    async close() {
      await Promise.all([stop(local), secure && stop(secure)]);
    },
  };
}
