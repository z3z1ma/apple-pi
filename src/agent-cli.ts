import { readFileSync } from "node:fs";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { agentUsage, mcpUsage } from "./agent-usage.ts";
import type { McpClient } from "./core/tool-results.d.ts";
import { hostClient, redact } from "./program-client.ts";

const usage = `Usage in an Apple Pi agent shell:
  apple-pi types
${agentUsage}
Discovery prints a JSON array, or one descriptor for an exact name.
Calls print the host's JSON result. Omit JSON to read stdin (empty or TTY: {}).
Use --host with --revision for published operations. Commands and results may be recorded.`;

async function parameters(arg: string | undefined) {
  const body = arg ?? (process.stdin.isTTY ? "{}" : (await text(process.stdin)) || "{}");
  try {
    return { body, value: JSON.parse(body) };
  } catch {
    throw new Error("Invalid JSON. Pass one quoted JSON value or pipe JSON to stdin.");
  }
}

function detail<T>(items: T[], key: keyof T, query?: string) {
  if (query === undefined) return items;
  const match = items.find((item) => item[key] === query);
  if (!match) throw new Error(`No MCP entry with ${String(key)} ${JSON.stringify(query)}. Omit it to list entries.`);
  return match;
}

async function mcpCommand(client: McpClient, args: string[]) {
  const [action = "servers", server, key, arg] = args;
  if (action === "servers" && server === undefined) return client.servers();
  if (!server || args.length > 4) throw new Error(mcpUsage);
  const remote = client.server(server);
  if (action === "call" || action === "get") {
    if (!key) throw new Error(mcpUsage);
    return remote[action](key, (await parameters(arg)).value);
  }
  if (arg !== undefined) throw new Error(mcpUsage);
  return inspectMcp(remote, action, key);
}

async function inspectMcp(remote: ReturnType<McpClient["server"]>, action: string, key?: string) {
  switch (action) {
    case "servers":
      if (key === undefined) return remote.info();
      break;
    case "tools":
      return detail(await remote.tools(), "name", key);
    case "resources":
      return detail(await remote.resources(), "uri", key);
    case "templates":
      return detail(await remote.templates(), "uriTemplate", key);
    case "prompts":
      return detail(await remote.prompts(), "name", key);
    case "read":
      if (key) return remote.read(key);
  }
  throw new Error(mcpUsage);
}

function single(values: string[] | undefined) {
  if (values && values.length > 1) throw new Error("Supply each option only once.");
  return values?.[0];
}

function options(args: string[], discovery: boolean) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { host: { type: "string", multiple: true }, revision: { type: "string", multiple: true } },
  });
  const host = single(values.host);
  const revision = single(values.revision);
  if (discovery && revision !== undefined) throw new Error(usage);
  return { host, revision, args: positionals };
}

function namespaceFor(command: string) {
  if (command === "skills") return "skills";
  if (command === "operation" || command === "operations") return "operations";
  if (command === "control" || command === "controls") return "controls";
  return "tools";
}

function parse(argv: string[]) {
  const command = argv[0]!;
  const namespace = namespaceFor(command);
  const discovery = namespace === "skills" || command === namespace;
  const operands = namespace === "tools" && !discovery ? argv : argv.slice(1);
  const { host, revision, args } = namespace === "operations" ? options(operands, discovery) : { args: operands };
  const [name, arg] = args;
  if (args.length > (discovery ? 1 : 2) || (!discovery && !name)) throw new Error(usage);
  if (discovery) return { namespace, discovery: true, host, name } as const;
  return { namespace, discovery: false, host, revision, name: name!, arg } as const;
}

function offline(args: string[]) {
  if (args[0] === "mcp" && args.length === 2 && ["--help", "-h"].includes(args[1]!))
    return `Usage with an agent identity:
${mcpUsage}
Discovery prints a JSON array, or one descriptor for an exact name, URI or URI template.
servers SERVER includes full server-provided instructions when available.
Pass call arguments as a JSON object; get requires string values. Omit JSON to read stdin (empty or TTY: {}).
Results are MCP JSON. A tool-level failure returns isError: true.`;
  if (args[0] !== "types") return;
  if (args.length !== 1) throw new Error(usage);
  if (!process.env.APPLE_PI_TYPES) throw new Error("Run this command from an Apple Pi agent shell.");
  return readFileSync(process.env.APPLE_PI_TYPES, "utf8").trimEnd();
}

async function main(args: string[]) {
  const local = offline(args);
  if (local !== undefined) return local;
  const client = hostClient();
  if (args[0] === "mcp") return JSON.stringify(await mcpCommand(client.mcp, args.slice(1)));
  const command = parse(args);
  if (!command.discovery) {
    const { namespace, name, arg, host, revision } = command;
    return (await client.call(namespace, name, (await parameters(arg)).body, { host, revision })).raw.trim();
  }
  const { namespace, name, host } = command;
  const list = await client.list(namespace, name, { host });
  if (!name) return JSON.stringify(list);
  const match = list.find((entry) => entry.name === name);
  if (!match) throw new Error(`No ${name} in ${namespace}. Run apple-pi ${namespace} to list names.`);
  return JSON.stringify(match);
}

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
});
try {
  process.stdout.write(redact(await main(process.argv.slice(2))) + "\n");
} catch (error) {
  console.error(`apple-pi: ${redact((error as Error).message)}`);
  process.exitCode = 1;
}
