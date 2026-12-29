import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { type McpOAuthConfig, validateMcpServerConfig, isMcpServerOverride } from "@earendil-works/pi-mcp";
import { mcpName, mcpUrl, type McpConfig } from "./core/mcp.ts";
import { refuse } from "./server-http.ts";
import type { McpOptions } from "./mcp-session.ts";
import { managedConfig } from "./mcp-config.ts";

export type McpEntry = { revision: string; config: McpConfig; source?: string; settings?: McpOptions };
const limit = 4 * 1024 * 1024;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
type Fields = Record<string, unknown>;
function object(value: unknown): value is Fields {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function read(path: string, privateFile = false): Fields {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) return {};
  if (!file.isFile() || file.size > limit) throw new Error();
  if (privateFile && process.getuid && (file.uid !== process.getuid() || file.mode & 0o077)) throw new Error();
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!object(raw)) throw new Error();
  return raw;
}
function write(path: string, value: unknown) {
  const data = JSON.stringify(value, null, 2) + "\n";
  if (Buffer.byteLength(data) > limit) refuse(400, "MCP configuration exceeds 4 MiB.");
  const temp = `${path}.${randomUUID()}`;
  try {
    writeFileSync(temp, data, { mode: 0o600, flag: "wx", flush: true });
    renameSync(temp, path);
  } catch {
    rmSync(temp, { force: true });
    refuse(503, "Could not save MCP configuration.");
  }
}

