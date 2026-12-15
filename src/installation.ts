import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

// Use stable OS identities, not a mutable account name. Resolve system tools
// explicitly so the workspace cannot supply a replacement reg.exe or whoami.exe.
function windowsIdentity() {
  const root = process.env.SystemRoot;
  if (!root) throw new Error("Missing SystemRoot for Windows installation identity.");
  const read = (tool: string, args: string[]) =>
    execFileSync(join(root, "System32", tool), args, { encoding: "utf8", windowsHide: true });
  const registry = read("reg.exe", [
    "query",
    "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
    "/v",
    "MachineGuid",
    "/reg:64",
  ]);
  const id = /MachineGuid\s+REG_SZ\s+([\da-f-]+)/i.exec(registry)?.[1];
  const user = /,"(S-1-\d+(?:-\d+)+)"\s*$/i.exec(read("whoami.exe", ["/user", "/fo", "csv", "/nh"]))?.[1];
  return { id, user };
}

function unixIdentity() {
  const id =
    process.platform === "darwin"
      ? /"IOPlatformUUID"\s*=\s*"([\da-f-]+)"/i.exec(
          execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], { encoding: "utf8" }),
        )?.[1]
      : readFileSync("/etc/machine-id", "utf8").trim();
  return { id, user: process.getuid?.() };
}

// Never use a hostname or probe a foreign PID to infer that a shared home is idle.
let machine: string | undefined;
function machineFingerprint() {
  if (machine) return machine;
  const { id, user } = process.platform === "win32" ? windowsIdentity() : unixIdentity();
  if (!id || !/^[a-f0-9]{32}$/i.test(id.replaceAll("-", "")) || user === undefined)
    throw new Error("Cannot establish this machine and user for exclusive Apple Pi state.");
  machine = createHash("sha256").update(`apple-pi:${id}:${user}`).digest("hex");
  return machine;
}

const installation = z.object({ id: z.uuid(), machine: z.string(), directory: z.string(), inode: z.string() });

// The marker is intentionally outside workspace.db and the portable checkpoint. Publish complete bytes
// atomically, even on concurrent first launch. Refuse raw profile copies rather than cloning an identity.
export function installationId(stateDir: string): string {
  const machine = machineFingerprint();
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const directory = realpathSync(stateDir);
  const inode = String(statSync(directory, { bigint: true }).ino);
  const file = join(directory, "installation.json");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const id = randomUUID();
    const temporary = join(directory, `.installation-${id}`);
    writeFileSync(temporary, JSON.stringify({ id, machine, directory, inode }), { flag: "wx", mode: 0o600 });
    try {
      linkSync(temporary, file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    } finally {
      unlinkSync(temporary);
    }
    text = readFileSync(file, "utf8");
  }
  const record = installation.safeParse(JSON.parse(text));
  if (
    !record.success ||
    record.data.machine !== machine ||
    record.data.directory !== directory ||
    record.data.inode !== inode
  )
    throw new Error(
      `State directory ${stateDir} belongs to a different machine, user or location, or has an invalid installation record. Use a new local APPLE_PI_STATE_DIR.`,
    );
  return record.data.id;
}
