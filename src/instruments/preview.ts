// Offline authoring driver. Browser traffic terminates here, never at a running host. Only the
// explicit input and fixture are data; neither the rendered page nor its reads select a disk path.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Browser, type Page, type Request } from "playwright-core";
import { isNative, resourceFile, runtimeCommand } from "../layout.ts";
import { decodedAsset, frameHeaders, staticFile } from "../server-assets.ts";

type Diagnostic = (message: string) => void;
const { positionals, values } = parseArgs({
  args: process.argv.slice(isNative ? 3 : 2),
  allowPositionals: true,
  options: { fixture: { type: "string" }, width: { type: "string" }, theme: { type: "string" } },
});
const [input = "", output = ""] = positionals;
const themes = values.theme ? [values.theme] : ["light", "dark"];
const widths = values.width ? [Number(values.width)] : [390, 480, 1280];
if (
  positionals.length !== 2 ||
  !input ||
  !output ||
  !/\.(json|html)$/i.test(input) ||
  !themes.every((t) => ["light", "dark"].includes(t)) ||
  !widths.every((w) => Number.isInteger(w) && w >= 240 && w <= 3840)
) {
  console.error(
    `usage: ${runtimeCommand("instruments/preview")} <view.json|view.html> <new-directory> [--fixture file.json] [--width 240..3840] [--theme light|dark]`,
  );
  process.exit(2);
}
const bundle = resourceFile("dist/ui/preview.js");
if (!existsSync(bundle))
  throw new Error("Missing preview UI. Build the interface (npm run build) or reinstall Apple Pi.");
const text = await readFile(input, "utf8");
const revision = "sha256:" + createHash("sha256").update(text).digest("hex");
const view = { path: `/preview/instruments/${basename(input)}`, revision, text };
const html = /\.html$/i.test(input);
const fixture: { data?: Record<string, unknown>; files?: Record<string, unknown> } = values.fixture
  ? JSON.parse(await readFile(values.fixture, "utf8"))
  : {};
