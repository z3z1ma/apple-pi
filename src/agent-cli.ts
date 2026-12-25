import { readFileSync } from "node:fs";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { hostClient, redact } from "./program-client.ts";

const usage = `Usage in an Apple Pi agent shell:
  apple-pi types
  apple-pi skills [NAME]
  apple-pi tools [NAME]
  apple-pi NAME ['JSON']
  apple-pi controls [NAME]
  apple-pi control NAME ['JSON']
  apple-pi operations [NAME] [--host HOST]
  apple-pi operation NAME [--host HOST] [--revision PIN] ['JSON']
Discovery prints a JSON array, or one descriptor for an exact name.
Calls print the host's JSON result. Omit JSON to read stdin (empty or TTY: {}).
Use --host with --revision for published operations. Commands and results may be recorded.`;

async function parameters(arg: string | undefined) {
  const body = arg ?? (process.stdin.isTTY ? "{}" : (await text(process.stdin)) || "{}");
  try {
    JSON.parse(body);
  } catch {
    throw new Error("Invalid JSON. Pass one quoted JSON value or pipe JSON to stdin.");
  }
  return body;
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

async function main(args: string[]) {
  if (args[0] === "types") {
    if (args.length !== 1) throw new Error(usage);
    if (!process.env.APPLE_PI_TYPES) throw new Error("Run this command from an Apple Pi agent shell.");
    return readFileSync(process.env.APPLE_PI_TYPES, "utf8").trimEnd();
  }
  const client = hostClient();
  const command = parse(args);
  if (!command.discovery) {
    const { namespace, name, arg, host, revision } = command;
    return (await client.call(namespace, name, await parameters(arg), { host, revision })).raw.trim();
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
