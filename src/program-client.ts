import { Agent, request } from "node:http";
import { text } from "node:stream/consumers";
import { mcpName, type McpRequest } from "./core/mcp.ts";
import type { McpClient } from "./core/tool-results.d.ts";
import { agentControlNames, sharedToolNames } from "./core/operation-names.ts";
import { hostPattern } from "./peer-address.ts";

type Namespace = "tools" | "controls" | "operations";
interface Options {
  signal?: AbortSignal | undefined;
  host?: string | undefined;
  revision?: string | undefined;
}

export function redact(message: string) {
  const token = process.env.APPLE_PI_TOKEN;
  return token ? message.replaceAll(token, "[redacted]") : message;
}

function endpoint(origin: string, namespace: Namespace | "skills", name: string | undefined, host: string | undefined) {
  if (name !== undefined && (typeof name !== "string" || !/^[\w-]+$/.test(name)))
    throw new Error("Expected a tool, control, operation or skill name.");
  if (host !== undefined && (typeof host !== "string" || !new RegExp(hostPattern).test(host)))
    throw new Error("Use a peer ID or user@machine for the host.");
  return new URL(`/api/${namespace}`, origin);
}

function decode(status: number, raw: string, token: string) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    if (status === 200) throw new Error("Expected JSON from the Apple Pi host.");
  }
  if (status !== 200) {
    const detail = typeof value?.error === "string" ? value.error : raw.trim();
    throw Object.assign(new Error(`HTTP ${status}: ${detail.replaceAll(token, "[redacted]")}`), { status });
  }
  return { raw, value };
}

// One pool per program. A select can legitimately wait beyond fetch's header
// timeout. Never follow redirects or replay a call after a socket failure.
export function hostClient() {
  const { APPLE_PI_URL: origin, APPLE_PI_TOKEN: token } = process.env;
  if (!origin || !token) throw new Error("Run this command from an Apple Pi agent shell.");
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/?$/.test(origin))
    throw new Error("Expected a local Apple Pi host.");
  const agent = new Agent({ keepAlive: true });
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" };
  const send = async (url: URL, signal: AbortSignal | undefined, body?: string) => {
    const method = body === undefined ? "GET" : "POST";
    const [status, raw] = await new Promise<[number, string]>((resolve, reject) => {
      const req = request(url, { method, headers, agent, signal }, (response) => {
        text(response).then((body) => resolve([response.statusCode!, body]), reject);
      });
      req.on("error", reject);
      req.end(body);
    });
    return decode(status, raw, token);
  };
  const mcp: McpClient = {
    async servers(options) {
      return (await send(new URL("/api/mcp", origin), options?.signal)).value.servers;
    },
    server(server) {
      if (typeof server !== "string" || !mcpName.test(server)) throw new Error("Expected an MCP server name.");
      const url = new URL(`/api/mcp/${server}`, origin);
      const invoke = async (body: McpRequest, options?: Options) =>
        (await send(url, options?.signal, JSON.stringify(body))).value;
      return {
        info: (options) => invoke({ action: "info" }, options),
        tools: async (options) => (await invoke({ action: "tools" }, options)).tools,
        resources: async (options) => (await invoke({ action: "resources" }, options)).resources,
        templates: async (options) => (await invoke({ action: "templates" }, options)).resourceTemplates,
        prompts: async (options) => (await invoke({ action: "prompts" }, options)).prompts,
        call: (name, args = {}, options) => invoke({ action: "call", name, arguments: args }, options),
        read: (uri, options) => invoke({ action: "read", uri }, options),
        get: (name, args = {}, options) => invoke({ action: "get", name, arguments: args }, options),
      };
    },
  };
  return {
    mcp,
    async list(namespace: Namespace | "skills", name?: string, { host, signal }: Options = {}) {
      const url = endpoint(origin, namespace, name, host);
      if (name) url.searchParams.set("q", name);
      if (host) url.searchParams.set("host", host);
      const { value } = await send(url, signal);
      const list = value?.[namespace];
      if (!Array.isArray(list)) throw new Error(`Expected ${namespace} from the host.`);
      return list;
    },
    async call(namespace: Namespace, name: string, body: string, { host, revision, signal }: Options = {}) {
      const url = endpoint(origin, namespace, name, host);
      if (!name || body === undefined) throw new Error("Expected a name and JSON parameters.");
      if (host && !revision)
        throw new Error("Published calls require --revision from apple-pi operations --host HOST.");
      if (host) url.pathname += `/${encodeURIComponent(host)}`;
      url.pathname += `/${name}`;
      if (revision !== undefined) url.searchParams.set("revision", revision);
      return send(url, signal, body);
    },
  };
}

export function programClient() {
  const client = hostClient();
  const registered = JSON.parse(process.env.APPLE_PI_CONTROLS ?? "[]");
  const controls = agentControlNames.filter((name) => Array.isArray(registered) && registered.includes(name));
  const methods = (namespace: "tools" | "controls", names: readonly string[]) =>
    Object.fromEntries(
      names.map((name) => [
        name,
        async (args: unknown = {}, { signal }: Options = {}) =>
          (await client.call(namespace, name, JSON.stringify(args), { signal })).value,
      ]),
    );
  return {
    ...methods("tools", sharedToolNames),
    mcp: client.mcp,
    skills: ({ signal }: Options = {}) => client.list("skills", undefined, { signal }),
    tools: ({ signal }: Options = {}) => client.list("tools", undefined, { signal }),
    controls: {
      ...methods("controls", controls),
      list: ({ signal }: Options = {}) => client.list("controls", undefined, { signal }),
    },
    operations: {
      list: (options?: Options) => client.list("operations", undefined, options),
      call: async (name: string, args: unknown = {}, options?: Options) =>
        (await client.call("operations", name, JSON.stringify(args), options)).value,
    },
  };
}