function home(path: string) {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

// The file is Pi's mcpServers map, not a serialized copy of the browser form.
// Preserve arbitrary external fields; only entries written by the editor round-trip through it.
function encode(config: McpConfig) {
  const common = { enabled: config.enabled, ...(config.description && { description: config.description }) };
  if (config.transport === "stdio")
    return {
      ...common,
      command: config.command,
      args: config.args,
      env: Object.fromEntries(config.env.map((k) => [k, `\${${k}}`])),
    };
  return {
    ...common,
    url: config.url,
    ...(config.tokenEnv && { headers: { Authorization: `Bearer \${${config.tokenEnv}}` } }),
  };
}
function editor(name: string, raw: Fields, meta: unknown): McpEntry | undefined {
  if (meta === undefined) return;
  // A manual change to a scoped entry must not silently turn it into a global grant.
  if (!object(meta) || meta.digest !== digest(raw)) throw new Error();
  const shared = { name, project: meta.project, enabled: raw.enabled, description: raw.description ?? "" };
  const target = raw.command
    ? { transport: "stdio", command: raw.command, args: raw.args, env: Object.keys(object(raw.env) ? raw.env : {}) }
    : {
        transport: "http",
        url: raw.url,
        auth: meta.auth,
        tokenEnv: meta.tokenEnv,
      };
  const result = managedConfig.safeParse({ ...shared, ...target });
  if (!result.success || digest(encode(result.data)) !== meta.digest) throw new Error();
  return { revision: digest([name, raw, meta]), config: result.data };
}
function checked(name: string, raw: Fields) {
  const parsed = validateMcpServerConfig(name, raw);
  if (parsed.kind === "invalid" || raw.auth !== undefined || raw.protocol === "2026-07-28") throw new Error();
  return parsed;
}
class UnsupportedOAuth extends Error {}

// Pi validates the loopback address and port agreement but retains unknown fields.
// Don't silently fall back to dynamic registration or ignore a client secret.
function oauthSettings(oauth: McpOAuthConfig, authorization: boolean) {
  if (authorization) throw new UnsupportedOAuth("Choose either OAuth or an Authorization header.");
  if (Object.keys(oauth).some((key) => !["clientId", "callbackUrl", "callbackPort"].includes(key)))
    throw new UnsupportedOAuth("Only oauth.clientId, callbackUrl and callbackPort are supported.");
  const { clientId } = oauth;
  if (clientId !== undefined && !clientId.trim()) throw new UnsupportedOAuth("Expected a nonempty oauth.clientId.");
  return { ...(clientId && { clientId }), ...loopback(oauth) };
}

function explicitPort(callbackUrl: string) {
  // Fixed redirect URIs must match the registration byte-for-byte. URL.port
  // alone loses an explicit :80 and URL.href can add a trailing slash.
  const match = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?(?:\/[^?#\s]*)?$/i.exec(callbackUrl);
  if (typeof callbackUrl !== "string" || !match || Number(match[1]) === 0 || Number(match[1]) > 65535)
    throw new UnsupportedOAuth("Expected an HTTP loopback callback URL without credentials, query or fragment.");
  return match[1] ? Number(match[1]) : undefined;
}

export function loopback({ callbackUrl = "http://127.0.0.1/callback", callbackPort = 0 }: McpOAuthConfig) {
  if (!Number.isInteger(callbackPort) || callbackPort < 0 || callbackPort > 65535)
    throw new UnsupportedOAuth("Invalid OAuth callback port.");
  const port = explicitPort(callbackUrl);
  if (port) {
    if (callbackPort && callbackPort !== port) throw new UnsupportedOAuth("Conflicting OAuth callback ports.");
    return { callbackUrl, port };
  }
  const redirect = new URL(callbackUrl);
  if (callbackPort) redirect.port = String(callbackPort);
  return { callbackUrl: redirect.href, port: callbackPort };
}

function imported(name: string, raw: Fields, path: string, project: string | null, cwd: string): McpEntry {
  const parsed = checked(name, raw);
  const base = {
    name,
    project,
    enabled: parsed.config.enabled !== false,
    description: parsed.config.description ?? "",
  };
  const settings: McpOptions = { timeout: parsed.config.timeout };
  if (parsed.kind === "stdio") {
    const { command, args = [], env, cwd: dir = "." } = parsed.config;
    settings.env = env;
    settings.cwd = resolve(cwd, home(dir));
    const config: McpConfig = { ...base, transport: "stdio", command: home(command), args: args.map(home), env: [] };
    return { config, source: path, revision: digest([path, name, raw, settings.cwd]), settings };
  }
  const { url, headers, oauth } = parsed.config;
  if (!mcpUrl(url)) throw new Error();
  settings.headers = headers;
  const authorization = Object.keys(headers ?? {}).some((k) => k.toLowerCase() === "authorization");
  if (oauth && Object.keys(oauth).length) settings.oauth = oauthSettings(oauth, authorization);
  else settings.autoOAuth = !authorization;
  const config: McpConfig = { ...base, transport: "http", url, auth: settings.oauth ? "oauth" : "none" };
  return { config, source: path, revision: digest([path, name, raw]), settings };
}

type Catalog = { entries: Map<string, McpEntry>; problems: string[] };
function add(
  catalog: Catalog,
  path: string,
  project: string | null,
  cwd: string,
  name: string,
  raw: unknown,
  meta: unknown,
) {
  if (!mcpName.test(name) || !object(raw)) throw new Error();
  if (project && isMcpServerOverride(raw)) {
    if (raw.enabled === false) catalog.entries.delete(name);
    return;
  }
  if (catalog.entries.size >= 64 && !catalog.entries.has(name)) throw new Error();
  catalog.entries.set(name, editor(name, raw, meta) ?? imported(name, raw, path, project, cwd));
}
function importProblem(path: string, name: string, error: unknown) {
  const detail = error instanceof UnsupportedOAuth ? ` ${error.message}` : "";
  return `${path}: invalid or unsupported MCP server ${name.slice(0, 64)}.${detail}`;
}
function overlay(catalog: Catalog, path: string, project: string | null, cwd: string, profile = false) {
  let doc: Fields;
  try {
    doc = read(path);
    if (doc.mcpServers !== undefined && !object(doc.mcpServers)) throw new Error();
  } catch {
    catalog.problems.push(`Cannot read ${path}. Expected JSON with an mcpServers object.`);
    return;
  }
  const meta = profile && object(doc.applePi) ? new Map(Object.entries(doc.applePi)) : new Map();
  for (const [name, raw] of Object.entries(doc.mcpServers ?? {})) {
    try {
      add(catalog, path, project, cwd, name, raw, meta.get(name));
    } catch (error) {
      catalog.entries.delete(name);
      catalog.problems.push(importProblem(path, name, error));
    }
  }
}

export function mcpSources(stateDir: string) {
  const path = join(stateDir, "mcp.json");
  const catalogs = new Map<string, Catalog>();
  function catalog(cwd: string) {
    const cached = catalogs.get(cwd);
    if (cached) return cached;
    const result: Catalog = { entries: new Map(), problems: [] };
    overlay(result, join(homedir(), ".pi/agent/mcp.json"), null, cwd);
    overlay(result, join(cwd, ".mcp.json"), cwd, cwd);
    overlay(result, join(cwd, ".pi/mcp.json"), cwd, cwd);
    overlay(result, path, null, cwd, true);
    catalogs.set(cwd, result);
    return result;
  }
  function writable() {
    let doc: Fields;
    try {
      doc = read(path);
    } catch {
      return refuse(503, "Cannot read the profile mcp.json; nothing was overwritten.");
    }
    if (!object(doc.mcpServers ?? {}) || !object(doc.applePi ?? {})) return refuse(503, "Invalid profile mcp.json.");
    return doc;
  }
  function edit(name: string, next: McpConfig | undefined) {
    const doc = writable();
    const servers = new Map(Object.entries(doc.mcpServers ?? {}));
    const meta = new Map(Object.entries(doc.applePi ?? {}));
    if (next) {
      if (servers.size >= 64 && !servers.has(name)) return refuse(400, "At most 64 servers are supported.");
      const raw = encode(next);
      servers.set(name, raw);
      meta.set(name, {
        digest: digest(raw),
        revision: randomUUID(),
        project: next.project,
        ...(next.transport === "http" && { auth: next.auth, tokenEnv: next.tokenEnv }),
      });
    } else {
      servers.delete(name);
      meta.delete(name);
    }
    write(path, { ...doc, mcpServers: Object.fromEntries(servers), applePi: Object.fromEntries(meta) });
    catalogs.clear();
  }
  function refresh(cwd: string) {
    const previous = catalogs.get(cwd);
    catalogs.delete(cwd);
    const current = catalog(cwd);
    const retired = [];
    for (const [name, entry] of previous?.entries ?? []) {
      if (current.entries.get(name)?.revision !== entry.revision) retired.push(entry.revision);
    }
    // Global file changes apply to other open projects on their next use as well.
    catalogs.clear();
    catalogs.set(cwd, current);
    return retired;
  }
  return { catalog, edit, refresh };
}

// Trust and handshake metadata are bound to the precise source, project and server
// definition. Never write into a checkout or copy its environment or headers.
export function mcpMetadata(stateDir: string) {
  const file = join(stateDir, "mcp-discovery.json");
  let data: Fields;
  try {
    data = read(file, true);
  } catch {
    data = {};
  }
  function get(id: string) {
    const row = data[id];
    return object(row) ? row : {};
  }
  function update(id: string, values: Fields) {
    const next = { ...data, [id]: { ...get(id), ...values } };
    write(file, next);
    data = next;
  }
  return { get, update };
}
