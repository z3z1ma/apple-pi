import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, rmSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { installationId } from "./installation.ts";
import type { serve } from "./server.ts";
import { Refusal } from "./store.ts";

// A separate SQLite file keeps the OS writer lock for the entire process lifetime, including startup
// and shutdown. Never wait on, probe or modify workspace.db to obtain another browser session.
function claim(stateDir: string) {
  const db = new DatabaseSync(join(stateDir, "profile-owner.db"));
  try {
    db.exec("PRAGMA busy_timeout = 0; BEGIN IMMEDIATE");
  } catch (error) {
    db.close();
    const failure = error as { errcode?: number; code?: string };
    if (failure.errcode === 5 || failure.code === "SQLITE_BUSY") return false;
    throw error;
  }
  process.once("exit", () => db.close());
  return true;
}

// The socket never listens on TCP. The OS account, not possession of the installation ID, authorizes
// link issuance. A short path avoids Unix socket path limits even for deeply nested profile paths.
function launchSocket(id: string) {
  const directory = `/tmp/apple-pi-${process.getuid?.()}`;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)
    throw new Refusal(`Not a private launch directory: ${directory}`);
  return join(directory, `${id}.sock`);
}

const request = z.object({ cwd: z.string().refine(isAbsolute), desktop: z.boolean() });
const reply = z.union([
  z.object({ error: z.string() }),
  z.object({
    pid: z.int(),
    links: z
      .array(
        z.object({
          id: z.string(),
          url: z.string().regex(/^http:\/\/127\.0\.0\.1:\d+\/#code=[\w-]{43}$/),
          remote: z.string().optional(),
        }),
      )
      .min(1),
  }),
]);
type View = z.infer<typeof request>;
type Launch = z.infer<typeof reply>;

export function issueLinks(
  server: Awaited<ReturnType<typeof serve>>,
  origin: string | undefined,
  { cwd, desktop }: View,
): Launch {
  if (desktop && server.people[0]?.id !== "solo")
    return { error: "Named sign-in requires the browser CLI, not desktop mode." };
  const links = server.people.map(({ id }) => ({
    id,
    url: server.launch(cwd, id, desktop),
    ...(origin && !desktop ? { remote: `${origin}/${new URL(server.launch(cwd, id, false, origin)).hash}` } : {}),
  }));
  return { pid: process.pid, links };
}

export function showLinks(result: Launch, desktop: boolean) {
  if ("error" in result) throw new Refusal(result.error);
  const first = result.links[0]!;
  if (desktop) {
    console.log(`APPLE_PI_DESKTOP_URL=${first.url}`);
    return;
  }
  for (const { id, url, remote } of result.links) {
    const label = id === "solo" ? "" : ` (${id})`;
    console.log(`Sign in${label}: ${url}`);
    if (remote) console.log(`Remote sign in${label}: ${remote}`);
  }
  if (first.id === "solo") {
    const opener = spawn(process.platform === "darwin" ? "open" : "xdg-open", [first.url], {
      stdio: "ignore",
      detached: true,
    });
    opener.on("error", () => console.warn("Cannot open a browser; use the sign-in link above."));
    opener.unref();
  }
}

function readLine(socket: Socket, receive: (value: unknown) => void, timeout = 5000) {
  let line = "";
  socket.setEncoding("utf8");
  socket.setTimeout(timeout, () => socket.destroy());
  const read = (chunk: string) => {
    line += chunk;
    if (line.length > 1024 * 1024) return void socket.destroy();
    if (!line.includes("\n")) return;
    socket.off("data", read);
    socket.setTimeout(0);
    try {
      receive(JSON.parse(line));
    } catch {
      socket.destroy();
    }
  };
  socket.on("data", read);
}

type Pair = Awaited<ReturnType<typeof serve>>["pair"];

// Only the private launch socket grants local owner authority. Never issue
// browser links to the terminal or make approval available over HTTP.
export function pairingSocket(stateDir: string, ownerId: string) {
  if (process.platform === "win32" || !existsSync(join(stateDir, "installation.json")))
    throw new Refusal("Pairing requires a running Apple Pi host on macOS or Linux.");
  const socket = connect(launchSocket(installationId(stateDir)), () =>
    socket.write(JSON.stringify({ pair: ownerId }) + "\n"),
  );
  return socket;
}

async function pairTerminal(socket: Socket, ownerId: string, pair: Pair) {
  let match: string | undefined;
  const result = await pair(ownerId, (code) => {
    match = code;
    socket.write(JSON.stringify({ match }) + "\n");
  });
  if ("error" in result) return void socket.end(JSON.stringify(result) + "\n");
  let approved = false;
  const cancel = () => {
    if (approved) return;
    try {
      result.decide(false);
    } catch {
      // Expired or replaced by another invitation.
    }
  };
  if (socket.destroyed) return cancel();
  socket.once("close", cancel);
  const timeout = setTimeout(() => socket.destroy(), result.invite.expiresAt - Date.now());
  socket.once("close", () => clearTimeout(timeout));
  socket.write(JSON.stringify({ uri: result.invite.uri, origin: result.origin, manual: result.manual }) + "\n");
  readLine(
    socket,
    (answer) => {
      if (!match || answer !== match) return void socket.destroy();
      result.decide(true);
      approved = true;
      socket.end(JSON.stringify({ approved }) + "\n");
    },
    0,
  );
}

function exchange(path: string, view: View) {
  return new Promise<{ result: Launch; socket: Socket }>((resolve, reject) => {
    const socket = connect(path, () => socket.write(JSON.stringify(view) + "\n"));
    socket.on("error", reject);
    socket.once("close", () => reject(new Error("Launch socket closed")));
    readLine(socket, (value) => resolve({ result: reply.parse(value), socket }));
  });
}

async function attach(path: string, view: View) {
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      return await exchange(path, view);
    } catch (error) {
      // Retry only while a concurrent first launch may still be starting, never after submitting a request.
      const code = (error as NodeJS.ErrnoException).code;
      if (Date.now() >= deadline || (code !== "ENOENT" && code !== "ECONNREFUSED"))
        throw new Refusal(
          "Another host owns this profile but is unavailable. Retry after it finishes starting or stopping. No takeover attempted.",
        );
      await delay(100);
    }
  }
}

