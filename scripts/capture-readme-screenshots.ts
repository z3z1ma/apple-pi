// Capture the README images from the seeded, credential-free demo in Playwright Chrome.
// Requires Google Chrome and cwebp. Run `node scripts/capture-readme-screenshots.ts`.
// For iteration against an already running `npm run demo`, pass its one-use launch URL.
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { launchBrowser } from "../test/harness.ts";

const root = resolve(import.meta.dirname, "..");
const out = join(root, "docs", "screenshots");
const supplied = process.argv[2];
let demo: ChildProcessWithoutNullStreams | undefined;

async function startDemo() {
  execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
  const child = spawn(process.execPath, ["test/demo.ts", "--capture"], { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
  demo = child;
  let url: string | undefined;
  let ready = false;
  let settled = false;
  const result = new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("The scripted demo did not become ready within eight minutes")),
      480_000,
    );
    const finish = () => {
      if (!settled && url && ready) {
        settled = true;
        clearTimeout(timeout);
        resolve(url);
      }
    };
    createInterface({ input: child.stdout }).on("line", (line) => {
      const launch = /^http:\/\/127\.0\.0\.1:\d+\/#code=\S+$/.exec(line.trim())?.[0];
      if (launch) url ??= launch;
      else console.log(`[demo] ${line}`);
      ready ||= line === "ready";
      finish();
    });
    child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    child.once("error", reject);
    child.once("exit", (code) => {
      clearTimeout(timeout);
      if (!settled) reject(new Error(`The demo exited before capture (code ${code})`));
    });
  });
  return result;
}

const browser = await launchBrowser();
const temporary = mkdtempSync(join(tmpdir(), "apple-pi-readme-shots-"));
try {
  mkdirSync(out, { recursive: true });
  const url = supplied ?? (await startDemo());
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(url);
  await page.locator(".hostbar .host-plate").waitFor({ timeout: 120_000 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    return document.fonts.ready;
  });
  await page.addStyleTag({
    content:
      // Hide the capture machine’s hostname without changing the actual workspace.
      `*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
       .hostbar .host-plate > .hn { color: transparent; position: relative; width: 90px; }
       .hostbar .host-plate > .hn::after { content: "demo-host"; color: var(--fg); position: absolute; inset: 0; display: grid; place-items: center; }`,
  });

  const route = async (path: string) => {
    await page.evaluate((path) => {
      history.pushState(null, "", path);
      dispatchEvent(new Event("route"));
    }, path);
    await page.waitForTimeout(1000);
    await page.evaluate(() => document.fonts.ready);
  };
  const capture = async (name: string, clipHeight?: number) => {
    const png = join(temporary, `${name}.png`);
    const webp = join(out, `${name}.webp`);
    await page.screenshot({
      path: png,
      animations: "disabled",
      ...(clipHeight ? { clip: { x: 0, y: 0, width: 1600, height: clipHeight } } : {}),
    });
    execFileSync("cwebp", ["-quiet", "-m", "6", "-q", "88", png, "-o", webp]);
    const { width, height } = clipHeight ? { width: 1600, height: clipHeight } : page.viewportSize()!;
    console.log(`${webp} — ${width}×${height}, ${(statSync(webp).size / 1024).toFixed(1)} KiB`);
  };

  await page.locator(".floor").waitFor({ timeout: 120_000 });
  await page.locator('nav button.trajectory[data-name="Rex"]').waitFor();
  await page.waitForTimeout(4500);
  await capture("agent-workspace");

  await page.setViewportSize({ width: 1600, height: 1100 });
  await route("/task/1");
  await page.locator(".task-view h1", { hasText: "Choose a board layout" }).waitFor();
  await page.locator(".task-view .instruments button", { hasText: /^Design$/ }).click();
  await page.locator(".instrument .canvas").waitFor();
  await page.locator(".instrument", { hasText: "Which layout should the board use?" }).waitFor();
  await page.waitForTimeout(1000);
  await capture("task-evidence");

  await page.setViewportSize({ width: 1600, height: 1000 });
  await route("/timeline");
  await page.locator(".time-full").waitFor();
  await page.waitForTimeout(1200);
  await page.locator(".time-full .t-mark.t-fail[data-entry]").first().click();
  await page.locator(".time-play[data-entry]").waitFor();
  await page.mouse.move(10, 10);
  // Keep the full-height layout so the rail does not collapse, then crop the timeline's empty lower area.
  await capture("timeline", 620);

  await page.getByRole("button", { name: "Read in the record" }).click();
  await page.locator(".record-view").waitFor();
  await page.locator(".chat-mode select").selectOption("tools");
  await page.waitForTimeout(1200);
  await capture("agent-record");
} finally {
  await browser.close();
  demo?.kill("SIGTERM");
  rmSync(temporary, { recursive: true, force: true });
}
