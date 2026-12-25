import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isNative, packageRoot } from "./layout.ts";

const help = `Usage: apple-pi [--headless] [--bind <private-ip:port>]
  Start or attach to your Apple Pi host (~/.apple-pi) for this directory.
  --headless runs without a view on an automatic port. --bind enables private HTTPS.

  apple-pi --help | --version
  apple-pi pair [owner-id]         Pair a phone from a private terminal
  apple-pi network --help          Set up or join a network
  apple-pi hub <config-path>       Run a network relay
  apple-pi check-view [--inline] <file>
  apple-pi preview-view <file> <new-directory> [--fixture file.json] [--width 240..3840] [--theme light|dark]

With an agent identity:
  apple-pi run [FILE|-] [args...]     Run TypeScript with the host client pi (default: stdin)
  apple-pi types                       Print the host’s TypeScript declarations ($APPLE_PI_TYPES)
  apple-pi skills [NAME]
  apple-pi tools [NAME]
  apple-pi NAME ['JSON']
  apple-pi controls [NAME]
  apple-pi control NAME ['JSON']
  apple-pi operations [NAME] [--host HOST]
  apple-pi operation NAME [--host HOST] [--revision PIN] ['JSON']
  Calls read JSON from an argument or stdin. Discovery and results are JSON.

Environment: APPLE_PI_STATE_DIR, APPLE_PI_MODEL, APPLE_PI_USERS_FILE, APPLE_PI_NETWORK_FILE,
PORT, APPLE_PI_TLS_BIND, APPLE_PI_TLS_CERT, APPLE_PI_TLS_KEY, APPLE_PI_PUBLIC_ORIGIN.
Optional network: ~/.config/apple-pi/network.json for the default profile. APPLE_PI_NETWORK_FILE=off disables it.`;

async function program(args: string[]) {
  const { programClient, redact } = await import("./program-client.ts");
  try {
    if (!args.length && process.stdin.isTTY)
      throw new Error("Usage: apple-pi run FILE [args...] or pipe TypeScript on stdin.");
    const { runProgram } = await import("./program-run.ts");
    await runProgram(args, programClient());
  } catch (error) {
    const { format } = await import("node:util");
    // A failed entrypoint may still have pending selects or timers. Do not
    // keep its host requests alive after the program has failed.
    process.stderr.write(`${redact(format(error))}\n`, () => process.exit(1));
  }
}

async function subcommand(command: string) {
  if (command === "run") await program(process.argv.slice(3));
  else if (command === "pair") await import("./pair-cli.ts");
  else if (command === "network") await import("./network-cli.ts");
  else if (command === "hub") await import("./network-hub.ts");
  else if (command === "check-view" || command === "preview-view") {
    process.argv.splice(2, 1);
    if (command === "check-view") await import("./instruments/check.ts");
    else await import("./instruments/preview.ts");
  } else await import("./agent-cli.ts");
}

// All public entrypoints, including the host-bound shell launcher, dispatch here.
// Native provider setup and resource extraction are needed only to start the host.
export async function cli(version: () => string, prepareHost?: () => Promise<void>) {
  const command = process.argv[2];
  if (command === "--version") console.log(version());
  else if (command === "--help" || command === "-h" || command === "help") console.log(help);
  else if (command && !command.startsWith("-")) await subcommand(command);
  else {
    await prepareHost?.();
    await import("./main.ts");
  }
}

if (!isNative) await cli(() => JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")).version);
