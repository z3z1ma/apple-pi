import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// One Xauthority record, scoped to this server by its private file and random cookie.
// FamilyWild and an empty display number let Xvfb choose a free display atomically.
function authority() {
  const name = Buffer.from("MIT-MAGIC-COOKIE-1");
  const cookie = randomBytes(16);
  return Buffer.concat([
    Buffer.from([0xff, 0xff, 0, 0, 0, 0, 0, name.length]),
    name,
    Buffer.from([0, cookie.length]),
    cookie,
  ]);
}

function displayNumber(server: ChildProcess) {
  const ready = Promise.withResolvers<string>();
  const timeout = setTimeout(() => ready.reject(new Error("Xvfb startup timed out")), 10_000);
  server.once("error", (error) =>
    ready.reject(new Error(`Cannot start Xvfb. Install Xvfb or provide a graphical session. ${error.message}`)),
  );
  server.once("exit", (code, signal) => ready.reject(new Error(`Xvfb exited during startup (${signal ?? code})`)));
  let number = "";
  server.stdout
    ?.on("error", ready.reject)
    .setEncoding("utf8")
    .on("data", (data: string) => {
      number += data;
      if (/^\d{1,5}\n$/.test(number)) ready.resolve(number.trim());
      else if (!/^\d{1,5}$/.test(number)) ready.reject(new Error("Invalid Xvfb display number"));
    });
  return ready.promise.finally(() => clearTimeout(timeout));
}

export async function prepareBrowserDisplay(
  env: NodeJS.ProcessEnv,
): Promise<{ env: NodeJS.ProcessEnv; close: () => void }> {
  if (env.DISPLAY || env.WAYLAND_DISPLAY) return { env, close: () => {} };

  const dir = mkdtempSync(join(tmpdir(), "apple-pi-x11-"));
  const auth = join(dir, "Xauthority");
  let server: ChildProcess | undefined;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    process.off("exit", close);
    server?.kill();
    rmSync(dir, { recursive: true, force: true });
  }
  try {
    writeFileSync(auth, authority(), { mode: 0o600 });
    // If the host is killed, Chrome loses its pipe. Let Xvfb shut itself down
    // after its last client leaves, too (allowing for brief startup reconnects).
    server = spawn(
      "Xvfb",
      ["-displayfd", "1", "-nolisten", "tcp", "-auth", auth, "-terminate", "5", "-screen", "0", "2880x1800x24"],
      {
        env,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    process.once("exit", close);
    server.once("exit", close);
    const number = await displayNumber(server);
    // Neither the readiness pipe nor the server should hold the host open.
    server.stdout?.destroy();
    server.unref();
    return { env: { ...env, DISPLAY: `:${number}`, XAUTHORITY: auth }, close };
  } catch (error) {
    close();
    throw error;
  }
}
