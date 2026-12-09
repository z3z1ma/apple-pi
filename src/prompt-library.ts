import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import type { PromptContent, PromptTemplate } from "./browser-contract.ts";

import { nativeResourceFiles, resourceFile } from "./layout.ts";

const MAX_PROMPT_BYTES = 256 * 1024;

// The Pi agent directory in the host process is private runtime state, not the human's library.
function roots(workspace: string, stateDir: string, home: string): [PromptTemplate["source"], string][] {
  return [
    ["core", resourceFile("prompts")],
    ["personal", join(home, ".pi", "agent", "prompts")],
    ["workspace", join(workspace, ".pi", "prompts")],
    ["state", join(stateDir, "prompts")],
  ];
}

function markdownFiles(root: string, source: PromptTemplate["source"]) {
  const embedded = source === "core" ? nativeResourceFiles("prompts") : undefined;
  if (embedded) return embedded.filter((name) => name.endsWith(".md") && name.length > 3).sort();
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((file) => file.isFile() && file.name.endsWith(".md") && file.name.length > 3)
      .map((file) => file.name)
      .sort();
  } catch {
    return [];
  }
}

// Never follow a file symlink or block on an entry replaced with a pipe during discovery.
function readMarkdown(path: string): string | undefined {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_PROMPT_BYTES) return;
    const buffer = Buffer.alloc(MAX_PROMPT_BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      const n = readSync(fd, buffer, size, buffer.length - size, null);
      if (!n) break;
      size += n;
    }
    if (size > MAX_PROMPT_BYTES) return;
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size));
  } finally {
    closeSync(fd);
  }
}

function readPrompt(root: string, file: string, source: PromptTemplate["source"]): PromptContent | undefined {
  try {
    const raw =
      source === "core" ? readFileSync(resourceFile(`prompts/${file}`), "utf8") : readMarkdown(join(root, file));
    if (raw === undefined) return;
    const { frontmatter, body: text } = parseFrontmatter(raw);
    const first = text.split("\n").find((line) => line.trim()) ?? "";
    const description =
      (typeof frontmatter.description === "string" && frontmatter.description) ||
      (first.length > 60 ? `${first.slice(0, 60)}...` : first);
    return { id: `${source}:${file}`, name: file.slice(0, -3), description, source, text };
  } catch {
    // An invalid entry should not prevent discovery of the rest of the library.
    return undefined;
  }
}

export function listPrompts(workspace: string, stateDir: string, home = homedir()): PromptTemplate[] {
  const entries: PromptTemplate[] = [];
  for (const [source, root] of roots(workspace, stateDir, home)) {
    for (const file of markdownFiles(root, source)) {
      const prompt = readPrompt(root, file, source);
      if (prompt) {
        const { text: _text, ...entry } = prompt;
        entries.push(entry);
      }
    }
  }
  return entries;
}

export function getPrompt(
  workspace: string,
  id: string,
  stateDir: string,
  home = homedir(),
): PromptContent | undefined {
  for (const [source, root] of roots(workspace, stateDir, home)) {
    // Resolve against known direct children rather than treating an ID as a path.
    const file = markdownFiles(root, source).find((file) => `${source}:${file}` === id);
    if (file) return readPrompt(root, file, source);
  }
  return undefined;
}
