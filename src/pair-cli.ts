import { createInterface } from "node:readline";
import encodeQR from "qr";
import { z } from "zod";
import { pairingSocket } from "./profile.ts";
import { readStateDir } from "./startup-config.ts";

const usage = `Usage: apple-pi pair [owner-id]
Run in a private terminal (ssh -t) as the running host's OS user, with the same APPLE_PI_STATE_DIR.
Named sign-in requires an owner ID. Use a five-minute device code, QR or URI, then compare and approve here.`;
const message = z.union([
  z.object({ error: z.string() }),
  z.object({ uri: z.string(), origin: z.string(), manual: z.union([z.string().length(20), z.string().length(24)]) }),
  z.object({ match: z.string().regex(/^\d{6}$/) }),
  z.object({ approved: z.literal(true) }),
]);

function display(uri: string, origin: string, manual: string) {
  console.log("Keep this invitation private. Expires in 5 minutes. Ctrl-C cancels.");
  console.log("Scan in Apple Pi, paste this URI, or choose Enter code:");
  console.log(uri);
  // The block characters are white modules. Force the same contrast on both light and dark terminals.
  const qr = encodeQR(uri, "ascii", { border: 4 }).trimEnd();
  console.log(
    qr
      .split("\n")
      .map((row) => `\x1b[97;40m${row}\x1b[0m`)
      .join("\n"),
  );
  console.log(`Host: ${origin}\nDevice code: ${manual.match(/.{4}/g)?.join("-")}`);
}

async function pair(owner: string) {
  const socket = pairingSocket(readStateDir(), owner);
  const replies = createInterface({ input: socket });
  socket.once("close", () => replies.close());
  let prompt: ReturnType<typeof createInterface> | undefined;
  try {
    for await (const line of replies) {
      const reply = message.parse(JSON.parse(line));
      if ("error" in reply) return reply.error;
      if ("uri" in reply) display(reply.uri, reply.origin, reply.manual);
      else if ("match" in reply) {
        console.log(`Compare with your phone: ${reply.match}`);
        process.stdout.write("Only if they match, enter the six digits to approve owner access: ");
        prompt = createInterface({ input: process.stdin, terminal: false });
        prompt.once("line", (answer) => {
          if (answer !== reply.match) return void socket.destroy();
          socket.write(JSON.stringify(answer) + "\n");
        });
        prompt.once("close", () => socket.destroy());
      } else {
        console.log("Approved. Check your phone to confirm pairing finished.");
        return;
      }
    }
    return "Pairing cancelled, expired or disconnected. Run apple-pi pair to try again.";
  } finally {
    prompt?.close();
    socket.destroy();
  }
}

async function run([owner = "solo", ...extra]: string[]) {
  if (owner === "--help" || owner === "-h") return console.log(usage);
  if (extra.length || !process.stdin.isTTY || !process.stdout.isTTY) return usage;
  return pair(owner).catch(() => "Cannot pair. Check that this profile's host is running and supports apple-pi pair.");
}
const error = await run(process.argv.slice(3));
if (error) {
  console.error(error);
  process.exitCode = 1;
}
