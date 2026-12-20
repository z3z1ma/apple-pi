import { randomUUID } from "node:crypto";
import { linkSync, readFileSync, lstatSync, mkdirSync, renameSync, unlinkSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { peerIdentity, readNetworkConfig } from "./network-link.ts";

// Only these errors are suitable for printing. Parser and OS errors may include secrets.
export class NetworkProblem extends Error {}

function privateDir(path: string) {
  const dir = lstatSync(path);
  if (!dir.isDirectory() || dir.uid !== process.getuid?.() || dir.mode & 0o077)
    throw new NetworkProblem("Use a private directory owned by you (mode 700). Symlinks are not accepted.");
}

export function ensurePrivateDir(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  privateDir(path);
}

function checkFile(path: string) {
  privateDir(dirname(path));
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) throw new NetworkProblem("Network file not found. Check the path.");
  if (!file.isFile() || file.uid !== process.getuid?.() || file.mode & 0o077 || file.size > 8 * 1024 * 1024)
    throw new NetworkProblem("Expected a private regular file owned by you (mode 600, at most 8 MiB).");
}

export function readPrivate(path: string) {
  checkFile(path);
  try {
    return readNetworkConfig(path);
  } catch {
    throw new NetworkProblem(
      "Invalid network file. Check JSON, unique identities, credentials and secure relay origin.",
    );
  }
}

export function savePrivate(path: string, value: unknown, replace = false) {
  privateDir(dirname(path));
  const temp = join(dirname(path), `.roster-${randomUUID()}`);
  try {
    writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx", flush: true });
    if (replace) renameSync(temp, path);
    else linkSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function withRosterLock<T>(path: string, run: () => T) {
  privateDir(dirname(path));
  const lock = `${path}.lock`;
  try {
    writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
  } catch {
    throw new NetworkProblem(
      "Cannot lock roster. Check directory permissions and concurrent writers; remove a stale .lock only after the writer exits.",
    );
  }
  try {
    return run();
  } finally {
    unlinkSync(lock);
  }
}

// Keep the wire roster compatible with older relays. Record removals under the
// roster lock *before* publishing: a crash may reserve an ID still in service,
// but cannot make an ID available for a different peer. Rotation isn't an add.
export function guardRetirements(hub: string, added: string[], removed: string[], preview = false) {
  const file = `${hub}.retired.json`;
  const exists = !!lstatSync(file, { throwIfNoEntry: false });
  const retired = new Set<string>();
  if (exists) {
    checkFile(file);
    const ids = z.array(peerIdentity.id).parse(JSON.parse(readFileSync(file, "utf8")));
    for (const id of ids) retired.add(id.toLowerCase());
  }
  for (const id of removed) retired.add(id.toLowerCase());
  if (added.some((id) => retired.has(id.toLowerCase())))
    throw new NetworkProblem("Cannot reuse a retired peer ID. Give the new machine a fresh ID in the manifest.");
  if (removed.length && !preview) savePrivate(file, [...retired], exists);
}
