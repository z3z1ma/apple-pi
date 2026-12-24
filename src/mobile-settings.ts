import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import os from "node:os";
import { join } from "node:path";
import type { MobileAccess } from "./core/devices.ts";

// Only canonical IP literals get here. In particular, IPv4-mapped IPv6
// addresses and alternate numeric spellings cannot expand the allowlist.
function rank(host: string) {
  if (host.includes(":")) return /^f[cd][\da-f]{2}:/.test(host) ? 3 : 0;
  return ipv4Rank(host);
}

function ipv4Rank(host: string) {
  const [first, second] = host.split(".").map(Number) as [number, number];
  if (first === 100 && second >= 64 && second <= 127) return 1;
  if (first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)) return 2;
  return 0;
}

export function privateIP(host: string) {
  return rank(host) > 0;
}

function canonical(address: string) {
  if (isIP(address) === 4) return address;
  if (isIP(address) === 6) return URL.parse(`https://[${address}]`)?.hostname.slice(1, -1);
  return undefined;
}

export function mobileAddresses(): MobileAccess["addresses"] {
  const found = new Map<string, string>();
  for (const [name, interfaces] of Object.entries(os.networkInterfaces())) {
    const label = /^(?:utun|tun|wg|tailscale)\d*$/i.test(name) ? `VPN · ${name}` : name;
    for (const { address, internal } of interfaces ?? []) {
      const host = canonical(address);
      if (!internal && host && privateIP(host) && !found.has(host)) found.set(host, label);
    }
  }
  return Array.from(found, ([host, label]) => ({ host, label })).sort((a, b) => rank(a.host) - rank(b.host));
}

const path = (stateDir: string) => join(stateDir, "mobile-access.json");

// A saved choice can open a network listener at boot. Ignore neither a
// malformed record nor unsafe permissions, and don't follow a replacement link.
export function readMobileBind(stateDir: string): string | null {
  let fd: number;
  try {
    fd = openSync(path(stateDir), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > 1024 || (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077)))
      throw new Error("Expected a private mobile access setting.");
    return parseSetting(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
}

function parseSetting(text: string): string {
  const value = JSON.parse(text);
  if (typeof value?.bind !== "string" || Object.keys(value).length !== 1) throw new Error("Invalid mobile setting.");
  return value.bind;
}

export function saveMobileBind(stateDir: string, bind: string | null) {
  const file = path(stateDir);
  if (bind === null) return rmSync(file, { force: true });
  const temp = `${file}.${randomUUID()}`;
  try {
    writeFileSync(temp, JSON.stringify({ bind }), { flag: "wx", mode: 0o600, flush: true });
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}
