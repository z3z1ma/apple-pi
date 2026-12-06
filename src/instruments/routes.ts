import { createHash } from "node:crypto";
import { readdir, readFile, realpath } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, extname, join, sep } from "node:path";
import type { Host } from "../host.ts";
import { readJson, sendJson } from "../server.ts";
import { choiceOptions, validateInstrument } from "./validate.ts";

const revisionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

const imageTypes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };

// The task whose directory holds the file. Only task files are served.
async function owningTask(host: Host, path: string) {
  const real = await realpath(path);
  for (const task of host.state().tasks) {
    const dir = await realpath(task.dir).catch(() => null);
    if (dir && real.startsWith(dir + sep)) return { task, dir, real };
  }
  throw new Error(`${path} is not a file in a task directory.`);
}

async function listInstruments(host: Host, taskId: number) {
  const task = host.state().tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`No task ${taskId}.`);
  const dir = join(task.dir, "instruments");
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith(".json")).sort();
  return Promise.all(names.map(async (name) => ({ name, path: join(dir, name), revision: revisionOf(await readFile(join(dir, name))) })));
}

// Records the human's choice as a quiet task message. The revision is the one the host reads now; a
// choice made on a view of an earlier revision is refused rather than moved to the changed content.
async function choose(host: Host, { path, revision, option, note }: { path: string; revision: string; option: string; note?: string }) {
  const { task, dir, real } = await owningTask(host, path);
  if (dirname(real) !== join(dir, "instruments")) throw new Error(`${path} is not an instrument.`);
  const bytes = await readFile(real);
  const current = revisionOf(bytes);
  if (current !== revision) throw new Error(`The instrument changed since it was loaded (now ${current}); nothing was recorded.`);
  const result = validateInstrument(bytes.toString("utf8"));
  if (!result.ok) throw new Error("The instrument is not valid; nothing was recorded.");
  const chosen = choiceOptions(result.spec).find((o) => o.id === option);
  if (!chosen) throw new Error(`The instrument has no option ${option}; nothing was recorded.`);
  const body = `Chose ${chosen.label} (option ${chosen.id}): file:${path}@${current}#option=${chosen.id}${note?.trim() ? `\n\n${note.trim()}` : ""}`;
  const latest = host
    .mentions(`file:${path}@${current}#option=`)
    .messages.filter((m) => m.author === null && m.task_id === task.id && m.body.startsWith("Chose "))
    .at(-1);
  if (latest?.body === body) return { text: `This choice is already recorded as message ${latest.id}; nothing new was recorded.` };
  return host.call(null, "send", { task: task.id, message: body });
}

export async function instrumentRoute(host: Host, request: IncomingMessage, url: URL, response: ServerResponse) {
  const path = url.pathname;
  if (request.method === "GET" && /^\/api\/tasks\/\d+\/instruments$/.test(path)) {
    sendJson(response, 200, await listInstruments(host, Number(path.split("/")[3])));
  } else if (request.method === "GET" && path === "/api/file") {
    const { real } = await owningTask(host, url.searchParams.get("path") ?? "");
    const bytes = await readFile(real);
    response.writeHead(200, {
      "content-type": imageTypes[extname(real).toLowerCase()] ?? "text/plain; charset=utf-8",
      "x-revision": revisionOf(bytes),
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox",
    });
    response.end(bytes);
  } else if (request.method === "POST" && path === "/api/choices") {
    sendJson(response, 200, await choose(host, await readJson(request)));
  } else if (request.method === "GET" && path === "/api/mentions") {
    sendJson(response, 200, host.mentions(url.searchParams.get("text") ?? ""));
  } else if (request.method === "GET" && path.startsWith("/api/entries/")) {
    const owner = host.entryOwner(decodeURIComponent(path.split("/")[3]));
    sendJson(response, owner ? 200 : 404, owner ?? { error: "no such entry" });
  } else return false;
  return true;
}
