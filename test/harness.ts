import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxProvider, type AssistantMessage, type Message, type RegisterFauxProviderOptions } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createHost, type Host } from "../src/host.ts";

export type Step = (messages: Message[]) => AssistantMessage;

// One faux provider serves every trajectory; each request is routed to the script of the
// trajectory named in its latest system prompt, and every request the provider received is kept.
// The last message of a request starts with the host's readings block: `requests` keeps each request without it
// and `readings` keeps its text, so stack assertions do not depend on readings that change every inference.
export function scriptedProvider(scripts: Record<string, Step[]>, options?: RegisterFauxProviderOptions) {
  const faux = fauxProvider(options);
  const requests: Record<string, Message[][]> = {};
  const readings: Record<string, string[]> = {};
  const route = (context: { messages: Message[] }) => {
    faux.appendResponses([route]);
    const preamble = (context.messages as { sections?: Record<string, string> }[]).findLast((message) => message.sections?.preamble)?.sections?.preamble;
    const name = /^You are (\S+),/.exec(preamble ?? "")?.[1] ?? "unknown";
    const messages = structuredClone(context.messages);
    const content = messages.at(-1)?.content;
    const reading = Array.isArray(content) ? content[0] : undefined;
    if (reading?.type === "text" && reading.text.startsWith("[Host readings at this inference")) {
      (readings[name] ??= []).push(reading.text);
      (content as unknown[]).shift();
    }
    (requests[name] ??= []).push(messages);
    const step = scripts[name]?.shift();
    if (!step) throw new Error(`No scripted response left for ${name}`);
    return step(context.messages);
  };
  // The faux provider takes a queued response when a request starts and runs it later, so each
  // scripted trajectory gets a queued route to let all of them request at the same time.
  faux.setResponses(Object.keys(scripts).map(() => route));
  return { faux, requests, readings };
}

export function tempDir(prefix: string) {
  return mkdtempSync(join(tmpdir(), prefix));
}

export async function startHost(stateDir: string, cwd: string, faux: ReturnType<typeof fauxProvider>) {
  const modelRuntime = await ModelRuntime.create({ authPath: join(stateDir, "auth.json"), modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  return createHost({ stateDir, cwd, model: faux.getModel(), modelRuntime });
}

// The human's session cookie, obtained as a browser does: by exchanging a fresh launch code on the first request.
export async function humanCookie(server: { launch: () => string }) {
  const response = await fetch(server.launch(), { redirect: "manual" });
  return response.headers.get("set-cookie")!.split(";")[0];
}

export async function until<T>(check: () => T | undefined | false, what: string, timeoutMs = 15000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export const settled = (host: Host) =>
  until(() => host.state().trajectories.every((t) => t.state === "idle" && t.pending === 0), "all trajectories idle");

export function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function textOf(message: Message | undefined) {
  if (!message) return "";
  return typeof message.content === "string"
    ? message.content
    : message.content.map((block) => ("text" in block ? block.text : JSON.stringify(block))).join("");
}

// Pids of this test process's descendants whose command line matches, so a check never sees another run's processes.
export function descendants(pattern: RegExp) {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)!)
    .map(([, pid, ppid, command]) => ({ pid: Number(pid), ppid: Number(ppid), command }));
  const tree = new Set([process.pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows) if (tree.has(row.ppid) && !tree.has(row.pid)) grew = !!tree.add(row.pid);
  }
  return rows.filter((row) => tree.has(row.pid) && row.pid !== process.pid && pattern.test(row.command)).map((row) => row.pid);
}
