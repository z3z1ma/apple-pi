import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, type Browser, type Page, type Route } from "playwright-core";

const viewport = { width: 1024, height: 640 };
const keys = new Set([
  "Enter",
  "Escape",
  "Tab",
  "Backspace",
  "ArrowDown",
  "ArrowUp",
  "ArrowLeft",
  "ArrowRight",
  "Space",
]);

function target(raw: string) {
  const url = new URL(raw);
  if (
    !/^http:\/\/127\.0\.0\.1:\d+(?:[/?#]|$)/.test(raw) ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.username ||
    url.password
  )
    throw new Error("Choose a disposable http://127.0.0.1:PORT app without credentials.");
  return url;
}

// Continuing an allowed request would let Chrome follow a redirect without
// another interception. Never follow redirects in the fetch or return a 3xx.
async function localOnly(route: Route, origin: string) {
  try {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.username || url.password) return await route.abort();
    const response = await route.fetch({ maxRedirects: 0, timeout: 8000 });
    try {
      if (response.status() >= 300 && response.status() < 400) await route.abort();
      else await route.fulfill({ response });
    } finally {
      await response.dispose();
    }
  } catch {
    await route.abort().catch(() => {});
  }
}

async function openApp(browser: Browser, url: URL) {
  const context = await browser.newContext({ viewport, acceptDownloads: false, serviceWorkers: "block" });
  const page = await context.newPage();
  context.on("page", (other) => other.close().catch(() => {}));
  await context.route(/.*/, (route) => localOnly(route, url.origin));
  await context.routeWebSocket(/.*/, (socket) => socket.close());
  page.setDefaultTimeout(4000);
  const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 10000 });
  if (!response?.ok()) throw new Error("App did not load.");
  return page;
}

async function capture(dir: string, driver: string, bytes: Buffer) {
  const id = randomUUID();
  const hash = createHash("sha256").update(bytes).digest("hex");
  const path = join(dir, `${id}.jpg`);
  const info = { driver, time: new Date().toISOString(), hash };
  const options = { flag: "wx", mode: 0o600 };
  await writeFile(path, bytes, options);
  await writeFile(join(dir, `${id}.tmp`), JSON.stringify(info), options);
  await rename(join(dir, `${id}.tmp`), join(dir, `${id}.json`));
  return `file:${path}@sha256:${hash}`;
}

function point(value: string, limit: number) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n >= limit) throw new Error("Outside viewport.");
  return n;
}

async function input(page: Page, command: string) {
  const click = /^click (\d+) (\d+)$/.exec(command);
  if (click) return page.mouse.click(point(click[1]!, viewport.width), point(click[2]!, viewport.height));
  if (/^scroll -?\d{1,4}$/.test(command)) return page.mouse.wheel(0, Number(command.slice(7)));
  if (command.startsWith("key ") && keys.has(command.slice(4))) return page.keyboard.press(command.slice(4));
  if (/^text .{1,500}$/.test(command)) return page.keyboard.insertText(command.slice(5));
  throw new Error("Expected click X Y, scroll N, text TEXT or key KEY.");
}

