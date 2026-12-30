import { iconPath } from "../core/app-icon.ts";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import type { AppMetadata, WorkerSpec } from "../core/page-api.d.ts";
import { maxWorkerTimeout } from "../core/worker-timeout.ts";
import type { Task } from "../store.ts";
import { taskOwner, versionLimitBytes } from "./history.ts";
import { settingsSpec } from "./settings.ts";
import { parseWorkerEvent } from "./worker-events.ts";

// A slot in a particular home. Changing the bytes, renaming the owning
// agent or moving the state directory doesn't change the installation.
export function appId(owner: string | Task, path: string) {
  const key = typeof owner === "string" ? owner : taskOwner(owner);
  return createHash("sha256")
    .update(JSON.stringify([key, basename(path)]))
    .digest("hex");
}

type Element = DefaultTreeAdapterMap["element"];
const attribute = (node: Element, name: string) => node.attrs.find((attr) => attr.name === name)?.value;
function duration(name: "every" | "timeout", value: string) {
  const match = /^(\d+)([smhd])$/.exec(value);
  const units: Record<string, number> = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
  const ms = match ? Number(match[1]) * units[match[2]!]! : 0;
  if (name === "timeout") {
    if (ms < 60000 || ms > maxWorkerTimeout) throw new Error('Use a timeout from 1m to 1h, such as timeout="30m".');
  } else if (ms < 60000 || ms > 30 * 86400000) throw new Error('Use an interval from 1m to 30d, such as every="5m".');
  return ms;
}
function flag(name: string, value: string) {
  if (value && value !== name) throw new Error(`Use ${name} without a value.`);
  return true;
}
function singleFile(value: string) {
  if (!value.trim() || value.length > 4096 || value.includes("\0")) throw new Error("Expected one file path.");
  return value;
}
function workerSpec(node: Element) {
  const spec: WorkerSpec = { startup: false, manual: false };
  for (const { name, value } of node.attrs) {
    switch (name) {
      case "type":
        break;
      case "manual":
      case "startup":
        spec[name] = flag(name, value);
        break;
      case "every":
      case "timeout":
        spec[name] = duration(name, value);
        break;
      case "file":
        spec.file = singleFile(value);
        break;
      case "on":
        if (value.length > 4096) throw new Error("Worker event filter too long.");
        spec.on = parseWorkerEvent(JSON.parse(value));
        break;
      default:
        throw new Error(`Unknown worker attribute: ${name}.`);
    }
  }
  return spec;
}
function validate(spec: WorkerSpec, scheduled: boolean) {
  if (scheduled && spec.every) throw new Error("Use either a schedule or every, not both.");
  if (!scheduled && !(spec.manual || spec.startup || spec.every || spec.file || spec.on))
    throw new Error("Specify manual, startup, every, file or on for the worker.");
  return spec;
}
function scriptText(node: Element) {
  return node.childNodes.map((n) => ("value" in n ? n.value : "")).join("");
}
function worker(nodes: Element[], settings: AppMetadata["settings"]) {
  const node = nodes[0]!;
  const code = scriptText(node);
  try {
    if (nodes.length !== 1) throw new Error("An app has at most one worker script.");
    if (Buffer.byteLength(code) > 512 * 1024)
      throw new Error("Workers require a script up to 512 KiB in an app up to 8 MiB.");
    if (!code.trim()) throw new Error("Empty worker script.");
    if (settings?.error) throw new Error(settings.error);
    const spec = validate(workerSpec(node), !!settings?.schedule);
    return { worker: spec, code };
  } catch (error) {
    return { worker: { manual: false, startup: false, error: (error as Error).message.slice(0, 512) }, code };
  }
}
function validIcon(content: string) {
  return /^[a-z][a-z0-9-]{0,47}$/.test(content) || !!iconPath(content);
}
function presentation(node: Element, metadata: AppMetadata) {
  const name = attribute(node, "name");
  const content = attribute(node, "content")?.trim();
  if (!content || /[\p{Cc}\p{Bidi_Control}]/u.test(content)) return;
  if (name === "apple-pi-title" && content.length <= 128) metadata.title ??= content;
  if (name === "apple-pi-icon" && validIcon(content)) metadata.icon ??= content;
}
// Honor HTML parsing (including raw script text, comments and inert templates),
// never execute the page to discover capabilities or metadata.
function parseManifest(bytes: Buffer): Manifest {
  const metadata: AppMetadata = {};
  const scripts: Element[] = [];
  const declarations: Element[] = [];
  const pending: DefaultTreeAdapterMap["node"][] = [parse(bytes.toString("utf8"))];
  while (pending.length) {
    const node = pending.pop()!;
    if ("childNodes" in node) for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]!);
    if (!("tagName" in node) || node.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
    if (node.tagName === "meta") presentation(node, metadata);
    if (node.tagName !== "script") continue;
    const type = attribute(node, "type");
    if (type === "apple-pi-worker") scripts.push(node);
    if (type === "apple-pi-settings") declarations.push(node);
  }
  return describe(metadata, scripts, declarations);
}
function describe(metadata: AppMetadata, scripts: Element[], declarations: Element[]) {
  if (declarations.length) {
    try {
      if (declarations.length !== 1) throw new Error("Use just one settings script.");
      metadata.settings = settingsSpec(scriptText(declarations[0]!), scripts.length > 0);
    } catch (error) {
      metadata.settings = { fields: [], error: `App settings: ${(error as Error).message.slice(0, 512)}` };
    }
  }
  if (!scripts.length) return metadata;
  const source = worker(scripts, metadata.settings);
  const every = source.worker.every;
  if (every) metadata.settings = { ...(metadata.settings ?? { fields: [] }), every };
  return { ...metadata, ...source };
}
// Source is content-addressed, so repeated library scans or status reads
// need not parse every HTML document. Never cache authorization or a home.
type Manifest = AppMetadata & { code?: string };
const cache = new Map<string, Manifest>();
export function manifest(bytes: Buffer, revision: string): Manifest {
  if (bytes.length > versionLimitBytes) return {};
  const saved = cache.get(revision);
  if (saved) return saved;
  const entry = parseManifest(bytes);
  if (cache.size >= 32) cache.delete(cache.keys().next().value!);
  if (!entry.code || entry.code.length <= 512 * 1024) cache.set(revision, entry);
  return entry;
}
export function appMetadata(owner: string | Task, path: string, bytes: Buffer, revision: string): AppMetadata {
  const identity = { appId: appId(owner, path) };
  if (!path.endsWith(".html")) return identity;
  const { code: _, ...meta } = manifest(bytes, revision);
  return { ...identity, ...meta };
}
