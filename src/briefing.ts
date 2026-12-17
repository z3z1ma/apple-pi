import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { TrajectoryInfo } from "./browser-contract.ts";

export const briefingBytes = 8192;
type Briefing = NonNullable<TrajectoryInfo["briefing"]>;

// Never block on pipes or follow a file symlink. Read a bounded snapshot, even if a writer
// appends during the read; a partial or invalid revision isn't a usable briefing.
function snapshot(fd: number): Briefing | undefined {
  const before = fstatSync(fd);
  if (!before.isFile() || before.size > briefingBytes) return;
  const bytes = Buffer.alloc(before.size);
  let offset = 0;
  while (offset < bytes.length) {
    const n = readSync(fd, bytes, offset, bytes.length - offset, offset);
    if (!n) return;
    offset += n;
  }
  const after = fstatSync(fd);
  if (before.size !== after.size || before.ctimeMs !== after.ctimeMs || before.mtimeMs !== after.mtimeMs) return;
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!text.trim() || text.includes("\0")) return;
  return { text, updatedAt: after.mtime.toISOString() };
}

export function readBriefing(root: string, id: string): Briefing | undefined {
  const dir = join(root, id);
  let fd: number | undefined;
  try {
    if (!lstatSync(dir).isDirectory()) return;
    fd = openSync(join(dir, "briefing.md"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    return snapshot(fd);
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Share the agent-home scan and recursive watch. A generation lets an unchanged roster skip
// even the per-row map lookup; replacing rather than mutating keeps published states stable.
export function createBriefings(root: string, changed: () => void) {
  const entries = new Map<string, Briefing>();
  let generation = 0;
  return {
    get generation() {
      return generation;
    },
    get: (id: string) => entries.get(id),
    observe: (id: string, file?: string) => {
      if (file !== undefined && file !== "briefing.md") return;
      const prior = entries.get(id);
      const next = readBriefing(root, id);
      if (prior?.text === next?.text && prior?.updatedAt === next?.updatedAt) return;
      if (next) entries.set(id, next);
      else entries.delete(id);
      generation++;
      changed();
    },
  };
}