async function attachedView(path: string, view: View): Promise<never> {
  const { result, socket } = await attach(path, view);
  if (!("error" in result)) console.log(`Attached to Apple Pi host pid ${result.pid}.`);
  showLinks(result, view.desktop);
  if (view.desktop) {
    // The shell watches the sidecar. Keep its private pipe alive only while this exact owner is connected.
    await new Promise<void>((resolve) => {
      socket.once("close", resolve);
      process.stdin.once("end", resolve);
      process.stdin.resume();
    });
  }
  socket.destroy();
  process.exit(0);
}

export async function openProfile(stateDir: string, view: View | undefined, bind?: string) {
  const id = installationId(stateDir);
  // A Windows named pipe with default permissions is not a private Unix socket.
  // Keep the SQLite owner lock but do not expose a second-shell launch channel.
  if (process.platform === "win32") {
    if (!claim(stateDir))
      throw new Refusal("Another host owns this profile. Close it before starting Apple Pi on Windows.");
    return async () => () => {};
  }
  const path = launchSocket(id);
  if (!claim(stateDir)) {
    if (bind) throw new Refusal("Another host owns this profile. Restart it with --bind to enable private HTTPS.");
    // A supervised headless process must own the host, never send a launch link to service logs.
    if (!view) throw new Refusal("Another host owns this profile. Cannot start --headless.");
    return await attachedView(path, view);
  }
  // Only the lock owner may clear a socket left after a crash.
  rmSync(path, { force: true });
  return async (issue: (view: View) => Launch, pair: Pair) => {
    const server = createServer((socket) => {
      socket.on("error", () => socket.destroy());
      readLine(socket, (value) => {
        const pairing = z.strictObject({ pair: z.string() }).safeParse(value);
        if (pairing.success) return void pairTerminal(socket, pairing.data.pair, pair).catch(() => socket.destroy());
        const view = request.parse(value);
        socket.write(JSON.stringify(issue(view)) + "\n");
        if (!view.desktop) socket.end();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, resolve);
    });
    return () => server.close();
  };
}
