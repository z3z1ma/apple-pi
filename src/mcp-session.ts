import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { RequestOptions } from "@modelcontextprotocol/sdk/shared/protocol.js";
import { ErrorCode, ListToolsResultSchema, McpError } from "@modelcontextprotocol/sdk/types.js";
import { mcpEnv, type McpConfig, type McpRpc } from "./core/mcp.ts";
import type { McpOAuth, McpOAuthSettings } from "./mcp-oauth.ts";
import { endMarked } from "./shell.ts";

type Progress = (progress: number, total?: number) => void;

// Values from the owner's file remain host-only. Resolve once per connection,
// never during index generation, validation, or an individual tool call.
export interface McpOptions {
  env?: Record<string, string> | undefined;
  headers?: Record<string, string> | undefined;
  cwd?: string | undefined;
  timeout?: number | undefined;
  oauth?: McpOAuthSettings;
  autoOAuth?: boolean | undefined;
}
interface Options {
  settings?: McpOptions;
  provider?: Pick<McpOAuth, "tokens" | "refresh" | "challenge">;
  signal: AbortSignal;
  onClose: () => void;
  marker: Record<string, string>;
}

class SessionError extends Error {}

// SDK errors can include entire response bodies, request arguments and URLs.
export function publicMcpError(error: unknown): string {
  if (error instanceof SessionError) return error.message;
  if (error instanceof UnauthorizedError) return "Sign in to this MCP server.";
  if (error instanceof StreamableHTTPError && Number(error.code) > 0) return `MCP server returned HTTP ${error.code}.`;
  if (error instanceof McpError) return rpcError(error);
  if (error instanceof DOMException)
    return error.name === "TimeoutError" ? "MCP connection timed out." : "MCP request cancelled.";
  if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT")
    return "MCP command or working directory not found.";
  return "MCP connection or request failed. Check the server and its configuration.";
}

function rpcError(error: McpError) {
  if (error.code === ErrorCode.RequestTimeout) return "MCP request timed out.";
  if (error.code === ErrorCode.ConnectionClosed) return "MCP server disconnected.";
  if (error.code === ErrorCode.MethodNotFound) return "MCP server does not support this operation.";
  if (error.code === ErrorCode.InvalidParams) return "MCP server rejected the arguments.";
  return `MCP server rejected the request (code ${error.code}).`;
}

function checkName(name: string) {
  if (!mcpEnv.test(name)) throw new SessionError("Invalid or reserved MCP environment variable.");
}

function env(name: string) {
  checkName(name);
  const value = Object.hasOwn(process.env, name) && process.env[name];
  if (!value) throw new SessionError(`Set ${name} in the host environment.`);
  return value;
}

function expand(value: string) {
  if (value.startsWith("!")) throw new SessionError("MCP command substitutions are not supported.");
  return value.replace(/\$\{([^}]{1,256})\}|\$\{/g, (_, name?: string) => {
    if (!name) throw new SessionError("Invalid MCP environment reference.");
    return env(name);
  });
}

function environment(names: string[], overrides: McpOptions["env"] = {}): Record<string, string> {
  const entries = Object.entries(overrides).map(([name, value]) => {
    checkName(name);
    return [name, expand(value)] as const;
  });
  const inherited = names.filter((name) => !Object.hasOwn(overrides, name)).map((name) => [name, env(name)] as const);
  return Object.fromEntries([...inherited, ...entries]);
}

// Let the SDK own framing, routing, session identity and protocol negotiation.
const reservedHeaders = new Set([
  "accept",
  "accept-encoding",
  "connection",
  "content-length",
  "content-type",
  "content-encoding",
  "cookie",
  "cookie2",
  "expect",
  "forwarded",
  "host",
  "keep-alive",
  "last-event-id",
  "mcp-session-id",
  "mcp-name",
  "mcp-method",
  "mcp-protocol-version",
  "origin",
  "referer",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "via",
  "x-http-method",
  "x-http-method-override",
  "x-method-override",
]);

function extraHeaders(values: McpOptions["headers"] = {}, authenticated: boolean) {
  const headers = new Headers();
  for (const [name, raw] of Object.entries(values)) {
    const key = name.toLowerCase().replaceAll("_", "-");
    const value = expand(raw);
    if (
      reservedHeaders.has(key) ||
      /^(?:proxy-|sec-|x-forwarded-|(?:x-)?apple-pi-|mcp-param-)/.test(key) ||
      (authenticated && key === "authorization") ||
      headers.has(name) ||
      /\p{Cc}/u.test(value)
    )
      throw new SessionError("Invalid or reserved MCP HTTP header.");
    headers.set(name, value);
  }
  return headers;
}

// The SDK sends notifications/cancelled but doesn't abort an HTTP POST itself.
// Carry cancellation through token lookup and fetch without closing unrelated requests.
const active = new AsyncLocalStorage<{ signal: AbortSignal; fail: (error: Error) => void }>();

