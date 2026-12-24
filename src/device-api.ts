import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { BrowserSession } from "./browser-contract.ts";
import type { deviceAccess } from "./device-access.ts";
import type { deviceRegistry } from "./device-registry.ts";
import { readJson, refuse } from "./server-http.ts";

type Registry = ReturnType<typeof deviceRegistry>;
const secret = z.string().regex(/^[\w-]{43}$/);
const pair = z.strictObject({
  code: secret,
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
});
const claim = z.strictObject({ claim: secret });
const device = z.strictObject({ credential: secret });
const launch = device.extend({ webPort: z.int().min(1024).max(65535).optional() });
const target = z.strictObject({ id: z.uuid() });

// Avoid echoing JSON parser diagnostics or validation input containing secrets.
export async function privateBody(request: IncomingMessage) {
  return readJson(request, 4096).catch((error) => {
    if (error.status === 413) throw error;
    return refuse(400, "Invalid request body.");
  });
}
function validate<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  return result.success ? result.data : refuse(400, "Invalid device request.");
}
async function native(
  registry: Registry,
  request: IncomingMessage,
  path: string,
  origin: string,
  response: ServerResponse,
) {
  if (!origin.startsWith("https://")) return refuse(403, "Use the configured HTTPS origin.");
  const input = await privateBody(request);
  if (path === "/api/devices/pair") {
    const { code, name } = validate(pair, input);
    return registry.pair(origin, code, name);
  }
  if (path === "/api/devices/claim") return registry.claim(origin, validate(claim, input).claim);
  if (path === "/api/devices/launch") {
    const { credential, webPort } = validate(launch, input);
    return registry.authenticate(origin, credential, path, response, webPort);
  }
  return registry.authenticate(origin, validate(device, input).credential, path, response);
}

// Forwarding headers can only disqualify a request. The token must also come
// from a loopback CLI/desktop exchange, never a remote session or peer tunnel.
function managementSession(request: IncomingMessage, origin: string, lookup: () => BrowserSession | undefined) {
  const forwarded = Object.keys(request.headers).some((key) => /^(forwarded$|x-forwarded-|tailscale-)/.test(key));
  if (!origin.startsWith("http://127.0.0.1:") || forwarded) return refuse(403, "Local access required.");
  const owner = lookup();
  if (owner?.person.role !== "owner") return refuse(403, "A local owner session is required.");
  return owner;
}

export async function deviceApi(
  registry: Registry,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  origin: string,
  lookup: () => BrowserSession | undefined,
  access: ReturnType<typeof deviceAccess>,
) {
  const path = url.pathname;
  if (request.method === "POST" && /^\/api\/devices\/(pair|claim|launch|forget|alerts)$/.test(path))
    return native(registry, request, path, origin, response);
  const owner = managementSession(request, origin, lookup);
  if (request.method === "GET") {
    if (path !== "/api/devices") return refuse(404, "Not found.");
    return { ...registry.list(owner, await access.refresh(), Number(new URL(origin).port)), mobile: access.mobile() };
  }
  if (request.method !== "POST") return refuse(404, "Not found.");
  const input = await privateBody(request);
  if (path === "/api/devices/access") {
    const { bind } = validate(z.strictObject({ bind: z.string().min(1).max(64).nullable() }), input);
    return access.configure(bind);
  }
  if (path === "/api/devices/invite") {
    validate(z.strictObject({}), input);
    return registry.invite(owner, await access.refresh());
  }
  return manageExisting(registry, owner, path, input);
}

function manageExisting(registry: Registry, owner: BrowserSession, path: string, input: unknown) {
  const { id } = validate(target, input);
  if (path === "/api/devices/revoke") return registry.revoke(owner.person.id, id);
  if (path === "/api/devices/cancel" || path === "/api/devices/approve")
    return registry.decide(owner, id, path === "/api/devices/approve");
  return refuse(404, "Not found.");
}
