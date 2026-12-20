import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "node:test";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type AssistantMessage,
  type FauxResponseFactory,
  type Message,
  type RegisterFauxProviderOptions,
} from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { chromium, webkit, type Browser, type Page } from "playwright-core";
import { isSideThreadName } from "../src/core/trajectory-name.ts";
import { createHost, findModel, type Host } from "../src/host.ts";
import { serve as serveHost } from "../src/server.ts";
import { queryReadOnly } from "../src/store.ts";

export type Step = (messages: Message[]) => AssistantMessage | Promise<AssistantMessage>;
type Args = Parameters<typeof fauxToolCall>[1];

// A scripted tool call, with arguments fixed or computed from the request that reaches it.
export const call =
  (name: string, args: Args | ((messages: Message[]) => Args)): Step =>
  (messages) =>
    fauxAssistantMessage(fauxToolCall(name, typeof args === "function" ? args(messages) : args), {
      stopReason: "toolUse",
    });
export const say =
  (text: string): Step =>
  () =>
    fauxAssistantMessage(text);

// The agent learns where its stack lives only from the session fact in its latest system prompt.
export function contextPath(messages: Message[]) {
  const preamble = (messages as any[]).findLast((message) => message.sections?.preamble).sections.preamble as string;
  return /Your working stack is stored in (\S+context\.json)\./.exec(preamble)![1]!;
}

export const rows = (stateDir: string, query: string) =>
  queryReadOnly(join(stateDir, "workspace.db"), query).rows as unknown as any[][];

function trajectoryName(messages: Message[]) {
  const preamble = (messages as { sections?: Record<string, string> }[]).findLast(
    (message) => message.sections?.preamble,
  )?.sections?.preamble;
  return /^You are (\S+),/.exec(preamble ?? "")?.[1] ?? "unknown";
}

// Extract the current reading and remove all historical readings for content-only assertions.
function takeReading(messages: Message[]): string | undefined {
  const content = messages.at(-1)?.content;
  const reading = Array.isArray(content) ? content[0] : undefined;
  if (reading?.type !== "text" || !reading.text.startsWith("[host] inference ")) return undefined;
  omitReadingsInPlace(messages);
  return reading.text;
}

function omitReadingsInPlace(messages: Message[]) {
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "toolResult") continue;
    if (!Array.isArray(message.content)) continue;
    for (let i = message.content.length - 1; i >= 0; i--) {
      const block = message.content[i];
      if (block?.type === "text" && block.text.startsWith("[host] inference ")) message.content.splice(i, 1);
    }
  }
}

export function omitReadings(messages: Message[]) {
  const clone = structuredClone(messages);
  omitReadingsInPlace(clone);
  return clone;
}

function nextStep(scripts: Record<string, Step[]>, name: string) {
  return (scripts[name] ?? (isSideThreadName(name) ? scripts["Side-*"] : undefined))?.shift();
}

// One faux provider serves every trajectory; each request is routed to the script of the
// trajectory named in its latest system prompt, and every request the provider received is kept.
// `fullRequests` preserves all reading blocks; `requests` omits them so existing
// content assertions do not depend on changing readings. `readings` tracks the fresh block each time.
// Like a real provider, each request first hands its payload, here the context, to the SDK's payload hook; `wire`
// keeps the sha256 of each payload's JSON.
export function scriptedProvider(scripts: Record<string, Step[]>, options?: RegisterFauxProviderOptions) {
  const faux = fauxProvider(options);
  const requests: Record<string, Message[][]> = {};
  const fullRequests: Record<string, Message[][]> = {};
  const readings: Record<string, string[]> = {};
  const wire: Record<string, string[]> = {};
  const route: FauxResponseFactory = async (context, stream, _state, model) => {
    faux.appendResponses([route]);
    const name = trajectoryName(context.messages);
    (wire[name] ??= []).push(createHash("sha256").update(JSON.stringify(context)).digest("hex"));
    await stream?.onPayload?.(context, model);
    (fullRequests[name] ??= []).push(structuredClone(context.messages));
    const messages = structuredClone(context.messages);
    const reading = takeReading(messages);
    if (reading !== undefined) (readings[name] ??= []).push(reading);
    (requests[name] ??= []).push(messages);
    const step = nextStep(scripts, name);
    if (!step) throw new Error(`No scripted response left for ${name}`);
    return step(context.messages);
  };
  // The faux provider takes a queued response when a request starts and runs it later, so each
  // scripted trajectory gets a queued route to let all of them request at the same time.
  faux.setResponses(Object.keys(scripts).map(() => route));
  return { faux, requests, fullRequests, readings, wire };
}