const origin = "https://preview.invalid";
const shell = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>sessionStorage.setItem("apple-pi-token", "offline")</script><script type="module" src="/preview.js"></script>`;

// Use the real JSON source protocol. Missing samples surface beside the component, not as successful empty reads.
function samples(request: Request) {
  const names = Object.keys(JSON.parse(text).data ?? {});
  const events = request.postDataJSON().views.flatMap((view: unknown) =>
    names.map((name) => {
      const outcome = Object.hasOwn(fixture.data ?? {}, name)
        ? { value: fixture.data?.[name] }
        : { error: `missing preview fixture: data.${name}` };
      return JSON.stringify({ view, name, ...outcome }) + "\n";
    }),
  );
  return { contentType: "application/x-ndjson", body: events.join("") };
}

function sampleFile(request: Request) {
  const path = new URL(request.url()).searchParams.get("path")?.replace(/^\/preview\//, "");
  if (!path || !Object.hasOwn(fixture.files ?? {}, path)) return null;
  const value = fixture.files?.[path];
  const body = typeof value === "string" ? value : JSON.stringify(value);
  return { body, headers: { "x-revision": "sha256:" + createHash("sha256").update(body).digest("hex") } };
}

function sampleRead(request: Request) {
  const { source } = request.postDataJSON();
  const path = source?.file;
  return typeof path === "string" && Object.hasOwn(fixture.files ?? {}, path)
    ? { json: { value: fixture.files?.[path] } }
    : null;
}

function api(path: string, request: Request, error: Diagnostic) {
  switch (path) {
    case "/api/views/data":
      return samples(request);
    case "/api/views/errors":
      error(request.postDataJSON().message);
      return { json: {} };
    case "/api/views/read":
      return sampleRead(request);
    case "/api/file":
      return sampleFile(request);
    case "/api/mentions":
      return { json: { messages: [], links: [] } };
    case "/api/watch":
    case "/api/events":
      return { contentType: "application/x-ndjson", body: "" };
    default:
      return null;
  }
}

function offline(path: string, request: Request, error: Diagnostic) {
  const reply = api(path, request, error);
  if (reply) return reply;
  const message = `Offline preview cannot answer ${path}`;
  error(message);
  return { status: 403, json: { error: message } };
}

function response(request: Request, error: Diagnostic) {
  const { origin: from, pathname } = new URL(request.url());
  if (from !== origin) return null;
  if (pathname === "/frame" && request.method() === "POST")
    return { headers: frameHeaders, body: new URLSearchParams(request.postData() ?? "").get("doc") ?? "" };
  if (pathname.startsWith("/api/")) return offline(pathname, request, error);
  return asset(pathname);
}

async function asset(pathname: string) {
  if (pathname === "/") return { contentType: "text/html", body: shell };
  if (pathname === "/input") return { json: view };
  if (pathname === "/preview.js") return { contentType: "text/javascript", path: bundle };
  const file = staticFile(pathname);
  return file && { contentType: file[1], body: await decodedAsset(file) };
}

async function prepare(page: Page, error: Diagnostic) {
  page.on("pageerror", (reason) => error(reason.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") error(msg.text());
  });
  await page.context().route("**/*", async (route) => {
    try {
      const reply = await response(route.request(), error);
      if (reply) await route.fulfill(reply);
      else await route.abort();
    } catch (reason) {
      error(reason instanceof Error ? reason.message : String(reason));
      await route.abort().catch(() => {});
    }
  });
  await page.goto(origin);
  await page.locator(".authored").waitFor({ state: "attached" });
  if (html) await page.frameLocator("iframe").locator("html").waitFor({ state: "attached" });
  else await page.locator(".authored > :not(.reading)").first().waitFor({ state: "attached" });
  await page.waitForLoadState("networkidle");
}

async function capture(browser: Browser, width: number, theme: string) {
  const height = 844;
  const page = await browser.newPage({
    viewport: { width, height },
    colorScheme: theme === "dark" ? "dark" : "light",
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const errors = new Set<string>();
  const error: Diagnostic = (message) => {
    if (errors.size < 20) errors.add(String(message).slice(0, 1000));
  };
  page.setDefaultTimeout(8000);
  const result: { width: number; height: number; theme: string; png?: string; overflow?: number } = {
    width,
    height,
    theme,
  };
  // The document itself may be stuck in script; don't rely on timers running in its renderer.
  const watchdog = setTimeout(() => {
    error("Preview timed out");
    void page.close();
  }, 15000);
  try {
    await prepare(page, error);
    const frame = html ? page.frame({ url: `${origin}/frame` }) : page.mainFrame();
    if (!frame) throw new Error("Preview frame did not load");
    Object.assign(
      result,
      await frame.evaluate((html) => {
        const root = html ? document.documentElement : document.querySelector<HTMLElement>(".view-page");
        if (!root) throw new Error("Preview page did not load");
        return {
          overflow: Math.max(0, root.scrollWidth - root.clientWidth),
          contentHeight: root.scrollHeight,
          text: root.innerText.slice(0, 500),
        };
      }, html),
    );
    const png = `${width}-${theme}.png`;
    await page.screenshot({ path: join(output, png) });
    result.png = png;
  } catch (reason) {
    error(reason instanceof Error ? reason.message : String(reason));
  } finally {
    clearTimeout(watchdog);
    await page.close();
  }
  return { ...result, errors: [...errors] };
}

const browser = await chromium
  .launch({
    channel: "chrome",
    timeout: 15000,
    chromiumSandbox: true,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("APPLE_PI_"))),
  })
  .catch((reason: unknown) => {
    console.error(
      "Offline preview needs Google Chrome installed in its standard location. Could not start Chrome:",
      reason instanceof Error ? reason.message : reason,
    );
    process.exit(1);
  });
const captures = [];
try {
  await mkdir(output, { mode: 0o700 });
  for (const width of widths) for (const theme of themes) captures.push(await capture(browser, width, theme));
} finally {
  await browser.close();
}
const report = JSON.stringify(
  { file: resolve(input), revision, offline: true, directory: resolve(output), captures },
  null,
  2,
);
await writeFile(join(output, "report.json"), report + "\n");
console.log(report);
if (captures.some((result) => result.errors.length || (result.overflow ?? 0) > 0)) process.exitCode = 1;
