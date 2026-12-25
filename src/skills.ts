import { constants } from "node:fs";
import { lstat, open, opendir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import type { Skill } from "./browser-contract.ts";

const HEADER_BYTES = 16 * 1024;
const MAX_DIRECTORIES = 2048;
const MAX_ENTRIES = 32768;

// A .git file (worktree) is as much a boundary as a .git directory. Outside a
// repository, don't inherit skills from arbitrary parents such as /tmp.
async function projectDirectories(cwd: string) {
  const dirs: string[] = [];
  for (let dir = cwd; dir !== dirname(dir); dir = dirname(dir)) {
    dirs.push(dir);
    if (await lstat(join(dir, ".git")).catch(() => undefined)) return dirs;
  }
  return [cwd];
}

async function roots(cwd: string) {
  const home = homedir();
  const roots: [Skill["source"], string][] = [];
  for (const dir of await projectDirectories(resolve(cwd))) {
    if (dir !== home) roots.push(["project", join(dir, ".agents/skills")]);
    roots.push(["project", join(dir, ".pi/skills")]);
  }
  roots.push(["personal", join(home, ".agents/skills")], ["personal", join(home, ".pi/agent/skills")]);
  return roots;
}

// Follow installed links but never wait on a FIFO, including after a swap.
// Read just a bounded prefix; the potentially large instruction body isn't metadata.
async function header(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOCTTY);
  try {
    if (!(await file.stat()).isFile()) return;
    const bytes = Buffer.alloc(HEADER_BYTES);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await file.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    const end = bytes.indexOf("\n---");
    if (end < 0 || !/^---[ \t]*\r?(?:\n|$)/.test(bytes.toString("latin1", end + 1, size))) return;
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, end + 4));
  } finally {
    await file.close();
  }
}

async function readSkill(path: string, source: Skill["source"]): Promise<Skill | undefined> {
  const text = await header(path);
  if (!text || !/^---\r?\n/.test(text)) return;
  const { frontmatter } = parseFrontmatter(text);
  const name = frontmatter.name ?? basename(dirname(path));
  if (typeof name !== "string" || name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return;
  const description = frontmatter.description;
  if (typeof description !== "string" || !description.trim() || description.length > 1024) return;
  const manual = frontmatter["disable-model-invocation"] === true;
  return { name, description: description.trim(), path, source, manual };
}

type Scan = { seen: Set<string>; remaining: number; skills: Map<string, Skill> };

async function visit(dir: string, source: Skill["source"], scan: Scan): Promise<void> {
  const path = join(dir, "SKILL.md");
  const marker = await stat(path).catch(() => undefined);
  if (marker?.isFile()) {
    const skill = await readSkill(path, source);
    if (skill && !scan.skills.has(skill.name)) scan.skills.set(skill.name, skill);
    return;
  }
  for (const child of await children(dir, scan)) await discover(child, source, scan);
}

async function children(dir: string, scan: Scan) {
  const children: string[] = [];
  for await (const entry of await opendir(dir)) {
    if (--scan.remaining < 0) return [];
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    if (entry.isDirectory() || entry.isSymbolicLink()) children.push(join(dir, entry.name));
  }
  return children.sort();
}

async function discover(dir: string, source: Skill["source"], scan: Scan) {
  if (scan.remaining <= 0 || scan.seen.size >= MAX_DIRECTORIES) return;
  try {
    const key = await realpath(dir);
    if (scan.seen.has(key)) return;
    scan.seen.add(key);
    await visit(dir, source, scan);
  } catch {
    // An absent library, broken link or malformed skill doesn't invalidate its siblings.
  }
}

export async function skills(cwd: string, audience: "human" | "agent"): Promise<Skill[]> {
  const scan: Scan = { seen: new Set(), remaining: MAX_ENTRIES, skills: new Map() };
  for (const [source, dir] of await roots(cwd)) await discover(dir, source, scan);
  // Resolve names before filtering: a manual project skill also shadows an automatic personal one.
  return [...scan.skills.values()]
    .filter((skill) => audience === "human" || !skill.manual)
    .sort((a, b) => a.name.localeCompare(b.name));
}