// Separate authority by transport, not a caller-supplied field. The epoch is
// public: its only job is to reject input queued before a handoff.
function controls(page: Page, dir: string, log: (line: string) => void) {
  let epoch = "";
  let human = false;
  let busy = false;
  let frozen: Buffer | undefined;
  const frame = () => page.screenshot({ type: "jpeg", quality: 85, timeout: 3000 });
  function handoff(take: boolean) {
    human = take;
    frozen = undefined;
    epoch = randomUUID().slice(0, 8);
    log(
      human
        ? "Local window in control. Terminal commands blocked."
        : `Terminal in control. Prefix commands with ${epoch} `,
    );
  }
  async function share(driver: string, bytes: Buffer) {
    const ref = await capture(dir, driver, bytes);
    log(`Shared ${ref}`);
    return ref;
  }
  async function localAction(command: string) {
    if (command === "take") return handoff(true);
    if (!human) throw new Error("Not in control.");
    if (command === "release") return handoff(false);
    if (command === "resume") {
      frozen = undefined;
      return;
    }
    if (command === "freeze") {
      frozen ??= await frame();
      return;
    }
    if (frozen && command === "save") return share("window", frozen);
    if (frozen) throw new Error("Resume before interacting.");
    return input(page, command);
  }
  async function terminalAction(command: string) {
    if (human) throw new Error("Not in control.");
    if (command === "save") return share("terminal", await frame());
    if (command === "read") return (await page.locator("body").ariaSnapshot()).slice(0, 4000);
    return input(page, command);
  }
  async function run(local: boolean, command: string) {
    if (busy) throw new Error("Input in progress. Retry.");
    busy = true;
    try {
      return await (local ? localAction(command) : terminalAction(command));
    } finally {
      busy = false;
    }
  }
  handoff(false);
  return {
    async terminal(this: void, line: string) {
      if (!line.startsWith(epoch + " ")) throw new Error("Missing or stale command prefix.");
      return run(false, line.slice(epoch.length + 1));
    },
    async window(command: string, deferFrame: boolean) {
      const saved = command === "frame" ? undefined : await run(true, command);
      if (deferFrame) return undefined;
      const image = (frozen ?? (await frame().catch(() => null)))?.toString("base64");
      return { image, human, frozen: Boolean(frozen), saved };
    },
  };
}

export async function session(
  browser: Browser,
  display: Browser,
  raw: string,
  task: string,
  log: (line: string) => void,
) {
  const url = target(raw);
  const app = await openApp(browser, url);
  const dir = join(task, "browser-shots");
  await mkdir(dir, { mode: 0o700 });
  const panel = await display.newPage({ viewport: { width: 1120, height: 850 } });
  // Keep the controller on its original document. Do not expose its bridge to a navigation.
  await panel.context().route(/.*/, (route) => route.abort());
  panel.on("framenavigated", () => panel.close().catch(() => {}));
  const control = controls(app, dir, log);
  await panel.exposeBinding("drive", ({ frame }, command: string, deferFrame = false) => {
    if (frame !== panel.mainFrame() || frame.url() !== "about:blank") throw new Error("Wrong window.");
    return control.window(command, deferFrame);
  });
  await panel.setContent(await readFile(new URL("./panel.html", import.meta.url), "utf8"));
  await panel.locator("#origin").evaluate((node, origin) => {
    node.textContent = origin;
  }, url.origin);
  return { panel, terminal: control.terminal };
}

async function launch(headless: boolean) {
  const env: Record<string, string> = {};
  for (const key of ["HOME", "PATH", "TMPDIR", "LANG", "DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return chromium.launch({ channel: "chrome", headless, chromiumSandbox: true, env });
}

async function main([raw, task]: string[]) {
  if (!raw || !task || !isAbsolute(task)) throw new Error("Usage: node session.ts URL ABSOLUTE_TASK_DIRECTORY");
  target(raw);
  const browser = await launch(true);
  let display: Browser | undefined;
  try {
    display = await launch(false);
    const { panel, terminal } = await session(browser, display, raw, task, console.log);
    const lines = createInterface({ input: process.stdin });
    panel.on("close", () => lines.close());
    panel.on("crash", () => lines.close());
    display.on("disconnected", () => lines.close());
    browser.on("disconnected", () => lines.close());
    lines.on("line", (line) => {
      terminal(line).then(
        (result) => console.log(JSON.stringify(result ?? "Done")),
        () => console.log("Refused or failed. Check control, prefix and input before retrying."),
      );
    });
    await new Promise<void>((resolve) => lines.once("close", resolve));
    process.stdin.pause();
  } finally {
    await Promise.all([display?.close(), browser.close()]);
  }
}

if (import.meta.main) await main(process.argv.slice(2));