// Match the SDK's stdio limit, including chunked and compressed HTTP responses.
// SSE reader failures go to onerror, not to the waiting RPC, so also fail it here.
const limit = 10 * 1024 * 1024;
function bounded(response: Response, fail?: (error: Error) => void) {
  if (!response.ok || !response.body) return response;
  let remaining = limit;
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        remaining -= chunk.byteLength;
        if (remaining < 0) {
          const error = new SessionError("MCP response exceeds 10 MiB.");
          fail?.(error);
          throw error;
        }
        controller.enqueue(chunk);
      },
    }),
  );
  return new Response(body, { status: response.status, headers: response.headers });
}

function authorization(provider: Options["provider"], bearer?: string, autoOAuth?: boolean) {
  // The manager invalidates the provider before teardown. DELETE must not initiate a refresh.
  let last = bearer;
  return async (method?: string) => {
    if (!provider || method === "DELETE") return last;
    const token = (await provider.tokens())?.access_token;
    if (!token && !autoOAuth) throw new UnauthorizedError();
    last = token;
    return token;
  };
}

async function failedPost(response: Response, provider: Options["provider"], token?: string): Promise<never> {
  await response.body?.cancel();
  if (provider && (response.status === 401 || response.status === 403)) {
    if (!token || response.status === 403) {
      provider.challenge(response);
      throw new UnauthorizedError();
    }
    await provider.refresh(response, token);
    throw new SessionError("MCP authorization refreshed. Previous request was not retried.");
  }
  throw new StreamableHTTPError(response.status, "MCP POST failed");
}

// Server-initiated messages on a long-lived SSE stream and cancellation
// notifications do not belong to the POST that opened the stream.
class HttpTransport extends StreamableHTTPClientTransport {
  override send(...args: Parameters<StreamableHTTPClientTransport["send"]>) {
    const [message] = args;
    if ("id" in message && "method" in message) return super.send(...args);
    return active.exit(() => super.send(...args));
  }
}

function dispatchSignal(session: RequestInit["signal"], request?: AbortSignal) {
  if (session && request) return AbortSignal.any([session, request]);
  return request ?? session ?? null;
}

function transportFor(config: McpConfig, { provider, marker, settings = {} }: Options) {
  if (config.transport === "stdio") {
    return new StdioClientTransport({
      command: config.command,
      args: config.args,
      cwd: settings.cwd ?? config.project ?? process.cwd(),
      stderr: "ignore",
      env: { ...environment(config.env, settings.env), ...marker },
    });
  }
  const bearer = config.auth === "bearer" ? env(config.tokenEnv!) : undefined;
  if (config.auth === "oauth" && !provider) throw new UnauthorizedError();
  const tokenFor = authorization(provider, bearer, settings.autoOAuth);
  const extra = extraHeaders(settings.headers, !!provider || config.auth === "bearer");
  // Never delegate retries to SDK auth. A tool may have run even if its response failed.
  return new HttpTransport(new URL(config.url), {
    async fetch(url, init = {}) {
      const request = init.method === "POST" ? active.getStore() : undefined;
      const signal = dispatchSignal(init.signal, request?.signal);
      const token = await tokenFor(init.method);
      signal?.throwIfAborted();
      const headers = new Headers(init.headers);
      extra.forEach((value, name) => headers.set(name, value));
      if (token) headers.set("Authorization", `Bearer ${token}`);
      const response = await fetch(url, { ...init, headers, signal, redirect: "error" });
      if (!response.ok && init.method === "POST") return failedPost(response, provider, token);
      return bounded(response, request?.fail);
    },
  });
}

// connect() itself calls close() without awaiting it on initialization failure.
// All callers must join that cleanup, including the stdio shutdown escalation.
class SessionClient extends Client {
  closing?: Promise<void>;
  override close() {
    return (this.closing ??= this.shutdown());
  }
  private async shutdown() {
    const transport = this.transport;
    if (transport instanceof StreamableHTTPClientTransport && transport.sessionId) {
      await Promise.race([transport.terminateSession().catch(() => {}), delay(1500, undefined, { ref: false })]);
    }
    await super.close();
  }
}

const catalogs = {
  tools: ["tools", "tools"],
  resources: ["resources", "resources"],
  templates: ["resourceTemplates", "resources"],
  prompts: ["prompts", "prompts"],
} as const;