// Every directory made here is removed when the test process exits, whether its tests passed or not.
const made: string[] = [];
process.on("exit", () => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

export function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

// A host whose model is the faux provider's, or a real model from Pi's catalog named provider/id.
export async function startHost(
  stateDir: string,
  cwd: string,
  from: ReturnType<typeof fauxProvider> | string,
  network?: Parameters<typeof createHost>[0]["network"],
  automaticSupervisor = false,
) {
  const modelRuntime = await ModelRuntime.create({
    authPath: join(stateDir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  if (typeof from !== "string") modelRuntime.registerNativeProvider(from.provider);
  const model = typeof from === "string" ? findModel(modelRuntime.getModels(), from) : from.getModel();
  if (!model) throw new Error(`${from} is not in Pi's model catalog`);
  const host = await createHost({
    stateDir,
    cwd,
    model,
    modelRuntime,
    ...(network && { network }),
    // Keep unrelated scripted tests deterministic. Production schedules reads by default.
    automaticSupervisor,
  });
  hosts.add(host);
  return host;
}

export async function serve(...args: Parameters<typeof serveHost>) {
  const server = await serveHost(...args);
  servers.add(server);
  function launchAt(pathname: string, cwd?: string) {
    const url = new URL(server.launch(cwd));
    url.pathname = pathname;
    return url.href;
  }
  return { ...server, launchAt };
}

export async function launchBrowser(engine = process.env.APPLE_PI_TEST_WEBKIT ? "webkit" : "chromium") {
  const browser = await (engine === "webkit"
    ? webkit.launch()
    : chromium.launch({ channel: "chrome", headless: true }));
  browsers.add(browser);
  return browser;
}

// Every browser, host and server a test opened closes when the test ends, whether it passed or not. A script that is not
// a test file, such as the demo or a host a test runs in another process, closes its own.
const browsers = new Set<Browser>();
const hosts = new Set<Host>();
const servers = new Set<Awaited<ReturnType<typeof serveHost>>>();
if (process.argv[1]?.endsWith(".test.ts"))
  afterEach(async () => {
    await Promise.all([...browsers].map((browser) => browser.close()));
    await Promise.all([...hosts].map((host) => host.stop()));
    await Promise.all([...servers].map((server) => server.close()));
    browsers.clear();
    hosts.clear();
    servers.clear();
  });

// Sends a message as the human does.
export const send = (host: Host, to: string, message: string) => host.call(null, "send", { to: [to], message });

// The shell words that call an operation as the agent whose program runs them; the JSON parameters follow.
const apiCall = (path: string) =>
  `curl -sS --fail-with-body -H "Authorization: Bearer $APPLE_PI_TOKEN" $APPLE_PI_URL/api/${path} -d`;
export const opCall = (name: string) => apiCall(`ops/${name}`);
export const toolCall = (name: string) => apiCall(`tools/${name}`);

// The human's bearer token, obtained as the page does: by exchanging the launch code from the URL's fragment.
export async function humanToken(server: { url: string; launch: () => string }) {
  const code = new URLSearchParams(new URL(server.launch()).hash.slice(1)).get("code");
  const response = await fetch(`${server.url}api/session`, { method: "POST", body: JSON.stringify({ code }) });
  return ((await response.json()) as { token: string }).token;
}

export async function until<T>(
  check: () => T | undefined | false | Promise<T | undefined | false>,
  what: string,
  timeoutMs = 15000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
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
  for (let grew = true; grew;) {
    grew = false;
    for (const row of rows) if (tree.has(row.ppid) && !tree.has(row.pid)) grew = !!tree.add(row.pid);
  }
  return rows
    .filter((row) => tree.has(row.pid) && row.pid !== process.pid && pattern.test(row.command!))
    .map((row) => row.pid);
}

// Opens a task from the Tasks page by its name, as the page's own navigation does.
export async function openTask(page: Page, name: string) {
  await page.evaluate(() => (history.pushState(null, "", "/tasks"), dispatchEvent(new Event("route"))));
  await page.locator(".task-line > .t", { hasText: name }).first().click();
}

// Waits until a task whose name starts with these words exists and the page counts it among the open tasks.
export async function taskShown(page: Page, host: Host, name: string) {
  await until(() => host.state().tasks.some((task) => task.title.startsWith(name)), `task ${name}`);
  const open = host.state().tasks.filter((task) => task.status !== "closed").length;
  await page.locator('nav .go-to .row[data-place="tasks"] .count', { hasText: new RegExp(`^${open}$`) }).waitFor();
}
