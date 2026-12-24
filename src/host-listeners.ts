import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { createServer as createSecureServer, type Server as SecureServer } from "node:https";
import { isIP, type AddressInfo, type Socket } from "node:net";
import { isAbsolute } from "node:path";
import type { MobileAccess } from "./core/devices.ts";
import { mobileAddresses, privateIP, readMobileBind, saveMobileBind } from "./mobile-settings.ts";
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

export function managedAddress(bind: string, env = process.env) {
  if (env.APPLE_PI_PUBLIC_ORIGIN || directTLS(env))
    throw new Error("Use --bind without APPLE_PI_PUBLIC_ORIGIN or APPLE_PI_TLS_* settings.");
  const address = bindAddress(bind, "--bind");
  if (!privateIP(address.host)) throw new Error("--bind requires a private IP (RFC 1918, CGNAT or IPv6 ULA).");
  return address;
}

async function fixedTLS(stateDir: string, bind: string | undefined) {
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

export class MobileAccessError extends Error {}

function mobileAddress(bind: string) {
  try {
    const address = managedAddress(bind);
    if (address.port >= 1024) return address;
  } catch {
    // Don't send CLI diagnostics to Settings.
  }
  throw new MobileAccessError("Choose a private IP address and a port from 1024 to 65535.");
}

type TLS = NonNullable<Awaited<ReturnType<typeof fixedTLS>>>;
type Handle = (request: IncomingMessage, response: ServerResponse, direct: boolean) => Promise<void>;

function prepareSecure(tls: TLS, handle: Handle, isCurrent: () => boolean) {
  const server = createSecureServer({ cert: tls.cert, key: tls.key }, (request, response) => {
    if (!isCurrent()) response.destroy();
    else handle(request, response, true);
  });
  // closeAllConnections omits sockets that haven't finished a TLS handshake.
  const sockets = new Set<Socket>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  return {
    listen: () => listen(server, tls.port, tls.host),
    origin: tls.origin,
    managed: tls.pin ? { origin: tls.origin, pin: tls.pin } : undefined,
    close() {
      const done = stop(server);
      for (const socket of sockets) socket.destroy();
      return done;
    },
  };
}

export async function hostListeners(port: number, handle: Handle, stateDir: string, bind?: string) {
  const fixed = await fixedTLS(stateDir, bind);
  const editable = !fixed && !process.env.APPLE_PI_PUBLIC_ORIGIN;
  const local = createServer((request, response) => handle(request, response, false));
  const actualPort = await listen(local, port, "127.0.0.1");
  let current: ReturnType<typeof prepareSecure> | undefined;
  let savedBind: string | null = null;
  let problem: string | undefined;
  let closing = false;

  async function activate(tls: TLS, save?: string) {
    // Don't dispatch a request before publishing its pin, during rollback,
    // or from an old socket after disabling and reopening the same address.
    const next = prepareSecure(tls, handle, () => current === next);
    await next.listen();
    if (save !== undefined) {
      try {
        saveMobileBind(stateDir, save);
        savedBind = save;
      } catch {
        await next.close();
        throw new MobileAccessError("Could not save mobile access. Check the host’s storage and permissions.");
      }
    }
    current = next;
    problem = undefined;
  }

  async function enable(address: ReturnType<typeof mobileAddress>, save?: string) {
    try {
      if (!mobileAddresses().some(({ host }) => host === address.host))
        throw new MobileAccessError("That IP address is not available. Check your network or VPN and retry.");
      await activate({ ...address, ...(await privateTLS(stateDir, address.host)) }, save);
    } catch (error) {
      if (error instanceof MobileAccessError) throw error;
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE")
        throw new MobileAccessError("That port is already in use. Choose another port.");
      throw new MobileAccessError("Could not start HTTPS. Check the network, port and private certificate.");
    }
  }

  async function restore() {
    try {
      const saved = readMobileBind(stateDir);
      if (saved === null) return;
      const address = mobileAddress(saved);
      savedBind = saved;
      await enable(address);
    } catch (error) {
      problem = error instanceof MobileAccessError ? error.message : "Could not read the saved mobile access setting.";
    }
  }

  async function disable() {
    const previous = current;
    current = undefined;
    try {
      saveMobileBind(stateDir, null);
      savedBind = null;
      problem = undefined;
    } catch {
      problem = "Stopped HTTPS but could not clear the saved setting. It may restart with the host.";
      throw new MobileAccessError(problem);
    } finally {
      await previous?.close();
    }
  }

  if (editable) await restore();
  if (fixed) {
    try {
      await activate(fixed);
    } catch (error) {
      await stop(local);
      if (bind)
        throw new Error(`Cannot listen on ${bind}. Check that this IP belongs to the host and the port is available.`, {
          cause: error,
        });
      throw error;
    }
  }

  let pending = Promise.resolve();
  function serialize(action: () => Promise<void>) {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  }

  return {
    port: actualPort,
    get fallback() {
      return current?.origin;
    },
    get managed() {
      return current?.managed;
    },
    get savedBind() {
      return savedBind;
    },
    mobile(): MobileAccess | undefined {
      if (!editable) return;
      const state = { bind: savedBind, active: !!current };
      try {
        return { ...state, addresses: mobileAddresses(), ...(problem && { error: problem }) };
      } catch {
        return { ...state, addresses: [], error: problem ?? "Could not list this host’s network addresses." };
      }
    },
    configure(value: string | null) {
      return serialize(async () => {
        if (!editable || closing) throw new MobileAccessError("Mobile access cannot be changed on this host.");
        if (value === null) return disable();
        if (current) {
          if (value === savedBind) return;
          throw new MobileAccessError("Disable mobile access before changing the address or port.");
        }
        try {
          await enable(mobileAddress(value), value);
        } catch (error) {
          if (value === savedBind && error instanceof MobileAccessError) problem = error.message;
          throw error;
        }
      });
    },
    close() {
      return serialize(async () => {
        closing = true;
        const previous = current;
        current = undefined;
        await Promise.all([stop(local), previous?.close()]);
      });
    },
  };
}