// Always query live. Client.listTools compiles remote output schemas and replaces
// its metadata cache on every page; neither is appropriate for a pass-through client.
async function list(client: Client, action: keyof typeof catalogs, options: () => RequestOptions) {
  const [key, capability] = catalogs[action];
  if (!client.getServerCapabilities()?.[capability]) return { [key]: [] };
  const seen = new Set<string>();
  const items: unknown[] = [];
  let cursor: string | undefined;
  let remaining = limit;
  for (;;) {
    const params = cursor === undefined ? {} : { cursor };
    const page = await listPage(client, action, params, options());
    remaining -= Buffer.byteLength(JSON.stringify(page.items));
    if (remaining < 0) throw new SessionError("MCP list exceeds 10 MiB.");
    for (const item of page.items) items.push(item);
    cursor = page.nextCursor;
    if (cursor === undefined) break;
    if (seen.has(cursor) || seen.size >= 999) throw new SessionError("Invalid or excessive MCP pagination.");
    seen.add(cursor);
  }
  return { [key]: items };
}

async function listPage(client: Client, action: string, params: { cursor?: string }, options: RequestOptions) {
  switch (action) {
    case "tools": {
      const { tools, nextCursor } = await client.request(
        { method: "tools/list", params },
        ListToolsResultSchema,
        options,
      );
      return { items: tools, nextCursor };
    }
    case "resources": {
      const { resources, nextCursor } = await client.listResources(params, options);
      return { items: resources, nextCursor };
    }
    case "templates": {
      const { resourceTemplates, nextCursor } = await client.listResourceTemplates(params, options);
      return { items: resourceTemplates, nextCursor };
    }
    default: {
      const { prompts, nextCursor } = await client.listPrompts(params, options);
      return { items: prompts, nextCursor };
    }
  }
}

function perform(client: Client, request: McpRpc, options: () => RequestOptions): Promise<unknown> {
  switch (request.action) {
    case "call":
      return client.callTool({ name: request.name, arguments: request.arguments }, undefined, options());
    case "get":
      return client.getPrompt({ name: request.name, arguments: request.arguments }, options());
    case "read":
      return client.readResource({ uri: request.uri }, options());
    default:
      return list(client, request.action, options);
  }
}

async function exchange<T>(signal: AbortSignal, work: () => Promise<T>) {
  const interrupted = Promise.withResolvers<never>();
  const http = new AbortController();
  const abort = () => {
    http.abort();
    interrupted.reject(signal.reason);
  };
  signal.addEventListener("abort", abort);
  try {
    const pending = active.run({ signal: http.signal, fail: interrupted.reject }, work);
    return await Promise.race([pending, interrupted.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
    http.abort();
  }
}

async function run(
  client: SessionClient,
  request: McpRpc,
  signal: AbortSignal,
  timeout: number,
  onProgress?: Progress,
) {
  signal.throwIfAborted();
  if (client.closing || !client.transport) throw new SessionError("MCP server disconnected.");
  // The SDK retains abort listeners after success. Only signal the in-flight page.
  let rpc: AbortController;
  const cancel = () => rpc.abort();
  const deadline = setTimeout(cancel, 600_000);
  signal.addEventListener("abort", cancel);
  try {
    return await exchange(signal, () =>
      perform(client, request, () => {
        signal.throwIfAborted();
        rpc = new AbortController();
        return {
          signal: rpc.signal,
          timeout,
          resetTimeoutOnProgress: true,
          onprogress: ({ progress, total }) => onProgress?.(progress, total),
        };
      }),
    );
  } catch (error) {
    if (signal.aborted) throw new SessionError("MCP request cancelled.");
    if (!(error instanceof McpError)) await client.close();
    throw error;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", cancel);
  }
}

export async function createMcpSession(config: McpConfig, options: Options) {
  const { signal, onClose } = options;
  signal.throwIfAborted();
  const timeout = Math.max(1, Math.min(600_000, (options.settings?.timeout ?? 60) * 1000));
  const id = randomUUID();
  const transport = transportFor(config, { ...options, marker: { ...options.marker, APPLE_PI_MCP_SESSION: id } });
  const client = new SessionClient({ name: "apple-pi", version: "1" });
  // A stdio executable may be a launcher. Finish its marked descendants even after
  // unexpected exit, without touching a replacement connection or sibling server.
  let sweep: Promise<void> | undefined;
  const cleanup = () => {
    if (config.transport === "stdio") sweep ??= endMarked("APPLE_PI_MCP_SESSION", id);
    return sweep;
  };
  client.onclose = () => {
    onClose();
    void cleanup()?.catch(() => {});
  };
  const close = async () => {
    await client.close();
    await cleanup();
  };
  try {
    await exchange(signal, () => client.connect(transport));
    signal.throwIfAborted();
    if (!client.transport) throw new SessionError("MCP server disconnected during initialization.");
  } catch (error) {
    await close();
    signal.throwIfAborted();
    throw error;
  }
  return {
    serverDescription: client.getServerVersion()?.description,
    instructions: client.getInstructions(),
    request: (request: McpRpc, signal: AbortSignal, onProgress?: Progress) =>
      run(client, request, signal, timeout, onProgress),
    close,
  };
}
