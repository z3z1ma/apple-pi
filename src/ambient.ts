import { createHash } from "node:crypto";
import { constants, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "@earendil-works/pi-ai";

const AMBIENT_LIMIT = 4096;
const files = ["AGENTS.md", "INVARIANTS.md"] as const;
type Layer = { file: (typeof files)[number]; path: string } & (
  | { status: "accepted"; bytes: number; sha256: string; text: string }
  | { status: "missing" }
  | { status: "rejected"; reason: string }
);
export type AmbientSnapshot = Array<(Layer & { section?: string }) | { file: "mcp"; section: string }>;

type LayerIdentity = Pick<Layer, "file" | "path">;

function changedDuringRead(before: ReturnType<typeof fstatSync>, after: ReturnType<typeof fstatSync>, size: number) {
  return (
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs ||
    before.ctimeMs !== after.ctimeMs ||
    size !== after.size
  );
}

function decodeLayer(base: LayerIdentity, bytes: Buffer): Layer {
  const size = bytes.length;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { ...base, status: "rejected", reason: "not valid UTF-8" };
  }
  return { ...base, status: "accepted", bytes: size, sha256: createHash("sha256").update(bytes).digest("hex"), text };
}

function readLayer(fd: number, base: LayerIdentity): Layer {
  const before = fstatSync(fd);
  if (!before.isFile()) return { ...base, status: "rejected", reason: "not a regular file" };
  if (before.size > AMBIENT_LIMIT)
    return { ...base, status: "rejected", reason: `${before.size} bytes exceeds the ${AMBIENT_LIMIT}-byte limit` };
  const buffer = Buffer.alloc(AMBIENT_LIMIT + 1);
  let size = 0;
  while (size < buffer.length) {
    const n = readSync(fd, buffer, size, buffer.length - size, null);
    if (!n) break;
    size += n;
  }
  if (size > AMBIENT_LIMIT) return { ...base, status: "rejected", reason: `exceeds the ${AMBIENT_LIMIT}-byte limit` };
  const after = fstatSync(fd);
  if (changedDuringRead(before, after, size))
    return { ...base, status: "rejected", reason: "file changed while being read" };
  return decodeLayer(base, buffer.subarray(0, size));
}

// A bounded read of regular files only. No partial text from an invalid revision enters the prompt.
function observe(root: string, file: Layer["file"]): Layer {
  const path = join(root, file);
  const base = { file, path };
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    return readLayer(fd, base);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { ...base, status: "missing" }
      : { ...base, status: "rejected", reason: (error as Error).message };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Store the exact rendered section alongside its observed source, so future wording changes do
// not change the reconstructed request or invalidate its hash.
export function readAmbient(root: string): AmbientSnapshot {
  return files.map((file) => {
    const layer = observe(root, file);
    if (layer.status === "missing") return layer;
    const authority =
      layer.file === "AGENTS.md"
        ? "human foundational context; takes precedence over INVARIANTS.md"
        : "collaborative context; subordinate to AGENTS.md";
    const body =
      layer.status === "accepted"
        ? layer.text
        : `Host: rejected ${layer.path}: ${layer.reason}. No contents from this file were included.`;
    return { ...layer, section: `# Workspace ${layer.file} (${authority})\n\n${body}` };
  });
}

const sectionKey = (file: AmbientSnapshot[number]["file"]) => `apple-pi:ambient:${file}`;
const keys = new Set([...files.map(sectionKey), sectionKey("mcp")]);

// Reserved sections are host-owned, not part of context.json. Strip any prior versions from
// all editable system messages before injecting the current observations into the leading one.
// The stable prompt prefix is unchanged between observations with identical content.
export function withAmbient(stack: Message[], snapshot: AmbientSnapshot): Message[] {
  const sections: Record<string, string> = {};
  for (const layer of snapshot) {
    if (layer.section !== undefined) sections[sectionKey(layer.file)] = layer.section;
  }
  return stack.map((message, index) => {
    if (message.role !== "system") return message;
    const existing = Object.fromEntries(Object.entries(message.sections ?? {}).filter(([name]) => !keys.has(name)));
    if (index === 0) Object.assign(existing, sections);
    if (!message.sections && !Object.keys(existing).length) return message;
    return { ...message, sections: existing };
  });
}
